/** What Claude Code has stored on this computer, read without changing any of it. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config-file.ts';
import { exists, isFolder, linkChain, listFolder, lookOf, walk } from './files.ts';
import { pickFolder, suggestFolders } from './find-folder.ts';
import { allowed, findLocations, folderName, isInside, memoryRoot, SESSION_ID, shortScratchpadName, type Locations } from './paths.ts';
import { asksIn, emptyIndex, MARK, readMessages, readOn, type TranscriptIndex } from './transcript.ts';
import type { Area, Ask, Conversation, FolderSuggestion, Library, Note, Project, RunningSession, ScratchFile, Transcript } from './types.ts';

interface StoredTranscript {
  file: string;
  bytes: number;
  modified: number;
  index: TranscriptIndex;
  /** Size and date at the last attempt to read it, also when that failed or its last line was unfinished. */
  tried: string;
  /** Set while the first pass is still to come. */
  read: Promise<TranscriptIndex> | null;
}

interface Measured {
  /** When to look at the disk again. */
  until: number;
  files: ScratchFile[];
}

const TMPFS = 0x01021994;
const MEASURE_AGAIN_AFTER = 20_000;
const LOOK_BESIDE_AFTER = 2000;

export class ClaudeLibrary {
  readonly at: Locations;
  #projects: Project[] = [];
  #notes = new Map<string, Note[]>();
  #sessions = new Map<string, StoredTranscript>();
  #scratch = new Map<string, Measured>();
  #beside = new Map<string, Measured>();
  #written = new Map<string, string>();

  constructor(locations: Locations = findLocations()) {
    this.at = locations;
  }

  get projects(): readonly Project[] {
    return this.#projects;
  }

  project(id: string): Project {
    const project = this.#projects.find((one) => one.id === id);
    if (!project) throw new Error('That project is no longer there.');
    return project;
  }

  projectFolder(id: string): string {
    if (!id || id !== path.basename(id) || id === '.' || id === '..') throw new Error('Unknown project.');
    return path.join(this.at.projectsDir, id);
  }

  /** The folder a project's notes are really in, after following a link. */
  async memoryFolder(id: string): Promise<string> {
    const folder = path.join(this.projectFolder(id), 'memory');
    return fsp.realpath(folder).catch(() => folder);
  }

  /** Tells the library which folder a project belongs to, when only Sienna knows. */
  remember(folder: string): void {
    this.#written.set(folderName(folder), folder);
  }

  async scan(): Promise<Library> {
    const [config, running, settings, entries] = await Promise.all([
      readConfig(this.at.configFile).catch(() => ({ projects: {} })),
      this.running(),
      fsp.readFile(path.join(this.at.configDir, 'settings.json'), 'utf8').then((text) => JSON.parse(text) as Record<string, unknown>, () => ({}) as Record<string, unknown>),
      listFolder(this.at.projectsDir),
    ]);
    const known = Object.keys(config.projects ?? {}).map((key) => path.normalize(key));
    // `<project>.<hash>` folders only hold files saved from connectors; they are not projects.
    const ids = entries.filter((entry) => entry.isDirectory() && !/\.[0-9a-f]{16}$/.test(entry.name)).map((entry) => entry.name);
    const projects = (await Promise.all(ids.map((id) => this.#readProject(id, known)))).filter((project) => project !== null);
    this.#dropGone(); // Claude Code deletes old conversations by itself.

    const links = await this.memoryLinks();
    const byId = new Map(projects.map((project) => [project.id, project]));
    for (const project of projects) {
      for (const place of links.find((one) => one.id === project.id)?.chain ?? []) byId.get(this.#ownerOfMemory(place) ?? '')?.sharedWith.push(project.id);
      if (project.folder && project.folderState === 'present' && !project.notes) {
        const root = folderName(memoryRoot(project.folder));
        if (root !== project.id && byId.get(root)?.notes) project.memoryFrom = root;
      }
    }
    for (const session of running) ownerOf(session, projects)?.running.push(session);
    this.#projects = projects.sort((a, b) => b.lastUsed - a.lastUsed || a.name.localeCompare(b.name));

    const tempRoot = this.at.tempRoots[0] ?? '';
    const inMemory = process.platform === 'linux' && (await fsp.statfs(path.dirname(tempRoot)).then((stat) => stat.type === TMPFS, () => false));
    const { autoMemoryDirectory: custom, cleanupPeriodDays: days } = settings;
    return {
      configDir: this.at.configDir,
      homeDir: this.at.homeDir,
      tempRoot,
      scratchpadStore: inMemory ? 'memory' : 'temp',
      customMemoryFolder: typeof custom === 'string' ? custom : null,
      retentionDays: typeof days === 'number' ? days : 30,
      projects: this.#projects,
    };
  }

  async #readProject(id: string, known: string[]): Promise<Project | null> {
    const folder = this.projectFolder(id);
    const inside = await listFolder(folder);
    const transcripts: StoredTranscript[] = [];
    await Promise.all(
      inside.map(async (entry) => {
        const sessionId = entry.name.slice(0, -6);
        if (!entry.isFile() || !entry.name.endsWith('.jsonl') || !SESSION_ID.test(sessionId)) return;
        const file = path.join(folder, entry.name);
        const stat = await fsp.stat(file).catch(() => null);
        if (!stat) return;
        const before = this.#sessions.get(file);
        const stored: StoredTranscript = before && before.index.size <= stat.size ? before : { file, bytes: 0, modified: 0, index: emptyIndex(), tried: '', read: null };
        stored.bytes = stat.size;
        stored.modified = stat.mtimeMs;
        if (!stored.index.size) await peek(stored);
        this.#sessions.set(file, stored);
        transcripts.push(stored);
      }),
    );
    const [notes, link] = await Promise.all([this.#readNotes(id), readLink(path.join(folder, 'memory'))]);
    this.#notes.set(id, notes);
    if (!transcripts.length && !notes.length && !link) return null;

    const written = [this.#written.get(id), ...transcripts.flatMap((one) => one.index.folders), ...known].filter((one) => one !== undefined);
    const working = await pickFolder(id, written);
    const measured = this.#measuredFor(id);
    return {
      id,
      name: working ? path.basename(working) || working : this.#shortName(id),
      folder: working,
      folderState: working ? ((await isFolder(working)) ? 'present' : 'missing') : 'unknown',
      notes: notes.length,
      conversations: transcripts.length,
      files: measured && measured.length,
      noteBytes: notes.reduce((sum, note) => sum + note.bytes, 0),
      conversationBytes: transcripts.reduce((sum, one) => sum + one.bytes, 0),
      scratchpadBytes: measured && measured.reduce((sum, file) => sum + file.bytes, 0),
      lastUsed: Math.max(0, ...transcripts.map((one) => one.modified), ...(link ? [] : notes.map((note) => note.modified))),
      running: [],
      memoryLink: link && { target: link.target, broken: link.broken, projectId: this.#ownerOfMemory(link.target) },
      sharedWith: [],
      memoryFrom: null,
    };
  }

  /** The project whose own folder this memory is in, if it is one. */
  #ownerOfMemory(memory: string): string | null {
    const id = path.relative(this.at.projectsDir, path.dirname(memory));
    return id && !/[\\/]|^\.\./.test(id) ? id : null;
  }

  /** Projects whose memory is a link, and every place it leads through, as they are on the disk now. */
  async memoryLinks(): Promise<{ id: string; link: string; chain: string[] }[]> {
    const list = await Promise.all((await listFolder(this.at.projectsDir)).map(async ({ name: id }) => {
      const link = path.join(this.projectFolder(id), 'memory');
      return { id, link, chain: await linkChain(link) };
    }));
    return list.filter((one) => one.chain.length);
  }

  /** Projects that read this one's memory, directly or through another. */
  async readersOf(id: string): Promise<string[]> {
    const memory = path.join(this.projectFolder(id), 'memory');
    return (await this.memoryLinks()).filter((one) => one.chain.includes(memory)).map((one) => one.id);
  }

  #shortName(id: string): string {
    const home = `${folderName(this.at.homeDir)}-`;
    return id.startsWith(home) ? id.slice(home.length) : id;
  }

  async #readNotes(id: string): Promise<Note[]> {
    const folder = await this.memoryFolder(id);
    const { files } = await walk(folder);
    const texts = await Promise.all(files.filter((one) => one.link === null && /\.(md|txt)$/i.test(one.file)).map(async (one) => ({ ...one, text: await fsp.readFile(one.path, 'utf8').catch(() => '') })));
    const index = texts.find((one) => one.file === 'MEMORY.md')?.text ?? '';
    const listed = new Map<string, { title: string; hook: string }>();
    for (const match of index.matchAll(/\[([^\]]+)\]\(([^)]+)\)\s*(?:[—–:-]+\s*(.*))?/g)) {
      listed.set(decodeURI_(match[2] ?? ''), { title: match[1] ?? '', hook: match[3] ?? '' });
    }
    return texts
      .map(({ file, path: full, bytes, modified, text }): Note => {
        const { fields } = splitFrontmatter(text);
        const entry = listed.get(file);
        const isIndex = file === 'MEMORY.md';
        return {
          kind: 'note', projectId: id, file, path: full, bytes, modified,
          title: isIndex ? 'Index of notes' : entry?.title || titleFrom(file),
          summary: isIndex ? 'The list Claude reads at the start of every session' : fields.description || entry?.hook || firstLine(text),
          type: isIndex ? 'index' : (fields.type ?? ''),
        };
      })
      .sort((a, b) => Number(b.type === 'index') - Number(a.type === 'index') || b.modified - a.modified);
  }

  notes(id?: string): Note[] {
    return id === undefined ? this.#projects.filter((one) => !one.memoryLink).flatMap((one) => this.#notes.get(one.id) ?? []) : (this.#notes.get(id) ?? []);
  }

  conversations(id?: string): Conversation[] {
    const list: Conversation[] = [];
    for (const project of this.#projects) {
      if (id !== undefined && project.id !== id) continue;
      const folder = this.projectFolder(project.id);
      for (const stored of this.#sessions.values()) if (path.dirname(stored.file) === folder) list.push(this.#describe(project, stored));
    }
    return list.sort((a, b) => b.modified - a.modified);
  }

  conversation(projectId: string, sessionId: string): Conversation {
    return this.#describe(this.project(projectId), this.#stored(projectId, sessionId));
  }

  #stored(projectId: string, sessionId: string): StoredTranscript {
    const stored = SESSION_ID.test(sessionId) && this.#sessions.get(path.join(this.projectFolder(projectId), `${sessionId}.jsonl`));
    if (!stored) throw new Error('That conversation is no longer there.');
    return stored;
  }

  #describe(project: Project, stored: StoredTranscript): Conversation {
    const sessionId = path.basename(stored.file, '.jsonl');
    const { index } = stored;
    return {
      kind: 'conversation', projectId: project.id, sessionId, path: stored.file,
      title: titleOfStored(stored),
      started: index.started, modified: stored.modified, bytes: stored.bytes, cwd: index.folders[0] ?? null,
      running: project.running.some((one) => one.sessionId === sessionId),
      prompts: index.size ? index.asks.length : null, opening: index.firstPrompt.replace(/\s+/g, ' ').trim().slice(0, 160),
      scratchpad: this.scratchpads(project.id, sessionId)[0] ?? null,
    };
  }

  /** Reads what is new in a transcript. Several callers at once share one pass. */
  async index(projectId: string, sessionId: string): Promise<TranscriptIndex> {
    const stored = this.#stored(projectId, sessionId);
    stored.read ??= this.#readOn(stored).finally(() => {
      stored.read = null;
    });
    return stored.read;
  }

  async #readOn(stored: StoredTranscript): Promise<TranscriptIndex> {
    // Claude may have written more since the last scan, or deleted it.
    const now = fs.statSync(stored.file, { throwIfNoEntry: false });
    if (!now) {
      this.#sessions.delete(stored.file);
      throw new Error('That conversation is no longer there.');
    }
    [stored.bytes, stored.modified] = [now.size, now.mtimeMs];
    const tried = stateOf(stored);
    if (tried === stored.tried && stored.index.size >= now.size) return stored.index;
    try {
      // Records can be taken out again. Then nothing is where it was.
      if (now.size < stored.index.size || (await markOf(stored)) !== stored.index.mark) {
        const anew = { ...stored, index: emptyIndex() };
        await peek(anew);
        stored.index = anew.index;
      }
      return await readOn(stored.file, stored.index);
    } finally {
      stored.tried = tried;
    }
  }

  /** Conversations with something new to read. What could not be read to its end waits until it changes, or it would be read for ever. */
  unread(): Conversation[] {
    return this.conversations().filter((one) => {
      const stored = this.#stored(one.projectId, one.sessionId);
      return stored.index.size < stored.bytes && stored.tried !== stateOf(stored);
    });
  }

  indexNow(projectId: string, sessionId: string): TranscriptIndex {
    return this.#stored(projectId, sessionId).index;
  }

  async transcript(projectId: string, sessionId: string, from?: number, to?: number): Promise<Transcript> {
    const index = await this.index(projectId, sessionId);
    const total = index.offsets.length;
    const end = Math.min(total, Math.max(0, to ?? total));
    const start = Math.max(0, Math.min(end, from ?? end - 80));
    const conversation = this.conversation(projectId, sessionId);
    return { conversation, messages: await readMessages(conversation.path, index, start, end), from: start, to: end, total };
  }

  async asks(projectId: string, sessionId: string): Promise<Ask[]> {
    return asksIn(await this.index(projectId, sessionId));
  }

  /** Where a session's files of one kind are, in every layout Claude Code has used. Only folders that exist. */
  places(projectId: string, sessionId: string, area: Area): string[] {
    const own = this.projectFolder(projectId);
    if (!SESSION_ID.test(sessionId)) throw new Error('Unknown conversation.');
    const name = area === 'output' ? 'tasks' : 'scratchpad';
    const folders = area === 'results'
      ? [path.join(own, sessionId, 'tool-results')]
      : this.at.tempRoots.flatMap((root) => [path.join(root, projectId, sessionId, name), path.join(root, 's', shortScratchpadName(sessionId), name)]);
    return folders.filter((folder) => fs.existsSync(folder));
  }

  scratchpads(projectId: string, sessionId: string): string[] {
    return this.places(projectId, sessionId, 'scratchpad');
  }

  /** Sessions with something in the temp folder, whether or not a transcript is left. */
  async sessionIds(projectId: string): Promise<string[]> {
    const ids = new Set(this.conversations(projectId).map((one) => one.sessionId));
    for (const one of this.project(projectId).running) if (folderName(one.cwd) === projectId) ids.add(one.sessionId);
    for (const root of this.at.tempRoots) for (const entry of await listFolder(path.join(root, projectId))) if (SESSION_ID.test(entry.name)) ids.add(entry.name);
    return [...ids];
  }

  async files(projectId: string): Promise<ScratchFile[]> {
    const before = this.#scratch.get(projectId);
    const started = Date.now();
    if (before && started < before.until) return before.files;
    const files: ScratchFile[] = [];
    for (const sessionId of await this.sessionIds(projectId)) {
      for (const folder of this.scratchpads(projectId, sessionId)) {
        const found = await walk(folder, { bundle: true });
        for (const one of found.files) {
          if (one.link !== null) continue;
          files.push({ kind: 'file', projectId, sessionId, area: 'scratchpad', file: one.file, path: one.path, bytes: one.bytes, modified: one.modified, look: lookOf(one.file), title: null, bundle: null, link: null });
        }
        for (const one of found.bundles) {
          files.push({ kind: 'file', projectId, sessionId, area: 'scratchpad', file: one.file, path: one.path, bytes: one.bytes, modified: one.modified, look: 'binary', title: null, bundle: { files: one.files }, link: null });
        }
      }
    }
    files.sort((a, b) => b.modified - a.modified);
    // What takes long to count is counted less often, so that Sienna stays near one percent of one processor.
    const now = Date.now();
    this.#scratch.set(projectId, { until: now + Math.max(MEASURE_AGAIN_AFTER, (now - started) * 100), files });
    const project = this.#projects.find((one) => one.id === projectId);
    if (project) {
      project.files = files.length;
      project.scratchpadBytes = files.reduce((sum, file) => sum + file.bytes, 0);
    }
    return files;
  }

  /** What a project's sessions left beside their scratchpads: output of background commands, and long answers saved as files. */
  async beside(projectId: string): Promise<ScratchFile[]> {
    const before = this.#beside.get(projectId);
    if (before && Date.now() < before.until) {
      // Its conversation may have been read since.
      for (const one of before.files) one.title ??= this.titleOf(projectId, one.sessionId, one.area, one.file);
      return before.files;
    }
    const files: ScratchFile[] = [];
    for (const sessionId of await this.sessionIds(projectId)) {
      for (const area of ['output', 'results'] as const) {
        for (const folder of this.places(projectId, sessionId, area)) {
          for (const one of (await walk(folder)).files) {
            // The output of an agent is a link to its transcript.
            const leads = one.link === null || allowed(one.path, [this.at.projectsDir, ...this.at.tempRoots]) !== null;
            const stat = one.link !== null && leads ? fs.statSync(one.path, { throwIfNoEntry: false }) : null;
            if (one.link !== null && !stat?.isFile()) continue;
            files.push({
              kind: 'file', projectId, sessionId, area, file: one.file, path: one.path, bytes: stat ? stat.size : one.bytes, modified: stat ? stat.mtimeMs : one.modified,
              look: lookOf(one.file), title: this.titleOf(projectId, sessionId, area, one.file), bundle: null, link: null,
            });
          }
        }
      }
    }
    this.#beside.set(projectId, { until: Date.now() + LOOK_BESIDE_AFTER, files });
    return files;
  }

  /** What a file with a meaningless name was for, as far as the conversation has been read. */
  titleOf(projectId: string, sessionId: string, area: Area, file: string): string | null {
    if (area === 'scratchpad') return null;
    const name = path.basename(file).replace(/\.\w+$/, '');
    return this.#sessions.get(path.join(this.projectFolder(projectId), `${sessionId}.jsonl`))?.index.names.get(name) ?? null;
  }

  sessionTitle(projectId: string, sessionId: string): string {
    return this.titleNow(projectId, sessionId) ?? 'A conversation that is gone';
  }
  titleNow(projectId: string, sessionId: string): string | null {
    const stored = this.#sessions.get(path.join(this.projectFolder(projectId), `${sessionId}.jsonl`));
    return stored ? titleOfStored(stored) : null;
  }

  /** Scratchpad files counted so far, without waiting. */
  filesNow(projectId: string): ScratchFile[] {
    return this.#scratch.get(projectId)?.files ?? [];
  }

  #measuredFor(id: string): ScratchFile[] | null {
    return this.#scratch.get(id)?.files ?? null;
  }

  /** Call after a change, so that the next look reads the disk again. */
  forget(): void {
    this.#scratch.clear();
    this.#beside.clear();
    this.#dropGone();
  }

  #dropGone(): void {
    for (const file of this.#sessions.keys()) if (!fs.existsSync(file)) this.#sessions.delete(file);
  }

  async suggest(projectId: string): Promise<FolderSuggestion[]> {
    const project = this.project(projectId);
    if (!project.folder) return [];
    const touched = new Set<string>();
    for (const one of this.conversations(projectId)) for (const file of (await this.index(projectId, one.sessionId).catch(() => null))?.touched ?? []) touched.add(file);
    const taken = new Set(this.#projects.filter((one) => one.conversations).map((one) => one.folder));
    return suggestFolders(project.folder, touched, this.at.homeDir, (folder) => taken.has(folder));
  }

  /** Sessions open in one project at this moment, not at the last scan. */
  async runningIn(id: string): Promise<RunningSession[]> {
    return (await this.running()).filter((one) => ownerOf(one, this.#projects)?.id === id);
  }

  /** Sessions Claude Code has open right now. */
  async running(): Promise<RunningSession[]> {
    const folder = path.join(this.at.configDir, 'sessions');
    const list: RunningSession[] = [];
    for (const entry of await listFolder(folder)) {
      if (!entry.name.endsWith('.json')) continue;
      try {
        const one = JSON.parse(await fsp.readFile(path.join(folder, entry.name), 'utf8')) as Partial<RunningSession> & { procStart?: string };
        if (typeof one.pid !== 'number' || !one.sessionId || !one.cwd || !(await isAlive(one.pid, one.procStart))) continue;
        list.push({ sessionId: one.sessionId, pid: one.pid, cwd: one.cwd, name: one.name ?? '' });
      } catch {
        // Written or removed while we read it.
      }
    }
    return list;
  }
}

const stateOf = ({ bytes, modified }: StoredTranscript): string => `${bytes}:${modified}`;

/** The bytes just before the place up to which a transcript was read. */
async function markOf({ file, index: { size } }: StoredTranscript): Promise<string> {
  if (!size) return '';
  const handle = await fsp.open(file);
  try {
    const buffer = Buffer.alloc(Math.min(MARK, size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('latin1', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

const titleOfStored = ({ index }: StoredTranscript): string => index.customTitle || index.aiTitle || firstLine(index.firstPrompt) || 'Untitled conversation';

/** A session in `~/code/app/api` belongs to the nearest project, not to every folder above it. */
function ownerOf(session: RunningSession, projects: Project[]): Project | undefined {
  const own = folderName(session.cwd);
  return projects.find((one) => one.id === own) ?? projects
    .filter((one) => one.folder && isInside(session.cwd, one.folder))
    .sort((a, b) => (b.folder?.length ?? 0) - (a.folder?.length ?? 0))[0];
}

async function isAlive(pid: number, started: string | undefined): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  if (process.platform !== 'linux' || !started) return true;
  // The number may have been given to another program since: compare start times.
  const stat = await fsp.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  const now = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  return now === undefined || now === started;
}

async function readLink(at: string): Promise<{ target: string; broken: boolean } | null> {
  const last = (await linkChain(at)).at(-1);
  return last === undefined ? null : { target: last, broken: !(await exists(last)) };
}

const EDGE = 512 << 10;

/** A quick look at both ends of a transcript, enough for its title and folder. */
async function peek(stored: StoredTranscript): Promise<void> {
  const { index } = stored;
  const side = await fsp.readFile(path.join(stored.file.slice(0, -6), 'custom-title.json'), 'utf8').catch(() => '');
  if (side) index.customTitle = /"customTitle"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(side)?.[1]?.replace(/^.*$/s, (text) => JSON.parse(text) as string) ?? '';
  const handle = await fsp.open(stored.file).catch(() => null);
  if (!handle) return;
  try {
    const read = async (at: number): Promise<string[]> => {
      const buffer = Buffer.alloc(Math.min(EDGE, stored.bytes));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, at);
      return buffer.toString('utf8', 0, bytesRead).split('\n');
    };
    const lines = [...(await read(0)), ...(stored.bytes > EDGE ? await read(Math.max(EDGE, stored.bytes - EDGE)) : [])];
    const found = emptyIndex();
    for (const line of lines) {
      const cwd = !found.folders.length && /"cwd":("(?:[^"\\]|\\.)*")/.exec(line)?.[1];
      if (cwd) found.folders.push(JSON.parse(cwd) as string);
      if (!found.started) found.started = Date.parse(/"timestamp":"([^"]+)"/.exec(line)?.[1] ?? '') || 0;
      if (!/^\{"type":"(ai|custom)-title"/.test(line)) continue;
      try {
        const record = JSON.parse(line) as { aiTitle?: string; customTitle?: string };
        found.aiTitle = record.aiTitle ?? found.aiTitle;
        found.customTitle = record.customTitle ?? found.customTitle;
      } catch {
        // The line was cut by the edge of what we read.
      }
    }
    index.aiTitle ||= found.aiTitle;
    index.customTitle ||= found.customTitle;
    index.started ||= found.started;
    if (!index.folders.length) index.folders.push(...found.folders);
  } finally {
    await handle.close();
  }
}

export function splitFrontmatter(text: string): { fields: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? '').split('\n')) {
    const field = /^\s*([\w-]+):\s*(.+?)\s*$/.exec(line);
    if (field?.[1] && field[2]) fields[field[1]] = field[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return { fields, body: text.slice(match[0].length) };
}

function titleFrom(file: string): string {
  const words = path.basename(file).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function firstLine(text: string): string {
  const line = splitFrontmatter(text).body.split('\n').find((one) => one.trim()) ?? '';
  return line.replace(/^#+\s*/, '').trim().slice(0, 160);
}

function decodeURI_(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
