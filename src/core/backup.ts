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
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { mergeMemory } from './carry.ts';
import { writeTranscript } from './copy-transcript.ts';
import { keyFor, mergeSettings, readConfig, settingsOf, shareableSettings, type FolderSettings } from './config-file.ts';
import { asFiled, exists, isFolder, rename, walk } from './files.ts';
import type { Change, Journal } from './journal.ts';
import type { ClaudeLibrary } from './library.ts';
import { anyCase, memoryRoot, oneDrive, SESSION_ID, shortScratchpadName } from './paths.ts';
import { count, formatBytes } from '../shared/format.ts';
import { isSecret } from '../shared/secrets.ts';
import type { BackupManifest, BackupOptions, BackupProject, BackupSizes, Outcome, Progress, RestoredProject, RestorePreview, RestoreRequest } from './types.ts';
import { randomUUID } from 'node:crypto';

type Part = keyof BackupSizes;
type Report = (progress: Progress) => void;

interface Planned {
  name: string;
  path: string;
  bytes: number;
  modified: number;
  mode: number;
  part: Part;
}

const PERSONAL_FILES = ['CLAUDE.md', 'settings.json', 'keybindings.json', 'history.jsonl'];
const PERSONAL_FOLDERS = ['agents', 'commands', 'skills', 'rules', 'output-styles', 'themes', 'workflows', 'agent-memory', 'plans'];
const ALREADY_SMALL = /\.(png|jpe?g|gif|webp|avif|zip|gz|tgz|xz|bz2|7z|pdf|docx|xlsx|pptx|woff2|mp[34]|mov|webm)$/i;

async function gather(library: ClaudeLibrary, options: BackupOptions): Promise<{ files: Planned[]; projects: BackupProject[]; links: BackupManifest['links']; left: Part[]; personal: string[] }> {
  const { scope } = options;
  const files: Planned[] = [];
  const links: BackupManifest['links'] = [];
  const left: Part[] = [];
  const projects: BackupProject[] = [];
  const personal: string[] = [];

  const addFolder = async (folder: string, prefix: string, part: Part, options_: { bundle?: boolean; follow?: boolean; skip?: (file: string) => boolean } = {}): Promise<{ files: number; bytes: number }> => {
    const found = await walk(folder, { bundle: options_.bundle ?? false });
    const total = { files: 0, bytes: 0 };
    for (const one of found.files) {
      if (isSecret(one.file) || options_.skip?.(one.file)) continue;
      if (one.link !== null) {
        const link = { file: `${prefix}/${one.file}`, target: one.link.replaceAll('\\', '/').replace(/^(\.\/+)+/, '') };
        if (staysInside(link)) links.push(link);
        else if (!options_.follow || one.file.includes('/') || !(await follow(one.path, link.file))) left.push(part);
        continue;
      }
      files.push({ name: `${prefix}/${one.file}`, path: one.path, bytes: one.bytes, modified: one.modified, mode: one.mode, part });
      total.files++;
      total.bytes += one.bytes;
    }
    if (options.dependencies) for (const bundle of found.bundles) await addFolder(bundle.path, `${prefix}/${bundle.file}`, 'dependencies');
    return total;
  };

  /** Skills are often links to a folder shared with other tools, and useless in a backup without what is in it. */
  const follow = async (link: string, name: string): Promise<boolean> => {
    const real = await fsp.realpath(link).catch(() => null);
    const stat = real && (await fsp.stat(real));
    if (!real || !stat || isSecret(real)) return false;
    if (stat.isDirectory()) await addFolder(real, name, 'personal', { bundle: true });
    else if (stat.isFile()) files.push({ name, path: real, bytes: stat.size, modified: stat.mtimeMs, mode: stat.mode, part: 'personal' });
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
    const belongs = (file: string): boolean => !only || file === `${only}.jsonl` || file.startsWith(`${only}/`);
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
      for (const kind of ['file-history', 'tasks']) bytes += (await addFolder(path.join(library.at.configDir, kind, sessionId), `${kind}/${sessionId}`, 'conversations')).bytes;
    }
    projects.push({
      id: project.id, name: project.name, folder: project.folder, notes: only ? 0 : project.notes, scratchpadFiles, bytes, memoryLink: keepLink,
      sessions: sessions.map((one) => ({ id: one.sessionId, title: one.title })),
    });
  }

  if (scope.kind === 'everything') {
    for (const name of PERSONAL_FILES) {
      const file = path.join(library.at.configDir, name);
      const stat = await fsp.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      files.push({ name: `personal/${name}`, path: file, bytes: stat.size, modified: stat.mtimeMs, mode: stat.mode, part: 'personal' });
      personal.push(name);
    }
    for (const name of PERSONAL_FOLDERS) {
      await addFolder(path.join(library.at.configDir, name), `personal/${name}`, 'personal', { follow: true });
      if (files.some((file) => file.name.startsWith(`personal/${name}/`))) personal.push(name);
    }
  }
  return { files, projects, links, left, personal };
}

export async function backupSizes(library: ClaudeLibrary, options: BackupOptions): Promise<BackupSizes> {
  const zero = () => ({ files: 0, bytes: 0 });
  const sizes: BackupSizes = { notes: zero(), conversations: zero(), scratchpads: zero(), dependencies: zero(), personal: zero() };
  for (const file of (await gather(library, { ...options, scratchpads: false, dependencies: false })).files) {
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
  const files = gathered.files.filter((file) => wants[file.part]);
  const names = new Set(files.map((file) => file.name));
  const inside = (prefix: string): boolean => files.some((file) => file.name.startsWith(prefix));
  const manifest: BackupManifest = {
    format: 1, app, created: new Date().toISOString(), platform: process.platform, homeDir: library.at.homeDir, scope: options.scope.kind,
    projects: gathered.projects.map((project) => ({
      ...project,
      sessions: project.sessions.filter((one) => names.has(`projects/${project.id}/${one.id}.jsonl`)),
      scratchpadFiles: wants.scratchpads ? project.scratchpadFiles : 0,
      bytes: files.reduce((sum, file) => sum + (file.name.split('/')[1] === project.id ? file.bytes : 0), 0),
    })),
    personal: wants.personal ? gathered.personal : [],
    links: gathered.links.filter((link) => (link.file.startsWith('personal/') ? wants.personal : inside(`${path.posix.dirname(link.file)}/`))),
    files: files.length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
  };
  const config = await readConfig(library.at.configFile).catch(() => null);
  const settings: Record<string, FolderSettings> = {};
  for (const project of manifest.projects) {
    const keep = shareableSettings(settingsOf(config, project.folder)?.settings ?? {});
    if (project.folder && Object.keys(keep).length) settings[project.folder] = keep;
  }

  const zip = new yazl.ZipFile();
  const text = (value: unknown): Buffer => Buffer.from(JSON.stringify(value, null, 2));
  zip.addBuffer(text(manifest), 'manifest.json');
  if (Object.keys(settings).length) zip.addBuffer(text(settings), 'settings/folders.json');
  let done = 0;
  for (const file of files) {
    zip.addReadStreamLazy(file.name, { mtime: new Date(file.modified), mode: (file.mode & 0o777) | 0o100600, compress: !ALREADY_SMALL.test(file.name) }, (ready) => {
      // Claude Code may add to a transcript while we read: stop at the size we planned for.
      const stream: Readable = file.bytes ? fs.createReadStream(file.path, { end: file.bytes - 1 }) : fs.createReadStream(file.path);
      stream.on('data', (chunk) => {
        done += chunk.length;
        report({ task: 'Backing up', done, total: manifest.bytes });
      });
      stream.once('error', (error) => zip.emit('error', error));
      ready(null, stream);
    });
  }
  zip.end();

  const part = `${to}.part`;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', reject);
      pipeline(zip.outputStream, fs.createWriteStream(part, { mode: 0o600 })).then(resolve, reject);
    });
    await verify(part, manifest, report);
    await rename(part, to); // A large new file is what a virus scanner looks at first.
  } catch (error) {
    await fsp.rm(part, { force: true });
    throw error;
  }
  const { size } = await fsp.stat(to);
  const left = gathered.left.filter((part) => wants[part]).length;
  return { title: 'Backup saved and checked', detail: `${count(manifest.files, 'file')}, ${formatBytes(size)}${left ? `. ${count(left, 'link')} to places outside these folders ${left === 1 ? 'was' : 'were'} left out` : ''}`, activityId: null, file: to };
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

async function verify(file: string, manifest: BackupManifest, report: Report): Promise<void> {
  const zip = await openZip(file);
  let files = 0;
  let done = 0;
  try {
    for await (const entry of entriesOf(zip)) {
      let sum = 0;
      for await (const chunk of (await openEntry(zip, entry)) as AsyncIterable<Buffer>) {
        sum = crc32(chunk, sum);
        done += chunk.length;
        report({ task: 'Checking the backup', done, total: manifest.bytes });
      }
      if (sum >>> 0 !== entry.crc32 >>> 0) throw new Error(`The backup could not be verified: ${entry.fileName} does not match.`);
      if (entry.fileName !== 'manifest.json' && entry.fileName !== 'settings/folders.json') files++;
    }
  } finally {
    zip.close();
  }
  if (files !== manifest.files) throw new Error(`The backup could not be verified: it holds ${files} files instead of ${manifest.files}.`);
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
      if (entry.uncompressedSize > 50_000_000) throw new Error('This backup’s description is too large to be real.');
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
  /** New ids for sessions that already exist under another project here. */
  sessions: Map<string, string>;
}

export async function restore(library: ClaudeLibrary, journal: Journal, request: RestoreRequest, report: Report = () => undefined): Promise<Outcome> {
  const { manifest, settings } = await readManifest(request.file);
  const targets = request.targets.filter((one) => one.include);
  if (!targets.length && !request.personal) throw new Error('Choose at least one project to restore.');
  const running = await library.running();
  const destinations = new Map<string, Destination>();
  for (const target of targets) {
    const project = manifest.projects.find((one) => one.id === target.projectId);
    if (!project || !/^[A-Za-z0-9-]+$/.test(project.id)) throw new Error('This backup lists a project it does not describe.');
    if (!path.isAbsolute(target.folder)) throw new Error(`Choose a folder for ${project.name}.`);
    const folder = await asFiled(target.folder);
    const id = library.idOf(folder);
    const memory = library.idOf(memoryRoot(folder));
    const busy = running.find((one) => anyCase(library.idOf(one.cwd)) === anyCase(id) || anyCase(library.idOf(memoryRoot(one.cwd))) === anyCase(memory));
    if (busy && request.mode === 'replace') throw new Error(`Claude Code is open in ${folder}. Close it before replacing what is there.`);
    const sessions = new Map<string, string>();
    for (const { id: session } of project.sessions) {
      if (!SESSION_ID.test(session)) throw new Error('This backup lists a conversation with an invalid id.');
      const elsewhere = library.conversations().some((one) => one.sessionId === session && one.projectId !== id);
      sessions.set(session, elsewhere ? randomUUID() : session);
    }
    destinations.set(project.id, { folder, project: id, memory, sessions });
  }

  const names = targets.map((one) => manifest.projects.find((project) => project.id === one.projectId)?.name ?? one.projectId);
  let title = names.length === 1 ? `${names[0]} restored` : names.length ? `${names.length} projects restored` : 'Personal settings restored';
  const tally = { added: 0, kept: 0 };
  let refused = 0;
  const restored = new Map<string, RestoredProject>();
  for (const [original, { folder, project }] of destinations) {
    restored.set(original, { id: project, name: manifest.projects.find((one) => one.id === original)?.name ?? original, folder, notes: 0, conversations: 0, scratchpadFiles: 0, written: 0 });
  }

  const { id } = await journal.run(title, `From ${path.basename(request.file)}, made on ${manifest.created.slice(0, 10)}.`, async (change) => {
    const incoming = path.join(change.folder, 'incoming');
    const cleared = new Set<string>();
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
        if (request.mode === 'replace' && place.clears && !cleared.has(place.clears)) {
          cleared.add(place.clears);
          if (await exists(place.clears)) await change.setAside(place.clears);
        }
        if (await exists(place.file)) {
          tally.kept++;
          continue;
        }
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
          const [area, original = '', ...below] = entry.fileName.split('/');
          const project = restored.get(original) ?? restored.get([...destinations].find(([, one]) => one.sessions.has(original))?.[0] ?? '');
          if (project) project.written++;
          if (project && area === 'scratchpads') project.scratchpadFiles++;
          else if (project && area === 'projects' && below.length === 1 && below[0]?.endsWith('.jsonl')) project.conversations++;
        }
      }
    } finally {
      zip.close();
    }
    // Links come last, so that nothing is ever written through one.
    for (const link of manifest.links ?? []) await restoreLink(library, change, link, destinations, request.personal);
    await placeMemory(library, change, manifest, destinations, incoming, request.mode, tally, restored);
    for (const project of request.settings ? manifest.projects : []) {
      const destination = destinations.get(project.id);
      const theirs = destination && project.folder ? settings[project.folder] : undefined;
      if (!destination || !theirs) continue;
      const config = await readConfig(library.at.configFile);
      // Another folder's entry shows which strokes are used, but not who will open this one.
      const example = Object.keys(config.projects ?? {}).map(oneDrive)[0];
      const changed = await change.settings(library.at.configFile, keyFor(config, destination.folder, example), (current) => mergeSettings(shareableSettings(theirs), current));
      const one = restored.get(project.id);
      if (changed && one) one.written++;
    }
    const got = [...restored.values()].filter((one) => one.written);
    if (got.length) change.header.title = got.length === 1 ? `${got[0]?.name} restored` : `${got.length} projects restored`;
    else if (request.personal) change.header.title = 'Personal settings restored';
    title = change.header.title;
    await fsp.rm(incoming, { recursive: true, force: true });
  });
  for (const destination of destinations.values()) library.remember(destination.folder);
  library.forget();
  const first = destinations.values().next().value;
  const complete = [...restored.values()].filter((one) => !one.written).length;
  const all = tally.kept === 1 ? 'the file in the backup is' : `all ${tally.kept.toLocaleString('en')} files are`;
  const left = refused ? `. ${count(refused, 'file was', 'files were')} left out, because Windows doesn’t allow ${refused === 1 ? 'its name' : 'their names'}` : '';
  return {
    title: id ? title : 'Nothing was missing', activityId: id, ...(first ? { projectId: first.project } : {}), restored: [...restored.values()],
    detail: (id ? `${count(tally.added, 'file')} added${tally.kept ? `, ${tally.kept.toLocaleString('en')} already here and left alone` : ''}${complete ? `. ${count(complete, 'project was', 'projects were')} complete already` : ''}` : `${all[0]?.toUpperCase()}${all.slice(1)} already here`) + left,
  };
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

/** Windows can't write some of these names, and nobody can open or delete the others once they are there. */
const forbidden = (name: string): boolean =>
  process.platform === 'win32' && (/[<>:"|?*\u0001-\u001f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name));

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
    for (const { sessions, project } of destinations.values()) {
      const session = sessions.get(first);
      if (session) return { file: path.join(configDir, area, session, rest(2)), clears: path.join(configDir, area, session), with: path.join(projectsDir, project, `${session}.jsonl`) };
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
    const isTranscript = parts.length === 3;
    return {
      file: isTranscript ? path.join(folder, `${session}.jsonl`) : path.join(folder, session, rest(3)),
      clears: path.join(folder, isTranscript ? `${session}.jsonl` : session),
      ...(session === original ? {} : { renames: [original, session] as [string, string] }),
      ...(isTranscript ? {} : { with: path.join(folder, `${session}.jsonl`) }),
    };
  }
  if (area === 'scratchpads' && parts.length > 4 && SESSION_ID.test(second) && tempRoots[0]) {
    const session = destination.sessions.get(second) ?? second;
    const base = third === 'short' ? path.join(tempRoots[0], 's', shortScratchpadName(session)) : path.join(tempRoots[0], destination.project, session);
    return { file: path.join(base, 'scratchpad', rest(4)), clears: path.join(base, 'scratchpad'), with: path.join(projectsDir, destination.project, `${session}.jsonl`) };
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

async function restoreLink(library: ClaudeLibrary, change: Change, link: { file: string; target: string }, destinations: Map<string, Destination>, personal: boolean): Promise<void> {
  if (!staysInside(link)) return;
  const place = placeFor(library, link.file, destinations, personal, '');
  if (!place || process.platform === 'win32' || /(^|\/)memory(\/|$)/i.test(link.file)) return;
  // `staysInside` reads the path as text, which only holds while every folder on the way is a real one.
  const below = link.file.split('/').length - ownFolder(link.file).length - 1;
  for (let folder = path.dirname(place.file), i = 0; i < below; folder = path.dirname(folder), i++) {
    if (await fsp.lstat(folder).then((stat) => stat.isSymbolicLink(), () => false)) return;
  }
  if (await exists(place.file)) return;
  await change.create(place.file, (at) => fsp.symlink(link.target, at));
}

async function placeMemory(library: ClaudeLibrary, change: Change, manifest: BackupManifest, destinations: Map<string, Destination>, incoming: string, mode: 'add' | 'replace', tally: { added: number; kept: number }, restored: Map<string, RestoredProject>): Promise<void> {
  const cleared = new Set<string>();
  for (const [original, destination] of destinations) {
    const source = path.join(incoming, original);
    if (!(await isFolder(source))) continue;
    const memory = path.join(library.projectFolder(destination.memory), 'memory');
    // Two projects of one repository share its memory: the second adds to what the first brought back.
    if (mode === 'replace' && !cleared.has(memory) && (await exists(memory))) await change.setAside(memory);
    cleared.add(memory);
    const project = restored.get(original);
    if (await isFolder(memory)) {
      const { added, kept } = await mergeMemory(change, source, await fsp.realpath(memory));
      tally.added += added;
      tally.kept += kept;
      if (project) [project.notes, project.written] = [added, project.written + added];
    } else {
      const { files } = await walk(source);
      await change.copy(source, memory);
      tally.added += files.length;
      if (project) [project.notes, project.written] = [files.length, project.written + files.length];
    }
  }
  for (const project of manifest.projects) {
    const destination = destinations.get(project.id);
    if (!destination || !project.memoryLink) continue;
    const link = path.join(library.projectFolder(destination.project), 'memory');
    const shared = destinations.get(project.memoryLink);
    const target = path.join(library.projectFolder(shared?.memory ?? project.memoryLink), 'memory');
    if (!(await exists(link)) && (await isFolder(target)) && link !== target) {
      await change.link(target, link);
      const one = restored.get(project.id);
      if (one) one.written++;
    }
  }
}
