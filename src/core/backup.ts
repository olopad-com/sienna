/**
 * A backup is an ordinary zip with a manifest, so it can be opened without
 * Sienna. Login credentials are never read, let alone stored.
 *
 *   manifest.json
 *   projects/<project>/…                     notes, transcripts, tool results
 *   scratchpads/<project>/<session>/<layout>/…
 *   file-history/<session>/…  tasks/<session>/…
 *   settings/folders.json                    MCP servers and allowed tools by folder
 *   personal/…                               your own CLAUDE.md, settings, skills
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { mergeMemory } from './carry.ts';
import { writeTranscript } from './copy-transcript.ts';
import { keyFor, mergeSettings, readConfig, settingsOf, shareableSettings, withoutShareable, type FolderSettings } from './config-file.ts';
import { asFiled, exists, freeName, isFile, isFolder, isGone, isOpen, linkChain, rename, samePlace, settle, settleFolder, walk } from './files.ts';
import { copyIds, type Change, type Journal } from './journal.ts';
import { statNow, type ClaudeLibrary } from './library.ts';
import { anyCase, isInside, memoryRoot, oneDrive, SESSION_ID, shortScratchpadName } from './paths.ts';
import { count, formatBytes } from '../shared/format.ts';
import { isSecret } from '../shared/secrets.ts';
import type { BackupManifest, BackupOptions, BackupProject, BackupSizes, Outcome, Report, RestoredProject, RestorePreview, RestoreRequest } from './types.ts';
import { randomUUID } from 'node:crypto';

type Part = keyof BackupSizes;

interface Planned {
  name: string;
  path: string;
  bytes: number;
  mode: number;
  part: Part;
}

const PERSONAL_FILES = ['CLAUDE.md', 'settings.json', 'keybindings.json', 'history.jsonl'];
const PERSONAL_FOLDERS = ['agents', 'commands', 'skills', 'rules', 'output-styles', 'themes', 'workflows', 'agent-memory', 'plans'];
const ALREADY_SMALL = /\.(png|jpe?g|gif|webp|avif|zip|gz|tgz|xz|bz2|7z|pdf|docx|xlsx|pptx|woff2|mp[34]|mov|webm)$/i;

async function gather(library: ClaudeLibrary, options: BackupOptions): Promise<{ files: Planned[]; projects: BackupProject[]; links: (BackupManifest['links'][number] & { part: Part })[]; folders: { name: string; part: Part }[]; closed: { path: string; part: Part }[]; left: Part[] }> {
  const { scope } = options;
  const files: Planned[] = [];
  const links: (BackupManifest['links'][number] & { part: Part })[] = [];
  const folders: { name: string; part: Part }[] = [];
  const closed: { path: string; part: Part }[] = [];
  const left: Part[] = [];
  const projects: BackupProject[] = [];

  const addFolder = async (folder: string, prefix: string, part: Part, options_: { bundle?: boolean; follow?: boolean; skip?: (file: string) => boolean } = {}): Promise<{ files: number; bytes: number }> => {
    const found = await walk(folder, { bundle: options_.bundle ?? false });
    const total = { files: 0, bytes: 0 };
    for (const one of found.files) {
      if (isSecret(one.file) || options_.skip?.(one.file)) continue;
      if (one.link !== null) {
        const link = { file: `${prefix}/${one.file}`, target: one.link.replaceAll('\\', '/').replace(/^(\.\/+)+/, '') };
        if (link.file.includes('\\')) closed.push({ path: one.path, part });
        else if (staysInside(link)) links.push({ ...link, part });
        else if (!options_.follow || one.file.includes('/') || !(await follow(one.path, link.file))) left.push(part);
        continue;
      }
      files.push({ name: `${prefix}/${one.file}`, path: one.path, bytes: one.bytes, mode: one.mode, part });
      total.files++;
      total.bytes += one.bytes;
    }
    for (const one of found.closed) if (one === folder || !options_.skip?.(path.relative(folder, one).replaceAll('\\', '/'))) closed.push({ path: one, part });
    for (const one of found.empty) {
      if (options_.skip?.(one)) continue;
      // A file comes back below folders of these names. A link or an empty folder would be lost without a word.
      if (one.includes('\\')) closed.push({ path: path.join(folder, one), part });
      else folders.push({ name: `${prefix}/${one}`, part });
    }
    if (options.dependencies && part === 'scratchpads') for (const bundle of found.bundles) await addFolder(bundle.path, `${prefix}/${bundle.file}`, 'dependencies');
    return total;
  };

  /** Skills are often links to a folder shared with other tools, and useless in a backup without what is in it. */
  const follow = async (link: string, name: string): Promise<boolean> => {
    const real = await fsp.realpath(link).catch(() => null);
    const stat = real && (await fsp.stat(real));
    if (!real || !stat || isSecret(real) || !(await mayLeadTo(library, real))) return false;
    // Its packages stay where they are: what is asked for are those in the scratchpads.
    if (stat.isDirectory()) await addFolder(real, name, 'personal', { bundle: true });
    else if (stat.isFile()) files.push({ name, path: real, bytes: stat.size, mode: stat.mode, part: 'personal' });
    return true;
  };

  const wanted = scope.kind === 'everything' ? [...library.projects] : [library.project(scope.projectId)];
  for (const project of wanted) {
    const folder = library.projectFolder(project.id);
    const only = scope.kind === 'session' ? scope.sessionId : null;
    const linkedTo = project.memoryLink?.projectId;
    const keepLink = !only && linkedTo && wanted.some((one) => one.id === linkedTo) ? linkedTo : null;
    let bytes = 0;
    if (!only && !keepLink) bytes += (await addFolder(await library.memoryFolder(project.id), `projects/${project.id}/memory`, 'notes')).bytes;
    const belongs = (file: string): boolean => !only || file === only || file === `${only}.jsonl` || file.startsWith(`${only}/`);
    bytes += (await addFolder(folder, `projects/${project.id}`, 'conversations', { skip: (file) => file === 'memory' || file.startsWith('memory/') || !belongs(file) })).bytes;

    const sessions = library.conversations(project.id).filter((one) => !only || one.sessionId === only);
    let scratchpadFiles = 0;
    for (const sessionId of !options.scratchpads ? [] : only ? [only] : await library.sessionIds(project.id)) {
      for (const scratchpad of library.scratchpads(project.id, sessionId)) {
        const layout = path.basename(path.dirname(scratchpad)) === sessionId ? 'long' : 'short';
        const added = await addFolder(scratchpad, `scratchpads/${project.id}/${sessionId}/${layout}`, 'scratchpads', { bundle: true });
        scratchpadFiles += added.files;
        bytes += added.bytes;
      }
    }
    // Needed to resume a conversation, and of no use to one that is gone.
    for (const { sessionId } of sessions) {
      for (const kind of ['file-history', 'tasks']) bytes += (await addFolder(path.join(library.at.configDir, kind, sessionId), `${kind}/${sessionId}`, 'conversations')).bytes;
    }
    projects.push({
      id: project.id, name: project.name, folder: project.folder, notes: only ? 0 : project.notes, scratchpadFiles, bytes, memoryLink: keepLink,
      sessions: sessions.map((one) => ({ id: one.sessionId, title: one.title })),
    });
  }

  if (scope.kind === 'everything') {
    for (const name of PERSONAL_FILES) {
      const file = await fsp.realpath(path.join(library.at.configDir, name)).catch(() => null);
      const stat = file && (await fsp.stat(file).catch(() => null));
      if (!file || !stat || !stat.isFile() || isSecret(file)) continue;
      files.push({ name: `personal/${name}`, path: file, bytes: stat.size, mode: stat.mode, part: 'personal' });
    }
    for (const name of PERSONAL_FOLDERS) await addFolder(path.join(library.at.configDir, name), `personal/${name}`, 'personal', { follow: true });
  }
  return { files, projects, links, folders, closed, left };
}

export async function backupSizes(library: ClaudeLibrary, options: BackupOptions): Promise<BackupSizes> {
  const zero = () => ({ files: 0, bytes: 0 });
  const sizes: BackupSizes = { notes: zero(), conversations: zero(), scratchpads: zero(), dependencies: zero(), personal: zero() };
  const seen = new Set<string>();
  for (const file of (await gather(library, { ...options, scratchpads: false, dependencies: false })).files) {
    // What two projects need is saved once.
    if (seen.size === seen.add(`${file.name}\0${file.path}`).size) continue;
    sizes[file.part].files++;
    sizes[file.part].bytes += file.bytes;
  }
  // Scratchpads can hold a hundred thousand files, and the library has counted them already.
  const { scope } = options;
  for (const id of scope.kind === 'everything' ? library.projects.map((one) => one.id) : [scope.projectId]) {
    for (const file of await library.files(id)) {
      if (isSecret(file.file) || (scope.kind === 'session' && file.sessionId !== scope.sessionId)) continue;
      const size = sizes[file.bundle ? 'dependencies' : 'scratchpads'];
      size.files += file.bundle?.files ?? 1;
      size.bytes += file.bytes;
    }
  }
  return sizes;
}

export async function backup(library: ClaudeLibrary, options: BackupOptions, to: string, app: string, report: Report = () => undefined): Promise<Outcome> {
  const gathered = await gather(library, options);
  const wants: Record<Part, boolean> = {
    notes: true, conversations: options.conversations || options.scope.kind === 'session', scratchpads: options.scratchpads,
    dependencies: options.scratchpads && options.dependencies, personal: options.personal,
  };
  const names = new Map<string, string>();
  const files = gathered.files.filter((file) => {
    // What two projects need is in the list twice.
    if (!wants[file.part] || names.get(file.name) === file.path) return false;
    // A conversation can have two scratchpads, in two temp folders, and in each of them another file of this name.
    const { dir, name, ext } = path.posix.parse(file.name);
    for (let n = 2; names.has(file.name); n++) file.name = `${dir}/${name}-${n}${ext}`;
    return names.set(file.name, file.path);
  });
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  /** What the backup says of itself: only what is really in it. */
  const describe = (saved: Planned[]): BackupManifest => {
    const have = new Set(saved.map((file) => file.name));
    const inside = new Map(gathered.projects.map(({ id }) => [id, { bytes: 0, notes: 0, scratchpadFiles: 0 }]));
    for (const { name, bytes, part } of saved) {
      const one = inside.get(name.split('/', 2)[1] ?? '');
      if (!one) continue;
      one.bytes += bytes;
      if (part === 'scratchpads') one.scratchpadFiles++;
      if (part === 'notes') one.notes++;
    }
    return {
      format: 1, app, created: new Date().toISOString(), platform: process.platform, homeDir: library.at.homeDir, scope: options.scope.kind,
      projects: gathered.projects.map((project) => {
        const { bytes, notes, scratchpadFiles } = inside.get(project.id)!;
        return { ...project, bytes, scratchpadFiles, notes: project.memoryLink ? project.notes : Math.min(project.notes, notes), sessions: project.sessions.filter((one) => have.has(`projects/${project.id}/${one.id}.jsonl`)) };
      }),
      personal: [...new Set(saved.flatMap(({ name, part }) => (part === 'personal' ? [name.split('/', 2)[1]!] : [])))],
      links: gathered.links.filter((link) => wants[link.part]).map(({ file, target }) => ({ file, target })),
      folders: gathered.folders.filter((one) => wants[one.part]).map((one) => one.name),
      files: saved.length,
      bytes: saved.reduce((sum, file) => sum + file.bytes, 0),
    };
  };
  const config = await readConfig(library.at.configFile).catch(() => null);
  const settings: Record<string, FolderSettings> = {};
  for (const project of gathered.projects) {
    const keep = shareableSettings(settingsOf(config, project.folder)?.settings ?? {});
    if (project.folder && Object.keys(keep).length) settings[project.folder] = keep;
  }

  const zip = new yazl.ZipFile();
  const text = (value: unknown): Buffer => Buffer.from(JSON.stringify(value, null, 2));
  if (Object.keys(settings).length) zip.addBuffer(text(settings), 'settings/folders.json');
  let done = 0;
  const saved: Planned[] = [];
  const missing = gathered.closed.filter((one) => wants[one.part]).map((one) => one.path);
  let reading: Readable | null = null;
  let failed = false;
  /** One file after the other, each opened before the zip hears of it: Claude goes on working meanwhile, and what is gone by then can't be taken back out. */
  const fill = async (): Promise<void> => {
    // yazl looks through all of its list for every file, which takes minutes with two hundred thousand, and keeps what each of them held. It only needs those that are not written yet.
    const list = zip as unknown as { entries: { state: number; doFileDataPump: unknown }[] };
    const finished: typeof list.entries = [];
    const tidy = (): void => {
      while (list.entries[0]?.state === WRITTEN) finished.push(Object.assign(list.entries.shift()!, { doFileDataPump: null }));
    };
    for (const file of files) {
      if (failed) return;
      let now: ReturnType<typeof openAt>;
      try {
        if (!comesBack(file.name)) throw new Error('Nothing could be restored under this name.');
        now = openAt(file.path);
      } catch (error) {
        if (!isGone(error)) missing.push(file.path);
        done += file.bytes;
        continue;
      }
      const { stream, modified } = now;
      const one = { ...file, bytes: 0 };
      reading = stream;
      saved.push(one);
      tidy();
      const closed = new Promise((resolve) => stream.once('close', resolve));
      stream.once('error', (error) => zip.emit('error', new Error(`${file.path} can’t be read (${error.message}).`)));
      zip.addReadStreamLazy(file.name, { mtime: modified, mode: (file.mode & 0o777) | 0o100600, compress: !ALREADY_SMALL.test(file.name) }, (ready) => {
        stream.on('data', (chunk: Buffer) => {
          done += chunk.length;
          one.bytes += chunk.length;
          report({ task: 'Backing up', done, total });
        });
        ready(null, stream);
      });
      await closed;
    }
    // The description is written last, when it is known what the backup holds, and listed first, where restoring looks for it.
    zip.addBuffer(text(describe(saved)), 'manifest.json');
    while (!failed && list.entries.some((one) => one.state !== WRITTEN)) await new Promise((resolve) => setTimeout(resolve, 5));
    if (failed) return;
    tidy();
    list.entries = [finished.pop()!, ...finished];
    zip.end();
  };

  const part = `${to}.part`;
  const out = fs.createWriteStream(part, { mode: 0o600 });
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', reject);
      pipeline(zip.outputStream, out).then(resolve, reject);
      fill().catch(reject);
    });
    report({ task: 'Waiting for the disk', done: total, total });
    await settle(part);
    await verify(part, saved, report);
    await rename(part, to); // A large new file is what a virus scanner looks at first.
    await settleFolder(path.dirname(to));
  } catch (error) {
    failed = true;
    (reading as Readable | null)?.destroy();
    out.destroy();
    if (!out.closed) await new Promise((resolve) => out.once('close', resolve)); // Until then it keeps its room on the disk.
    await fsp.rm(part, { force: true });
    throw error;
  }
  const { size } = await fsp.stat(to);
  const left = gathered.left.filter((part) => wants[part]).length;
  const notes = [
    left && `${count(left, 'link')} to places outside these folders ${left === 1 ? 'was' : 'were'} left out`,
    missing.length && `${count(missing.length, 'file or folder', 'files or folders')} could not be saved: ${missing[0]}${missing.length > 1 ? ' and others' : ''}`,
  ];
  return { title: 'Backup saved and checked', detail: [`${count(saved.length, 'file')}, ${formatBytes(size)}`, ...notes.filter(Boolean)].join('. '), activityId: null, file: to };
}

/** What yazl calls an entry that is all in the zip. */
const WRITTEN = 3;

/** In a zip a backslash is a slash, so a file called `..\out.txt` would lead out of its folder. Windows has no such names. */
const comesBack = (name: string): boolean => process.platform === 'win32' || !/[\\]/.test(name) || !name.split(/[\\/]/).some((part) => ['', '.', '..'].includes(part));

/** Opens a file as it is now, up to where it ends now: Claude Code may be adding to it. Most are small and read at once, which is quicker, and tells right away when one can't be. */
function openAt(file: string): { stream: Readable; modified: Date } {
  // Something else can have taken the place of the file. Without O_NONBLOCK a pipe would be waited for, and nothing else be done meanwhile. A link could lead anywhere.
  const { O_RDONLY, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = fs.constants as Partial<typeof fs.constants>;
  const fd = fs.openSync(file, (O_RDONLY ?? 0) | O_NONBLOCK | O_NOFOLLOW);
  let open = false;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('This is no file any more.');
    const modified = new Date(Math.max(0, stat.mtimeMs)); // A zip has no dates before 1970.
    if (stat.size <= 1 << 20) return { stream: Readable.from([fs.readFileSync(fd)]), modified };
    fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
    open = true;
    return { stream: fs.createReadStream('', { fd, end: stat.size - 1 }), modified };
  } finally {
    if (!open) fs.closeSync(fd);
  }
}

async function* entriesOf(zip: yauzl.ZipFile): AsyncGenerator<yauzl.Entry> {
  const waiting: (yauzl.Entry | Error | null)[] = [];
  let wake = (): void => undefined;
  const push = (value: yauzl.Entry | Error | null): void => {
    waiting.push(value);
    wake();
  };
  zip.on('entry', (entry: yauzl.Entry) => push(entry));
  zip.on('end', () => push(null));
  zip.on('error', (error: Error) => push(error));
  zip.readEntry();
  for (;;) {
    if (!waiting.length) await new Promise<void>((resolve) => (wake = resolve));
    const next = waiting.shift();
    if (next instanceof Error) throw next;
    if (!next) return;
    yield next;
    zip.readEntry();
  }
}

const openZip = (file: string): Promise<yauzl.ZipFile> =>
  new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (error, zip) => (error || !zip ? reject(error ?? new Error('Unreadable file')) : resolve(zip))));
const openEntry = (zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> =>
  new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) => (error || !stream ? reject(error ?? new Error('Unreadable entry')) : resolve(stream))));

async function verify(file: string, saved: Planned[], report: Report): Promise<void> {
  const total = saved.reduce((sum, one) => sum + one.bytes, 0);
  const zip = await openZip(file);
  let files = 0;
  let done = 0;
  try {
    for await (const entry of entriesOf(zip)) {
      let sum = 0;
      for await (const chunk of (await openEntry(zip, entry)) as AsyncIterable<Buffer>) {
        sum = crc32(chunk, sum);
        done += chunk.length;
        report({ task: 'Checking the backup', done, total });
      }
      if (sum >>> 0 !== entry.crc32 >>> 0) throw new Error(`The backup could not be verified: ${entry.fileName} does not match.`);
      if (entry.fileName !== 'manifest.json' && entry.fileName !== 'settings/folders.json') files++;
    }
  } finally {
    zip.close();
  }
  const { manifest } = await readManifest(file); // Restoring begins with it.
  if (files !== saved.length || manifest.files !== files) throw new Error(`The backup could not be verified: it holds ${files} files instead of ${saved.length}.`);
}

async function readManifest(file: string): Promise<{ manifest: BackupManifest; settings: Record<string, FolderSettings> }> {
  const zip = await openZip(file).catch(() => {
    throw new Error('This file is not a Sienna backup, or it is damaged.');
  });
  let manifest: BackupManifest | null = null;
  let settings: Record<string, FolderSettings> = {};
  try {
    for await (const entry of entriesOf(zip)) {
      if (entry.fileName !== 'manifest.json' && entry.fileName !== 'settings/folders.json') {
        if (manifest) break; // Both come first; the rest is content.
        continue;
      }
      if (entry.uncompressedSize > 200_000_000) throw new Error('This backup’s description is too large to be real.');
      const chunks: Buffer[] = [];
      for await (const chunk of (await openEntry(zip, entry)) as AsyncIterable<Buffer>) chunks.push(chunk);
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      if (entry.fileName === 'manifest.json') manifest = value as BackupManifest;
      else settings = value as Record<string, FolderSettings>;
    }
  } finally {
    zip.close();
  }
  if (!manifest || !Array.isArray(manifest.projects)) throw new Error('This file is not a Sienna backup.');
  if (manifest.format !== 1) throw new Error('This backup was made by a newer version of Sienna. Update Sienna to open it.');
  return { manifest, settings };
}

/** `/home/anna/code/app` becomes `C:\Users\Anna\code\app` on another computer. */
export function translateFolder(folder: string, theirHome: string, ourHome: string): string | null {
  const parts = folder.replaceAll('\\', '/');
  const home = theirHome.replaceAll('\\', '/');
  if (parts === home) return ourHome;
  if (parts.startsWith(`${home}/`)) return path.join(ourHome, ...parts.slice(home.length + 1).split('/'));
  return path.isAbsolute(folder) && theirHome === ourHome ? folder : null;
}

export async function previewRestore(library: ClaudeLibrary, file: string): Promise<RestorePreview> {
  const { manifest, settings } = await readManifest(file);
  const projects = await Promise.all(
    manifest.projects.map(async (project) => {
      const suggestedFolder = project.folder && translateFolder(project.folder, manifest.homeDir, library.at.homeDir);
      const id = suggestedFolder && library.idOf(await asFiled(suggestedFolder));
      const here = library.projects.find((one) => one.id === id);
      const theirs = shareableSettings((project.folder && settings[project.folder]) || {});
      return { ...project, programs: programs(theirs), suggestedFolder, folderExists: suggestedFolder ? await isFolder(suggestedFolder) : false, here: { notes: here?.notes ?? 0, conversations: here?.conversations ?? 0 } };
    }),
  );
  return { file, manifest, projects };
}

/** Said in full, down to the last variable, because whoever made the backup decides what these run. */
function programs(settings: FolderSettings): RestorePreview['projects'][number]['programs'] {
  const text = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));
  const list = (value: unknown): string => (Array.isArray(value) ? value.map(text).join(', ') : '');
  const servers = Object.entries((settings.mcpServers ?? {}) as Record<string, unknown>).map(([name, server]) => {
    const { command, args, url, ...rest } = typeof server === 'object' && server !== null ? (server as Record<string, unknown>) : { command: server };
    const extra = Object.entries(rest).flatMap(([key, value]) =>
      typeof value === 'object' && value !== null ? Object.entries(value).map(([inner, one]) => `${key} ${inner} = ${text(one)}`) : [`${key} = ${text(value)}`]);
    return { what: `MCP server ${name}`, runs: [command, ...(Array.isArray(args) ? (args as unknown[]) : [args]), url].filter((one) => one !== undefined).map(text).join(' '), with: extra };
  });
  return [
    ...servers,
    { what: 'Allowed without asking', runs: list(settings.allowedTools), with: [] },
    { what: 'Approved from the project’s .mcp.json', runs: list(settings.enabledMcpjsonServers), with: [] },
  ].filter((one) => one.runs || one.with.length);
}

interface Destination {
  folder: string;
  project: string;
  memory: string;
  /** The conversations the backup describes, and the id each of them gets. */
  sessions: Map<string, string>;
  /** The id any conversation gets: a new one if only another project here has it. */
  idOf: (session: string) => string;
  /** Whether another project here has a conversation of this id as well. */
  shared: (session: string) => boolean;
  /** Which temp folder each of its scratchpads is in. */
  roots: Map<string, string>;
}

export async function restore(library: ClaudeLibrary, journal: Journal, request: RestoreRequest, report: Report = () => undefined): Promise<Outcome> {
  const { manifest, settings } = await readManifest(request.file);
  const targets = request.targets.filter((one) => one.include);
  if (!targets.length && !request.personal) throw new Error('Choose at least one project to restore.');
  const running = await library.running();
  const here = new Map<string, string[]>();
  for (const { sessionId, projectId } of library.conversations()) here.set(sessionId, [...(here.get(sessionId) ?? []), projectId]);
  const destinations = new Map<string, Destination>();
  for (const target of targets) {
    const project = manifest.projects.find((one) => one.id === target.projectId);
    if (!project || !/^[A-Za-z0-9-]+$/.test(project.id)) throw new Error('This backup lists a project it does not describe.');
    if (!path.isAbsolute(target.folder)) throw new Error(`Choose a folder for ${project.name}.`);
    const folder = await asFiled(target.folder);
    const id = library.idOf(folder);
    const memory = library.idOf(memoryRoot(folder));
    const busy = running.find((one) => anyCase(library.idOf(one.cwd)) === anyCase(id) || anyCase(library.idOf(memoryRoot(one.cwd))) === anyCase(memory) || here.get(one.sessionId)?.includes(id));
    if (busy && request.mode === 'replace') throw new Error(`Claude Code is open in ${folder}. Close it before replacing what is there.`);
    const ids = new Map<string, string>();
    const idOf = (session: string): string => {
      // The others are the same each time, so that restoring again finds what is here already.
      const both = [session, ...copyIds(session, id)];
      // Under a folder that is a link, the library only knows them by the other name.
      const isHere = (one: string): boolean => (here.get(one)?.includes(id) ?? false) || (statNow(path.join(library.projectFolder(id), `${one}.jsonl`))?.isFile() ?? false);
      const found = ids.get(session) ?? both.find(isHere) ?? both.find((one) => !here.has(one)) ?? randomUUID();
      ids.set(session, found);
      return found;
    };
    if (project.sessions.some((one) => !SESSION_ID.test(one.id))) throw new Error('This backup lists a conversation with an invalid id.');
    destinations.set(project.id, {
      folder, project: id, memory, idOf, sessions: new Map(project.sessions.map((one) => [one.id, idOf(one.id)])),
      shared: (session) => here.get(session)?.some((one) => one !== id) ?? false,
      roots: new Map(),
    });
  }

  const names = targets.map((one) => manifest.projects.find((project) => project.id === one.projectId)?.name ?? one.projectId);
  let title = names.length === 1 ? `${names[0]} restored` : names.length ? `${names.length} projects restored` : 'Personal settings restored';
  const tally = { added: 0, kept: 0 };
  let refused = 0;
  /** Empty folders and links that were made. */
  let made = 0;
  /** For everything that was left out: what is in its place now. */
  const blocked: string[] = [];
  const notes: SharedNotes = { alone: [], without: [], connected: [], listed: 0 };
  let settled = 0;
  const restored = new Map<string, RestoredProject>();
  for (const [original, { folder, project }] of destinations) {
    restored.set(original, { id: project, name: manifest.projects.find((one) => one.id === original)?.name ?? original, folder, notes: 0, conversations: 0, scratchpadFiles: 0, written: 0, left: 0 });
  }

  const folders = [...destinations.values()].map((one) => one.folder);
  const { id } = await journal.run(title, `From ${path.basename(request.file)}, made on ${manifest.created.slice(0, 10)}.`, async (change) => {
    const incoming = path.join(change.folder, 'incoming');
    const cleared = new Map<string, string | null>();
    /** What this restore wrote, by its place: two projects can come into one folder, and two names can be one on this system. */
    const brought = new Map<string, number>();
    const ways = new Map<string, string | null>();
    const projectOf = (name: string): RestoredProject | undefined => {
      const original = name.split('/', 2)[1] ?? '';
      return restored.get(original) ?? restored.get([...destinations].find(([, one]) => one.sessions.has(original))?.[0] ?? '');
    };
    const written = (name: string): void => {
      const project = projectOf(name);
      if (project) project.written++;
    };
    /** Always false. What can't be put in its place is left out: one odd file must not keep everything else from coming back. */
    const leaveOut = (name: string, at: string): false => {
      const project = projectOf(name);
      if (project) project.left++;
      blocked.push(at);
      return false;
    };
    const setAside = async (at: string): Promise<boolean> => {
      try {
        await change.setAside(at);
      } catch (error) {
        // It is locked, open in another program, or holds something that can't be copied to another drive. All of it is still there.
        if (!['EACCES', 'EPERM', 'EROFS', 'EBUSY', 'ENOENT', 'EILSEQ'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        return false;
      }
      ways.clear();
      return true;
    };
    /** When going back to the backup, what is here is set aside first. Returns what can't be. */
    const clear = async (at: string | undefined): Promise<string | null> => {
      if (request.mode !== 'replace' || at === undefined) return null;
      const known = cleared.get(at);
      if (known !== undefined) return known;
      const real = await realPlace(at);
      const stuck = cleared.get(real) ?? ((await exists(at)) && !cleared.has(real) && !(await setAside(at)) ? at : null);
      for (const one of [at, real]) cleared.set(one, stuck);
      return stuck;
    };
    /** Makes room for one entry, and says whether it can be put there now. */
    const makeRoom = async (name: string, place: Place, kind: 'file' | 'folder' | { target: string }, sum?: number): Promise<boolean> => {
      const parts = name.split('/');
      // Of the personal files each goes by itself, and only once the other can come. A scratchpad goes as a whole, with whatever is in the way in it.
      const alone = request.mode === 'replace' && parts[0] === 'personal';
      const reach = async (): Promise<string | null> => {
        // A link among the personal files climbs out of this many folders. Those have to be real ones, or it would arrive somewhere else.
        const climbs = typeof kind === 'string' ? 0 : kind.target.split('/').filter((one) => one === '..').length;
        const real = parts[0] === 'personal' ? climbs : parts.length - ownFolder(name).length - 1;
        for (;;) {
          const turned = parts[0] === 'personal' ? await turnedLink(library, parts, alone) : null;
          const at = turned ?? (await inTheWay(path.dirname(place.file), real, ways));
          // A file, or a link that leads nowhere, where a folder should be.
          const canGo = at !== null && alone && (turned !== null || !(await isFolder(at))) && at.startsWith(library.at.configDir + path.sep);
          if (!canGo || !(await setAside(at))) return at;
        }
      };
      const stuck = (alone ? await reach() : null) ?? (await clear(place.clears));
      if (stuck !== null) return leaveOut(name, stuck);
      if (await exists(place.file)) {
        const same = kind === 'file' ? isFile(place.file) : kind === 'folder' ? isFolder(place.file) : fsp.lstat(place.file).then((stat) => stat.isSymbolicLink());
        if (!(await same) || (brought.get(anyCase(place.file)) ?? sum) !== sum) return leaveOut(name, place.file);
        if (kind === 'file') tally.kept++;
        return false;
      }
      const at = await reach();
      return at === null || leaveOut(name, at);
    };
    const zip = await openZip(request.file);
    let done = 0;
    try {
      for await (const entry of entriesOf(zip)) {
        const place = placeFor(library, entry.fileName, destinations, request.personal, incoming);
        done += entry.uncompressedSize;
        report({ task: 'Restoring', done, total: manifest.bytes });
        if (!place) continue;
        if (entry.fileName.split('/').some(forbidden)) {
          refused++;
          continue;
        }
        // Two notes of one name on this system both come back.
        const before = brought.get(anyCase(place.file));
        if (before !== undefined && before !== entry.crc32 && place.file.startsWith(incoming)) place.file = await freeName(place.file);
        if (!(await makeRoom(entry.fileName, place, 'file', entry.crc32))) continue;
        brought.set(anyCase(place.file), entry.crc32);
        const mode = (entry.externalFileAttributes >>> 16) & 0o777 || 0o600;
        const write = async (at: string): Promise<void> => {
          const stream = await openEntry(zip, entry);
          if (place.renames && place.file.endsWith('.jsonl')) await writeTranscript(stream, at, place.renames[0], place.renames[1]);
          else await pipeline(stream, fs.createWriteStream(at, { mode, flags: 'wx' }));
          // A date in the future would make undo take it for something written later.
          const modified = new Date(Math.min(entry.getLastModDate().getTime(), change.header.time));
          await fsp.utimes(at, modified, modified);
        };
        if (place.file.startsWith(incoming)) {
          await fsp.mkdir(path.dirname(place.file), { recursive: true });
          await write(place.file);
        } else {
          const json = entry.fileName.startsWith('personal/') && place.file.endsWith('.json') ? await parsed(await openEntry(zip, entry)) : undefined;
          await change.create(place.file, write, { ...(place.with ? { with: place.with } : {}), ...(json === undefined ? {} : { json }) });
          tally.added++;
          written(entry.fileName);
          const project = projectOf(entry.fileName);
          const [area, , ...below] = entry.fileName.split('/');
          if (project && area === 'scratchpads') project.scratchpadFiles++;
          else if (project && area === 'projects' && below.length === 1 && below[0]?.endsWith('.jsonl') && SESSION_ID.test(below[0].slice(0, -6))) project.conversations++;
        }
      }
    } finally {
      zip.close();
    }
    for (const name of manifest.folders ?? []) {
      if (typeof name !== 'string' || inNotes(name)) continue;
      const inside = placeFor(library, `${name}/any`, destinations, request.personal, incoming);
      if (!inside) continue;
      if (name.split('/').some(forbidden)) {
        refused++;
        continue;
      }
      const { clears, ...place } = { ...inside, file: path.dirname(inside.file) };
      if (!(await makeRoom(name, name.startsWith('personal/') || !clears ? place : { ...place, clears }, 'folder'))) continue;
      await change.ensureFolder(place.file, place.with ? { with: place.with } : {});
      written(name);
      made++;
    }
    // Links come last, so that nothing is ever written through one.
    for (const link of process.platform === 'win32' ? [] : (manifest.links ?? [])) {
      const place = staysInside(link) && !inNotes(link.file) ? placeFor(library, link.file, destinations, request.personal, incoming) : null;
      ways.clear();
      if (!place || !(await makeRoom(link.file, place, link))) continue;
      await change.create(place.file, (at) => fsp.symlink(link.target, at), place.with ? { with: place.with } : {});
      written(link.file);
      made++;
    }
    await placeMemory({ library, change, manifest, destinations, incoming, mode: request.mode, tally, restored, notes, leaveOut, setAside });
    const own = new Set<string>();
    for (const project of request.settings ? manifest.projects : []) {
      const destination = destinations.get(project.id);
      const theirs = destination && project.folder ? settings[project.folder] : undefined;
      if (!destination || !theirs) continue;
      const config = await readConfig(library.at.configFile);
      // Another folder's entry shows which strokes are used, but not who will open this one.
      const example = Object.keys(config.projects ?? {}).map(oneDrive)[0];
      const key = keyFor(config, destination.folder, example);
      // Going back to the backup, its servers and tools take the place of those here. A second project in this folder adds to them.
      const goesBack = request.mode === 'replace' && !own.has(key);
      own.add(key);
      const changed = await change.settings(library.at.configFile, key, (current) => mergeSettings(shareableSettings(theirs), goesBack && current ? withoutShareable(current) : current));
      if (changed) settled++;
      const one = restored.get(project.id);
      if (changed && one) one.written++;
    }
    const got = [...restored.values()].filter((one) => one.written);
    if (got.length) change.header.title = got.length === 1 ? `${got[0]?.name} restored` : `${got.length} projects restored`;
    else if (request.personal) change.header.title = 'Personal settings restored';
    title = change.header.title;
    await fsp.rm(incoming, { recursive: true, force: true });
  }, folders);
  for (const one of folders) library.remember(one);
  library.forget();
  const first = destinations.values().next().value;
  const complete = [...restored.values()].filter((one) => !one.written && !one.left).length;
  const left = [
    refused && `${count(refused, 'file or folder was', 'files or folders were')} left out, because ${process.platform === 'win32' ? 'Windows' : 'this system'} doesn’t allow ${refused === 1 ? 'its name' : 'their names'}`,
    blocked.length && `${count(blocked.length, 'file or folder was', 'files or folders were')} left out, because of what is in ${blocked.length === 1 ? 'its' : 'their'} place now: ${[...new Set(blocked)].slice(0, 3).join(', ')}`,
    notes.alone.length && `${notes.alone.join(', ')} shared the notes of a project that is not here, and ${notes.alone.length === 1 ? 'has' : 'have'} none now`,
    notes.without.length && `${notes.without.join(', ')} shared the notes of a project that has none in this backup`,
  ].filter(Boolean);
  const kept = tally.kept.toLocaleString('en');
  const more = [
    notes.connected.length && `${notes.connected.join(', ')} connected to the shared notes again`, notes.listed && 'missing lines added to the list of notes',
    settled && `MCP servers and allowed tools restored${settled > 1 ? ` in ${settled} folders` : ''}`, made && !tally.added && `${count(made, 'empty folder or link', 'empty folders and links')} made again`,
  ].filter(Boolean);
  const got = [...(tally.added || !more.length ? [`${count(tally.added, 'file')} added`] : []), ...more].join(', ');
  const did = id
    ? [`${got}${tally.kept ? `, ${kept} already here and left alone` : ''}`, complete && `${count(complete, 'project was', 'projects were')} complete already`]
    : [left.length ? tally.kept && `${count(tally.kept, 'file is', 'files are')} already here` : tally.kept === 1 ? 'The file in the backup is already here' : tally.kept ? `All ${kept} files are already here` : 'Everything in it is already here'];
  return {
    title: id ? title : left.length ? 'Nothing was added' : 'Nothing was missing', activityId: id, ...(first ? { projectId: first.project } : {}), restored: [...restored.values()],
    detail: [...did, ...left].filter(Boolean).join('. '),
  };
}

/** Links and empty folders among a project's notes: Sienna brings back the notes themselves, one by one. */
const inNotes = (name: string): boolean => /^projects\/[^/]+\/memory(\/|$)/i.test(name);

/**
 * What keeps something from being put into this folder: a file where a folder
 * should be, a link, or a folder that is locked. Of the last `real` folders
 * none may be a link, because `staysInside` only holds while they are real
 * ones. Further up, a link will do if it leads to a folder. `known` keeps the
 * answers.
 */
async function inTheWay(folder: string, real: number, known: Map<string, string | null>): Promise<string | null> {
  const before = known.get(folder);
  if (before !== undefined) return before;
  let found: string | null = null;
  let missing = true;
  for (let at = folder, left = real; found === null && (missing || left > 0); at = path.dirname(at), left--) {
    const stat = await fsp.lstat(at).catch(() => null);
    if (stat && !stat.isDirectory() && (left > 0 || !(await isFolder(at)))) found = at;
    else if (stat && missing && !(await isOpen(at))) found = at;
    if (stat || path.dirname(at) === at) missing = false;
  }
  known.set(folder, found);
  return found;
}

/** Whether personal files may be behind a link that leads there: not when that is a folder with all of Claude's data in it, or a part of that data that is no personal one. */
async function mayLeadTo({ at }: ClaudeLibrary, real: string): Promise<boolean> {
  const places = [at.projectsDir, path.join(at.configDir, 'file-history'), path.join(at.configDir, 'tasks'), at.configDir, ...at.tempRoots];
  const data = await Promise.all(places.map((one) => fsp.realpath(one).catch(() => one)));
  return !data.some((one, i) => isInside(one, real) || (i < 3 && isInside(real, one)));
}

/**
 * A link that has taken the place of a personal folder and leads where nothing
 * may be put. With `beside`, also one that leads to another folder beside it,
 * whose files would be taken for its own: a backup keeps such a link as a link.
 */
async function turnedLink(library: ClaudeLibrary, parts: string[], beside: boolean): Promise<string | null> {
  const { configDir } = library.at;
  const own = path.join(configDir, parts[1] ?? '');
  for (let i = 3; i < parts.length; i++) {
    const at = path.join(configDir, ...parts.slice(1, i));
    const stat = await fsp.lstat(at).catch(() => null);
    const real = stat?.isSymbolicLink() ? await fsp.realpath(at).catch(() => null) : null;
    if (real === null) continue;
    const mine = (await fsp.realpath(own)) + path.sep;
    if ((beside && [real, ...(await linkChain(at))].some((one) => one.startsWith(mine))) || !(await mayLeadTo(library, real))) return at;
  }
  return null;
}

async function parsed(stream: Readable): Promise<unknown> {
  try {
    return JSON.parse(Buffer.concat(await stream.toArray() as Buffer[]).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

interface Place {
  file: string;
  /** What has to go first when the backup replaces what is here. */
  clears?: string;
  renames?: [string, string];
  /** The conversation it belongs to. */
  with?: string;
}

/** Windows can't write some of these names, and nobody can open or delete the others once they are there. A name from a Mac can be too long for Linux. */
const forbidden = (name: string): boolean =>
  process.platform !== 'win32' ? Buffer.byteLength(name) > 255 && process.platform === 'linux' : (/[<>:"|?*\u0001-\u001f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name));

/** Where an entry of the backup goes, or null to leave it out. Names are checked, never trusted. */
function placeFor(library: ClaudeLibrary, name: string, destinations: Map<string, Destination>, personal: boolean, incoming: string): Place | null {
  const parts = name.split('/');
  if (name.endsWith('/') || parts.some((part) => part === '' || part === '.' || part === '..' || /[\\\0]/.test(part))) return null;
  const [area, first = '', second = '', third = ''] = parts;
  const rest = (from: number): string => path.join(...parts.slice(from));
  const { configDir, projectsDir, tempRoots } = library.at;

  if (area === 'personal') {
    const allowed = parts.length === 2 ? PERSONAL_FILES.includes(first) : PERSONAL_FOLDERS.includes(first);
    return personal && allowed ? { file: path.join(configDir, rest(1)), clears: path.join(configDir, rest(1)) } : null;
  }
  if (area === 'file-history' || area === 'tasks') {
    if (parts.length < 3) return null;
    for (const { sessions, shared, project } of destinations.values()) {
      const session = sessions.get(first);
      if (session) return { file: path.join(configDir, area, session, rest(2)), ...(shared(session) ? {} : { clears: path.join(configDir, area, session) }), with: path.join(projectsDir, project, `${session}.jsonl`) };
    }
    return null;
  }
  const destination = destinations.get(first);
  if (!destination || parts.length < 3) return null;
  if (area === 'projects') {
    if (second === 'memory') return parts.length > 3 ? { file: path.join(incoming, first, rest(3)) } : null;
    const original = second.endsWith('.jsonl') ? second.slice(0, -6) : second;
    const session = destination.sessions.get(original);
    const folder = path.join(projectsDir, destination.project);
    if (!session) return { file: path.join(folder, rest(2)) };
    // Without the ending it is some other file that has the name of a conversation.
    const isTranscript = parts.length === 3 && second !== original;
    if (parts.length === 3 && !isTranscript) return { file: path.join(folder, session), clears: path.join(folder, session) };
    return {
      file: isTranscript ? path.join(folder, `${session}.jsonl`) : path.join(folder, session, rest(3)),
      clears: path.join(folder, isTranscript ? `${session}.jsonl` : session),
      ...(session === original ? {} : { renames: [original, session] as [string, string] }),
      ...(isTranscript ? {} : { with: path.join(folder, `${session}.jsonl`) }),
    };
  }
  if (area === 'scratchpads' && parts.length > 4 && SESSION_ID.test(second) && tempRoots[0]) {
    const session = destination.idOf(second);
    // Without its conversation, a scratchpad is only found by the long name.
    const below = path.join(...(third === 'short' && (session === second || destination.sessions.has(second)) ? ['s', shortScratchpadName(session)] : [destination.project, session]), 'scratchpad');
    // There can be more than one temp folder. It goes where it is already, and for the whole of this restore: by the next file it may have been set aside.
    const root = destination.roots.get(below) ?? tempRoots.find((one) => statNow(path.join(one, below))?.isDirectory()) ?? tempRoots[0];
    destination.roots.set(below, root);
    const base = path.join(root, below);
    return { file: path.join(base, rest(4)), ...(third === 'short' && destination.shared(session) ? {} : { clears: base }), with: path.join(projectsDir, destination.project, `${session}.jsonl`) };
  }
  return null;
}

/** The folder an entry belongs to: one project, one scratchpad, one skill folder. */
const ownFolder = (name: string): string[] => name.split('/').slice(0, name.startsWith('scratchpads/') ? 4 : 2);

/**
 * True when a link leads around inside its own folder. The way up may only
 * come first: `a/../../b` could climb out through another link called `a`.
 */
function staysInside({ file, target }: { file: string; target: string }): boolean {
  if (typeof file !== 'string' || typeof target !== 'string' || !target || /[\\\0]/.test(target)) return false;
  if (path.posix.isAbsolute(target) || path.win32.isAbsolute(target) || path.posix.normalize(target).replace(/\/$/, '') !== target.replace(/\/$/, '')) return false;
  const own = ownFolder(file).join('/');
  const leads = path.posix.join(path.posix.dirname(file), target);
  return leads === own || leads.startsWith(`${own}/`);
}

/** The real place of something that may not be there yet. Two paths can lead to one folder, and what was just brought there has to stay. */
const realPlace = async (at: string): Promise<string> => path.join(await fsp.realpath(path.dirname(at)).catch(() => path.dirname(at)), path.basename(at));

/** Names of projects that shared the notes of one that is not here, or of one that has none, and of those that read the shared notes again. */
interface SharedNotes { alone: string[]; without: string[]; connected: string[]; /** Lists of notes that got more lines. */ listed: number }

interface Restoring {
  library: ClaudeLibrary;
  change: Change;
  manifest: BackupManifest;
  destinations: Map<string, Destination>;
  incoming: string;
  mode: 'add' | 'replace';
  tally: { added: number; kept: number };
  restored: Map<string, RestoredProject>;
  notes: SharedNotes;
  leaveOut: (name: string, at: string) => void;
  setAside: (at: string) => Promise<boolean>;
}

/** Whether this is a link to the memory of a project that is gone. One that leads anywhere else may lead to a drive that is not there at the moment. */
async function holdsNothing(library: ClaudeLibrary, memory: string): Promise<boolean> {
  const [target] = await linkChain(memory);
  return target !== undefined && !(await isFolder(memory)) && isInside(target, await fsp.realpath(library.at.projectsDir).catch(() => library.at.projectsDir));
}

async function placeMemory({ library, change, manifest, destinations, incoming, mode, tally, restored, notes, leaveOut, setAside }: Restoring): Promise<void> {
  const cleared = new Set<string>();
  const all = [...destinations.values()];
  for (const [original, destination] of destinations) {
    const source = path.join(incoming, original);
    if (!(await isFolder(source))) continue;
    const memory = path.join(library.projectFolder(destination.memory), 'memory');
    const missing = (at: string): void => leaveOut(`projects/${original}/memory`, at);
    // In a repository the notes are those of the whole repository. They only make room when its own project comes back.
    const itsOwn = all.some((one) => one.project === destination.memory);
    // Two projects of one repository share its memory: the second adds to what the first brought back.
    const place = await realPlace(memory);
    if (mode === 'replace' && itsOwn && !cleared.has(place) && (await exists(memory)) && !(await setAside(memory))) missing(memory);
    cleared.add(place);
    const project = restored.get(original);
    if (await isFolder(memory)) {
      const { added, kept, listed } = await mergeMemory(change, source, await fsp.realpath(memory), { leaveOut: missing });
      tally.added += added;
      tally.kept += kept;
      notes.listed += Number(listed);
      if (project) [project.notes, project.written] = [added, project.written + added + Number(listed)];
      continue;
    }
    const { files } = await walk(source);
    if (await holdsNothing(library, memory)) await setAside(memory);
    const at = (await exists(memory)) ? memory : await inTheWay(path.dirname(memory), 0, new Map());
    if (at !== null) {
      for (const _ of files) missing(at);
      continue;
    }
    await change.copy(source, memory);
    tally.added += files.length;
    if (project) [project.notes, project.written] = [files.length, project.written + files.length];
  }
  for (const project of manifest.projects) {
    const destination = destinations.get(project.id);
    if (!destination || !project.memoryLink) continue;
    const link = path.join(library.projectFolder(destination.project), 'memory');
    const shared = destinations.get(project.memoryLink);
    // Restored before, or here all the time: on another computer it has another name.
    const owner = shared ? null : (manifest.projects.find((one) => one.id === project.memoryLink)?.folder ?? null);
    const owned = owner && translateFolder(owner, manifest.homeDir, library.at.homeDir);
    const target = path.join(library.projectFolder(shared?.memory ?? (owned ? library.idOf(memoryRoot(await asFiled(owned))) : project.memoryLink)), 'memory');
    if (link === target) continue;
    if (await isFolder(link)) {
      // It has notes of its own by now. They stay, unless it goes back to the backup; what came there with another project stays in any case.
      if (mode !== 'replace' || !(await isFolder(target)) || (await samePlace(link, target)) || cleared.has(await realPlace(link))) continue;
      if (!(await setAside(link))) {
        leaveOut(`projects/${project.id}/memory`, link);
        continue;
      }
    }
    const one = restored.get(project.id);
    const at = (await exists(link)) && !(await holdsNothing(library, link)) ? link : await inTheWay(path.dirname(link), 0, new Map());
    if (!(await isFolder(target))) {
      (shared ? notes.without : notes.alone).push(project.name);
      if (one) one.left++;
    } else if (at !== null) leaveOut(`projects/${project.id}/memory`, at);
    else {
      await change.link(target, link);
      notes.connected.push(project.name);
      if (one) one.written++;
    }
  }
}
