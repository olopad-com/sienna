/** What Claude Code has stored on this computer, read without changing any of it. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderOf, readConfig } from './config-file.ts';
import { clearing, DAY, keeping, type Clearing, type Keeping } from './expiry.ts';
import { exists, isFolder, isUnfinished, linkChain, listFolder, lookOf, walk } from './files.ts';
import { tally, Tree, type Tally } from './tree.ts';
import { pickFolder, suggestFolders } from './find-folder.ts';
import { allowed, anyCase, findLocations, folderName, isInside, memoryRoot, oneDrive, SESSION_ID, shortScratchpadName, type Locations } from './paths.ts';
import { asksIn, emptyIndex, MARK, readMessages, readOn, type TranscriptIndex } from './transcript.ts';
import { added, measure, type Measured } from '../shared/sorts.ts';
import type { Area, Ask, Conversation, Expiry, FolderSuggestion, Library, Note, Project, RunningSession, ScratchFile, Transcript } from './types.ts';

interface StoredTranscript {
  projectId: string;
  sessionId: string;
  file: string;
  bytes: number;
  modified: number;
  scratchpad: string | null;
  index: TranscriptIndex;
  /** Size and date at the last attempt to read it, also when that failed or its last line was unfinished. */
  tried: string;
  /** Another number each time it is written anew, and never one that was given before. */
  anew: number;
  /** Set while the first pass is still to come. */
  read: Promise<TranscriptIndex> | null;
}

/** A file as it was found. When it goes also depends on its conversation, so that is worked out when someone asks. */
export type Found = Omit<ScratchFile, 'goes'> & { used: number };

interface Looked {
  /** When it was looked at, and how long that takes when little has changed. */
  at: number;
  cost: number;
  files: Found[];
  /** Of each scratchpad. As long as they are the same lists, so is the one above. */
  lists?: Found[][];
}
/** A count that goes on. */
interface Counting {
  every: boolean;
  files: Promise<Found[]>;
}

/** What a person has in front of them is looked at so soon again, and after so many times as long as that takes. */
const AGAIN_AFTER = { least: 1500, times: 20 };
/** The same of a project where nothing goes on, among many. */
const QUIET = { least: 5000, times: 100 };
/** One where something was written so shortly ago is not quiet. */
const LIVELY = 600_000;
/** So long, with each look, for files that no folder tells about. */
const GO_ON_FOR = { lively: 50, quiet: 10 };
const SUGGEST_AGAIN_AFTER = 20_000;
const ASK_SYSTEM_AGAIN_AFTER = 600_000;
const HOUR = 3_600_000;

export class ClaudeLibrary {
  readonly at: Locations;
  #projects: Project[] = [];
  #notes = new Map<string, Note[]>();
  /** By project and session, as `keyOf` puts them together. */
  #sessions = new Map<string, StoredTranscript>();
  #scratch = new Map<string, Looked>();
  /** Every scratchpad that was gone through, by its project and folder. */
  #trees = new Map<string, Tree<Found>>();
  /** Those of a project where not every file was asked about again in this round. */
  #rounds = new Map<string, Tree<Found>[]>();
  /** What someone has in front of them. */
  #sight: string[] = [];
  #counting = new Map<string, Counting>();
  /** By project and session, from the names of the files alone, until they are counted. */
  #names = new Map<string, Promise<Map<string, Tally>>>();
  #beside = new Map<string, Looked>();
  #sums = new WeakMap<Found[], Measured>();
  #firsts = new WeakMap<Found[], Found[]>();
  #suggested = new Map<string, { until: number; list: FolderSuggestion[] }>();
  #scanning: Promise<unknown> = Promise.resolve();
  /** Goes up with every change of Sienna's own: what was being counted meanwhile is not kept. */
  #changes = 0;
  #written = new Map<string, string>();
  #times = 0;
  #keeping: Keeping = { days: null, desktop: null, by: null, paused: null };
  /** By temp folder. */
  #clearing = new Map<string, Clearing>();
  #askSystemAt = 0;
  readonly #clearingOf: (root: string) => Promise<Clearing>;

  constructor(locations: Locations = findLocations(), clearingOf = clearing) {
    this.at = locations;
    this.#clearingOf = clearingOf;
  }

  get projects(): readonly Project[] {
    return this.#projects;
  }

  project(id: string): Project {
    const project = this.#projects.find((one) => one.id === id);
    if (!project) throw new Error('That project is no longer there.');
    return project;
  }

  /** The name a folder's project has on the disk. That may be `c--code-app` for `C:\code\app`, when VS Code came first. */
  idOf(folder: string): string {
    const id = folderName(folder);
    return (this.#projects.find((one) => one.id === id) ?? this.#projects.find((one) => anyCase(one.id) === anyCase(id)))?.id ?? id;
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

  /** One after the other, or the older of two could have the last word. */
  scan(): Promise<Library> {
    const mine = this.#scanning.then(() => this.#scan());
    this.#scanning = mine.catch(() => undefined);
    return mine;
  }

  async #scan(): Promise<Library> {
    const [config, running, settings, entries] = await Promise.all([
      readConfig(this.at.configFile).catch(() => ({ projects: {} })),
      this.running(),
      fsp.readFile(path.join(this.at.configDir, 'settings.json'), 'utf8').then((text) => ({ ...(JSON.parse(text) as Record<string, unknown> | null) })).catch((): Record<string, unknown> => ({})),
      listFolder(this.at.projectsDir),
    ]);
    const known = Object.keys(config.projects ?? {}).map(folderOf);
    // `<project>.<hash>` folders only hold files saved from connectors; they are not projects.
    const ids = entries.filter((entry) => entry.isDirectory() && !/\.[0-9a-f]{16}$/.test(entry.name) && !isUnfinished(entry.name)).map((entry) => entry.name);
    const projects = (await Promise.all(ids.map((id) => this.#readProject(id, known)))).filter((project) => project !== null);
    this.#dropGone(); // Claude Code deletes old conversations by itself.

    const links = await this.memoryLinks();
    const byId = new Map(projects.map((project) => [project.id, project]));
    for (const project of projects) {
      for (const place of links.find((one) => one.id === project.id)?.chain ?? []) byId.get(this.#ownerOfMemory(place) ?? '')?.sharedWith.push(project.id);
      if (project.folder && project.folderState === 'present' && !project.notes) {
        const root = anyCase(folderName(memoryRoot(project.folder)));
        const repository = projects.find((one) => anyCase(one.id) === root);
        if (repository !== project && repository?.notes) project.memoryFrom = repository.id;
      }
    }
    for (const session of running) ownerOf(session, projects)?.running.push(session);
    for (const project of projects) this.#fill(project);
    this.#projects = projects.sort((a, b) => b.lastUsed - a.lastUsed || a.name.localeCompare(b.name));

    const tempRoot = this.at.tempRoots[0] ?? '';
    const { autoMemoryDirectory: custom } = settings;
    return {
      configDir: this.at.configDir,
      homeDir: this.at.homeDir,
      tempRoot,
      customMemoryFolder: typeof custom === 'string' ? custom : null,
      expiry: await this.#readRules(known),
      projects: this.#projects,
    };
  }

  /** `known`: folders Claude Code was started in, also those it keeps nothing for any more. */
  async #readRules(known: string[]): Promise<Expiry> {
    const folders = [...known, ...this.#projects.flatMap((one) => (one.folder && one.folderState === 'present' ? [one.folder] : []))];
    this.#keeping = await keeping(this.at.configDir, folders, this.at.managedDir);
    // The rules of a system hardly ever change.
    if (Date.now() >= this.#askSystemAt || this.at.tempRoots.some((root) => !this.#clearing.has(root))) {
      this.#clearing = new Map(await Promise.all(this.at.tempRoots.map(async (root) => [root, await this.#clearingOf(root)] as const)));
      this.#askSystemAt = Date.now() + ASK_SYSTEM_AGAIN_AFTER;
    }
    const { days, desktop, by, paused } = this.#keeping;
    const differs = desktop !== days && [...this.#sessions.values()].some(ofDesktop);
    const temp = [...this.#clearing].map(([root, { after, known, restart }]) => ({ root, unused: after === null ? null : after / DAY, known, restart }));
    return { days, ...(differs ? { desktop } : {}), by, paused, temp };
  }

  /** When a conversation can go. Whoever goes on with it moves that. */
  #goesWith(stored: StoredTranscript): number | null {
    const days = ofDesktop(stored) ? this.#keeping.desktop : this.#keeping.days;
    const goes = days === null ? never : stored.modified + days * DAY;
    return goes > LAST_DATE ? null : goes;
  }

  /** Adds when each file can go: with its conversation, or when the system clears away what was left alone. To the hour, as the latter moves with every look at a file. */
  dated(files: Found[]): ScratchFile[] {
    return files.map(this.dater());
  }
  dater(): (file: Found) => ScratchFile {
    const goes = this.goesOf();
    return (file) => (({ used: _, ...one }) => ({ ...one, goes: goes(file) }))(file);
  }

  /** The same for one after the other. There can be hundreds of thousands, so what a conversation's files have in common is only looked up when the next one begins. */
  goesOf(): (file: Found) => number | null {
    interface Its {
      /** When its conversation goes. */
      talk: number;
      /** When the last one of its number goes: what lies in the folder for all projects belongs to every one of them. */
      last: number;
      orphan: boolean;
      since: number;
    }
    const byId = Map.groupBy(this.#sessions.values(), (one) => one.sessionId);
    const known = new Map<string, Its>();
    const roots = [...this.#clearing].flatMap(([root, { after }]) => (after === null ? [] : [{ inside: root + path.sep, after }]));
    const { days } = this.#keeping;
    const shared = this.at.tempRoots.map((root) => path.join(root, 's') + path.sep);
    const learn = (projectId: string, sessionId: string): Its => {
      const own = this.#sessions.get(keyOf(projectId, sessionId));
      // Filed under another project, a scratchpad goes with the last conversation of its number. With none at all, Claude Code leaves it alone.
      const last = Math.max(...(byId.get(sessionId) ?? []).map((one) => this.#goesWith(one) ?? never));
      const orphan = !byId.has(sessionId);
      // What such a one left beside itself goes by the date of the folder that is in.
      const since = orphan ? (statNow(path.join(this.projectFolder(projectId), sessionId))?.mtimeMs ?? never) : never;
      return { talk: orphan ? never : own ? (this.#goesWith(own) ?? never) : last, last, orphan, since };
    };
    let [project, session]: [string | null, string | null] = [null, null];
    let its: Its = { talk: never, last: never, orphan: true, since: never };
    return ({ projectId, sessionId, area, path: file, modified, used }) => {
      if (projectId !== project || sessionId !== session) {
        const key = keyOf(projectId, sessionId);
        its = known.get(key) ?? learn(projectId, sessionId);
        known.set(key, its);
        [project, session] = [projectId, sessionId];
      }
      let goes = its.talk < its.last && shared.some((one) => file.startsWith(one)) ? its.last : its.talk;
      if (area !== 'results') {
        for (const { inside, after } of roots) if (used + after < goes && file.startsWith(inside)) goes = used + after;
      } else if (days !== null && (goes !== never || its.orphan)) goes = Math.min(goes, Math.min(modified, its.since) + days * DAY); // Long answers also go one by one.
      return goes > LAST_DATE ? null : Math.floor(goes / HOUR) * HOUR;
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
        const stat = statNow(file);
        if (!stat) return;
        const before = this.#sessions.get(keyOf(id, sessionId));
        const stored: StoredTranscript = before && before.index.size <= stat.size ? before : { projectId: id, sessionId, file, bytes: 0, modified: 0, scratchpad: null, index: emptyIndex(), tried: '', anew: ++this.#times, read: null };
        stored.bytes = stat.size;
        stored.modified = stat.mtimeMs;
        stored.scratchpad = this.scratchpads(id, sessionId)[0] ?? null;
        if (!stored.index.size) await peek(stored);
        this.#sessions.set(keyOf(id, sessionId), stored);
        transcripts.push(stored);
      }),
    );
    const [notes, link] = await Promise.all([this.#readNotes(id), readLink(path.join(folder, 'memory'))]);
    this.#notes.set(id, notes);
    if (!transcripts.length && !notes.length && !link) return null;

    const written = [this.#written.get(id), ...transcripts.flatMap((one) => one.index.folders.map(oneDrive)), ...known].filter((one) => one !== undefined);
    const working = await pickFolder(id, written);
    return {
      id,
      name: working ? path.basename(working) || working : this.#shortName(id),
      folder: working,
      folderState: working ? ((await isFolder(working)) ? 'present' : 'missing') : 'unknown',
      notes: notes.length,
      conversations: transcripts.length,
      files: null,
      noteBytes: notes.reduce((sum, note) => sum + note.bytes, 0),
      conversationBytes: transcripts.reduce((sum, one) => sum + one.bytes, 0),
      scratchpadBytes: null,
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
    const texts = files.filter((one) => one.link === null && /\.(md|txt)$/i.test(one.file)).map((one) => ({ ...one, text: readNow(one.path) }));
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
    const projects = new Map(this.#projects.map((one) => [one.id, one]));
    const list: Conversation[] = [];
    for (const stored of this.#sessions.values()) {
      const project = id === undefined || stored.projectId === id ? projects.get(stored.projectId) : undefined;
      if (project) list.push(this.#describe(project, stored));
    }
    return list.sort((a, b) => b.modified - a.modified);
  }

  conversation(projectId: string, sessionId: string): Conversation {
    return this.#describe(this.project(projectId), this.#stored(projectId, sessionId));
  }

  #stored(projectId: string, sessionId: string): StoredTranscript {
    const stored = this.#sessions.get(keyOf(projectId, sessionId));
    if (!stored) throw new Error('That conversation is no longer there.');
    return stored;
  }

  #describe(project: Project, stored: StoredTranscript): Conversation {
    const { sessionId, index } = stored;
    return {
      kind: 'conversation', projectId: project.id, sessionId, path: stored.file,
      title: titleOfStored(stored),
      started: index.started, modified: stored.modified, bytes: stored.bytes, cwd: index.folders[0] === undefined ? null : oneDrive(index.folders[0]),
      running: project.running.some((one) => one.sessionId === sessionId),
      prompts: index.size ? index.asks.length : null, opening: index.firstPrompt.replace(/\s+/g, ' ').trim().slice(0, 160),
      scratchpad: stored.scratchpad,
      goes: this.#goesWith(stored),
    };
  }

  /** Reads what is new in a transcript. Several callers at once share one pass. */
  async index(projectId: string, sessionId: string): Promise<TranscriptIndex> {
    return this.#indexOf(this.#stored(projectId, sessionId));
  }

  async #indexOf(stored: StoredTranscript): Promise<TranscriptIndex> {
    stored.read ??= this.#readOn(stored).finally(() => {
      stored.read = null;
    });
    return stored.read;
  }

  async #readOn(stored: StoredTranscript): Promise<TranscriptIndex> {
    // Claude may have written more since the last scan, or deleted it.
    const now = fs.statSync(stored.file, { throwIfNoEntry: false });
    if (!now) {
      this.#sessions.delete(keyOf(stored.projectId, stored.sessionId));
      throw new Error('That conversation is no longer there.');
    }
    [stored.bytes, stored.modified] = [now.size, now.mtimeMs];
    let tried = stateOf(stored);
    if (tried === stored.tried && stored.index.size >= now.size) return stored.index;
    try {
      const { size, mark } = stored.index;
      // As long as it was, with another date: a word further up may be another one.
      const edited = now.size === size && stored.tried.startsWith(`${size}:`);
      // Records can be taken out again. Then nothing is where it was.
      if (now.size < size || edited || (await markOf(stored.file, size)) !== mark) {
        stored.anew = ++this.#times;
        await this.#readAnew(stored);
      } else await readOn(stored.file, stored.index);
      // Written to while it was read: perhaps anew, and this is the start of one text and the end of another. A second reading has to say the same.
      for (let next = statNow(stored.file); next; next = statNow(stored.file)) {
        [stored.bytes, stored.modified] = [next.size, next.mtimeMs];
        if (stateOf(stored) === tried) break;
        tried = stateOf(stored);
        if (await this.#readAnew(stored)) break;
      }
      return stored.index;
    } finally {
      stored.tried = tried;
    }
  }

  /** Reads all of it once more. True when it goes on from what was known, and that still holds. */
  async #readAnew(stored: StoredTranscript): Promise<boolean> {
    const { index: old } = stored;
    const index = emptyIndex();
    let holds = false;
    try {
      await peek({ ...stored, index });
      await readOn(stored.file, index);
      holds = index.text.startsWith(old.text) && old.offsets.every((at, i) => at === index.offsets[i]);
    } finally {
      stored.index = index;
      if (!holds) stored.anew = ++this.#times;
    }
    return holds;
  }

  /** Conversations with something new to read. What could not be read to its end waits until it changes, or it would be read for ever. */
  unread(): Conversation[] {
    return this.conversations().filter((one) => {
      const stored = this.#stored(one.projectId, one.sessionId);
      return stored.tried !== stateOf(stored);
    });
  }

  indexNow(projectId: string, sessionId: string): TranscriptIndex {
    return this.#stored(projectId, sessionId).index;
  }

  async transcript(projectId: string, sessionId: string, from?: number, to?: number): Promise<Transcript> {
    const stored = this.#stored(projectId, sessionId);
    const index = await this.#indexOf(stored);
    // Now: while the messages are read, more may come or everything be written anew. Whoever asks again is then told.
    const { anew } = stored;
    const total = index.offsets.length;
    const end = Math.min(total, Math.max(0, to ?? total));
    const start = Math.max(0, Math.min(end, from ?? end - 80));
    const conversation = this.conversation(projectId, sessionId);
    const messages = await readMessages(conversation.path, index, start, end, () => (stored.anew = ++this.#times));
    return { conversation, messages, from: start, to: end, total, anew };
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
    const ids = new Set<string>();
    for (const one of this.#sessions.values()) if (one.projectId === projectId) ids.add(one.sessionId);
    for (const one of this.project(projectId).running) if (this.idOf(one.cwd) === projectId) ids.add(one.sessionId);
    for (const root of this.at.tempRoots) for (const entry of await listFolder(path.join(root, projectId))) if (SESSION_ID.test(entry.name)) ids.add(entry.name);
    return [...ids];
  }

  /**
   * The scratchpads of a project, the newest file first, as they are on the disk
   * now or were a moment ago. `among`: as one of many. `every`: asks about each file.
   */
  files(projectId: string, { among = false, every = false } = {}): Promise<Found[]> {
    const before = this.#scratch.get(projectId);
    if (before && !every && Date.now() < before.at + this.#pause(projectId, before, among)) return Promise.resolve(before.files);
    const running = this.#counting.get(projectId);
    if (running && (running.every || !every)) return running.files;
    const files = Promise.resolve(running?.files.catch(() => undefined)).then(() => this.#count(projectId, every));
    const mine: Counting = { every, files };
    this.#counting.set(projectId, mine);
    const over = (): void => void (this.#counting.get(projectId) === mine && this.#counting.delete(projectId));
    files.then(over, over);
    return files;
  }

  #pause(projectId: string, { cost, files }: Looked, among: boolean): number {
    const { least, times } = among && !this.#isLively(projectId, files) ? QUIET : AGAIN_AFTER;
    return Math.max(least, cost * times);
  }
  #isLively(projectId: string, files: Found[]): boolean {
    return (files[0]?.modified ?? 0) > Date.now() - LIVELY || Boolean(this.#projects.find((one) => one.id === projectId)?.running.length);
  }

  async #count(projectId: string, every: boolean): Promise<Found[]> {
    const changes = this.#changes;
    const trees = new Map<string, Tree<Found>>();
    for (const sessionId of await this.sessionIds(projectId)) for (const folder of this.scratchpads(projectId, sessionId)) trees.set(keyOf(projectId, folder), this.#tree(projectId, sessionId, folder));
    for (const tree of trees.values()) await tree.look(every);
    const known = this.#scratch.get(projectId);
    if (known && !every && changes === this.#changes) {
      for (const tree of trees.values()) tree.again(this.#sight);
      await this.#goOn(projectId, [...trees.values()], Date.now() + (this.#isLively(projectId, known.files) ? GO_ON_FOR.lively : GO_ON_FOR.quiet));
    }
    const lists = [...trees.values()].map((one) => one.files);
    const same = known && known.lists?.length === lists.length && lists.every((one, i) => one === known.lists?.[i]);
    const files = same ? known.files : lists.flat().sort((a, b) => b.modified - a.modified);
    if (changes !== this.#changes) return files;
    for (const key of this.#trees.keys()) if (key.startsWith(`${projectId}/`) && !trees.has(key)) this.#trees.delete(key);
    this.#scratch.set(projectId, { at: Date.now(), cost: [...trees.values()].reduce((sum, one) => sum + one.cost, 0), files, lists });
    this.#names.delete(projectId);
    const project = this.#projects.find((one) => one.id === projectId);
    if (project) this.#fill(project);
    return files;
  }

  /** Asks about some files more than the folders tell of, all of them in turn. */
  async #goOn(projectId: string, trees: Tree<Found>[], until: number): Promise<void> {
    let left = (this.#rounds.get(projectId) ?? []).filter((one) => trees.includes(one));
    if (!left.length) left = trees;
    while (left[0] && Date.now() < until && (await left[0].goOn(until))) left = left.slice(1);
    this.#rounds.set(projectId, left);
  }

  /** These are asked about with every look: one that was written again in its place shows at once where someone sees it. */
  watch(paths: string[]): void {
    this.#sight = paths;
  }

  #tree(projectId: string, sessionId: string, folder: string): Tree<Found> {
    const key = keyOf(projectId, folder);
    const known = this.#trees.get(key);
    if (known) return known;
    const about = { kind: 'file', projectId, sessionId, area: 'scratchpad', title: null, link: null } as const;
    const tree = new Tree<Found>(folder, {
      file: (file, at, stat) => ({ ...about, file, path: at, ...stat, look: lookOf(file), bundle: null }),
      bundle: ({ file, path: at, files, bytes, modified, used }) => ({ ...about, file, path: at, bytes, modified, used, look: 'binary', bundle: { files } }),
    });
    this.#trees.set(key, tree);
    return tree;
  }

  /** The scratchpad of one session, newest first: what Claude just wrote and speaks of is to be found at once. */
  async filesOf(projectId: string, sessionId: string): Promise<Found[]> {
    const lists: Found[][] = [];
    for (const folder of this.scratchpads(projectId, sessionId)) lists.push(await this.#tree(projectId, sessionId, folder).look());
    return lists.flat().sort((a, b) => b.modified - a.modified);
  }

  /** How many files each session has in its scratchpad, from their names alone. */
  names(projectId: string): Promise<Map<string, Tally>> {
    const known = this.#names.get(projectId);
    if (known) return known;
    const mine = (async () => {
      const found = new Map<string, Tally>();
      for (const sessionId of await this.sessionIds(projectId)) {
        for (const folder of this.scratchpads(projectId, sessionId)) {
          const [one, before] = [await tally(folder), found.get(sessionId)];
          found.set(sessionId, before ? added({ ...ofNames, ...before }, { ...ofNames, ...one }) : one);
        }
      }
      return found;
    })();
    this.#names.set(projectId, mine);
    mine.catch(() => this.#names.delete(projectId));
    return mine;
  }

  /** How much a project has, also what its sessions left beside their scratchpads. Until each file was asked about, their names say how many there are. */
  async measured(projectId: string, among = false): Promise<Measured> {
    const files = this.#scratch.get(projectId)?.files;
    const sums = files ? [this.sumOf(files)] : [...(await this.names(projectId)).values()].map((one) => ({ ...ofNames, ...one }));
    return sums.reduce(added, this.sumOf(await this.beside(projectId, among)));
  }
  /** Added up once for every list. */
  sumOf(files: Found[]): Measured {
    const sum = this.#sums.get(files) ?? measure(files);
    this.#sums.set(files, sum);
    return sum;
  }

  /** What a project's sessions left beside their scratchpads: output of background commands, and long answers saved as files. `among`: as one of many. */
  async beside(projectId: string, among = false): Promise<Found[]> {
    const before = this.#beside.get(projectId);
    if (before && Date.now() < before.at + this.#pause(projectId, before, among)) {
      // Its conversation may have been read since.
      for (const one of before.files) one.title ??= this.titleOf(projectId, one.sessionId, one.area, one.file);
      return before.files;
    }
    const [began, changes] = [Date.now(), this.#changes];
    const files: Found[] = [];
    for (const sessionId of await this.sessionIds(projectId)) for (const one of await this.besideOf(projectId, sessionId)) files.push(one);
    files.sort((a, b) => b.modified - a.modified);
    const now = Date.now();
    if (changes === this.#changes) this.#beside.set(projectId, { at: now, cost: now - began, files });
    return files;
  }

  /** The same of one session. */
  async besideOf(projectId: string, sessionId: string): Promise<Found[]> {
    const files: Found[] = [];
    for (const area of ['output', 'results'] as const) {
      for (const folder of this.places(projectId, sessionId, area)) {
        for (const one of (await walk(folder)).files) {
          // The output of an agent is a link to its transcript.
          const leads = one.link === null || allowed(one.path, [this.at.projectsDir, ...this.at.tempRoots]) !== null;
          const stat = one.link !== null && leads ? fs.statSync(one.path, { throwIfNoEntry: false }) : null;
          if (one.link !== null && !stat?.isFile()) continue;
          files.push({
            kind: 'file', projectId, sessionId, area, file: one.file, path: one.path, bytes: stat ? stat.size : one.bytes, modified: stat ? stat.mtimeMs : one.modified, used: one.used,
            look: lookOf(one.file), title: this.titleOf(projectId, sessionId, area, one.file), bundle: null, link: null,
          });
        }
      }
    }
    return files;
  }

  /** What a file with a meaningless name was for, as far as the conversation has been read. */
  titleOf(projectId: string, sessionId: string, area: Area, file: string): string | null {
    if (area === 'scratchpad') return null;
    const name = path.basename(file).replace(/\.\w+$/, '');
    return this.#sessions.get(keyOf(projectId, sessionId))?.index.names.get(name) ?? null;
  }

  sessionTitle(projectId: string, sessionId: string): string {
    return this.titleNow(projectId, sessionId) ?? 'A conversation that is gone';
  }
  titleNow(projectId: string, sessionId: string): string | null {
    const stored = this.#sessions.get(keyOf(projectId, sessionId));
    return stored ? titleOfStored(stored) : null;
  }

  /** Scratchpad files counted so far, without waiting. */
  filesNow(projectId: string): Found[] {
    return this.#scratch.get(projectId)?.files ?? [];
  }

  /** The few of them that say when the first one goes: of all in one folder, the one that was left alone for longest. Found once for every count. */
  firstToGo(projectId: string): Found[] {
    const files = this.filesNow(projectId);
    const known = this.#firsts.get(files);
    if (known) return known;
    const byFolder = new Map<string, Found>();
    for (const one of files) {
      const folder = `${one.sessionId} ${one.path.slice(0, -one.file.length)}`;
      const first = byFolder.get(folder);
      if (!first || one.used < first.used) byFolder.set(folder, one);
    }
    const found = [...byFolder.values()];
    this.#firsts.set(files, found);
    return found;
  }
  /** From when on the first of these can go. */
  firstOf(files: Found[], goesOf = this.goesOf()): number | null {
    let first: number | null = null;
    for (const one of files) {
      const goes = goesOf(one);
      if (goes !== null && (first === null || goes < first)) first = goes;
    }
    return first;
  }

  /** Says how much was counted. A look at the disk and a count can overlap, so whichever ends later does this. */
  #fill(project: Project): void {
    const files = this.#scratch.get(project.id)?.files;
    if (files) ({ files: project.files, bytes: project.scratchpadBytes } = this.sumOf(files));
  }

  /** Call after a change, so that the next look reads the disk again. */
  forget(): void {
    this.#changes++;
    for (const one of [this.#scratch, this.#trees, this.#rounds, this.#counting, this.#names, this.#beside]) one.clear();
    this.searchAgain();
    this.#dropGone();
  }

  #dropGone(): void {
    for (const [key, { file }] of this.#sessions) if (!statNow(file)?.isFile()) this.#sessions.delete(key);
  }

  /** Call when the person comes back, perhaps from moving a folder. What is being searched meanwhile is not kept either. */
  searchAgain(): void {
    this.#suggested = new Map();
  }

  async suggest(projectId: string): Promise<FolderSuggestion[]> {
    const project = this.project(projectId);
    if (!project.folder) return [];
    const suggested = this.#suggested;
    const before = suggested.get(projectId);
    const started = Date.now();
    if (before && started < before.until) return before.list;
    const touched = new Set<string>();
    for (const one of this.conversations(projectId)) for (const file of (await this.index(projectId, one.sessionId).catch(() => null))?.touched ?? []) touched.add(file);
    const taken = new Set(this.#projects.filter((one) => one.conversations).map((one) => one.folder));
    const list = await suggestFolders(project.folder, touched, this.at.homeDir, (folder) => taken.has(folder));
    // It goes through much of the home folder, and the page asks at every look at the disk.
    const now = Date.now();
    suggested.set(projectId, { until: now + Math.min(60_000, Math.max(SUGGEST_AGAIN_AFTER, (now - started) * 100)), list });
    return list;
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
        list.push({ sessionId: one.sessionId, pid: one.pid, cwd: oneDrive(one.cwd), name: one.name ?? '' });
      } catch {
        // Written or removed while we read it.
      }
    }
    return list;
  }
}

/** Asking directly is ten times faster than a promise for each of many small files. */
export const statNow = (file: string): fs.Stats | null => orNull(() => fs.statSync(file));
const readNow = (file: string): string => orNull(() => fs.readFileSync(file, 'utf8')) ?? '';
function orNull<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

const keyOf = (projectId: string, sessionId: string): string => `${projectId}/${sessionId}`;
const stateOf = ({ bytes, modified }: StoredTranscript): string => `${bytes}:${modified}`;

/** The bytes just before the place up to which a transcript was read. */
async function markOf(file: string, size: number): Promise<string> {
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
  const own = anyCase(folderName(session.cwd));
  return projects.find((one) => anyCase(one.id) === own) ?? projects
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

/** What only their names can't say. */
const ofNames = { bytes: null, newest: 0 };
const never = Infinity;
/** There are no dates after this one. Someone who writes 99999999 days means never. */
const LAST_DATE = 8.64e15;
const EDGE = 512 << 10;
/** Claude Code keeps what was started in the desktop app, or last gone on with there, unless it is told otherwise. */
const DESKTOP = new Set(['claude-desktop', 'claude-desktop-3p', 'local-agent']);
const ofDesktop = ({ index }: StoredTranscript): boolean => index.entrypoints.some((one) => DESKTOP.has(one));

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
      const entry = /"entrypoint":"([\w-]+)"/.exec(line)?.[1];
      if (entry) found.entrypoints = [found.entrypoints[0] || entry, entry];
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
    index.entrypoints = found.entrypoints;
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
