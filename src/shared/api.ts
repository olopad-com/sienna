/** What the interface may ask for. Everything else stays on the other side of the bridge. */
import type {
  Activity, Ask, BackupOptions, BackupSizes, Below, CarryPlan, CarryRequest, Conversation, Encoding, FileFilter, FileRef, Folder, Followed, FolderSuggestion, Library, Note, Outcome, Place, Progress, Project, Recovered, RestorePreview, RestoreRequest, ScratchFile, SearchResult, TextPart, Transcript, Undone,
} from '../core/types.ts';

import type { From, Known } from '../core/read-text.ts';
import type { FileSort, Measured, Weight } from './sorts.ts';

/** How many messages past the end of a part the answers to its last steps are looked for. */
export const LOOK_AHEAD = 400;

export interface Left { sorts: Record<FileSort, number>; /** The newest few. */ pictures: ScratchFile[]; images: number }

/** Work on Claude Code's files. Runs in a process of its own, so the window never waits for the disk. */
export interface ServiceApi {
  /** `back`: the person has just come back to the window. */
  scan(back?: boolean): Library;
  /** Changes that were cut off and have been put back, or not. Each is told once. */
  recovered(): Recovered[];
  /** Everything kept for one project, or for all of them. Counting scratchpad files can take seconds; without `count`, `filesTotal` is null until someone asked. */
  browse(projectId?: string, count?: boolean): { notes: Note[]; conversations: Conversation[]; files: ScratchFile[]; filesTotal: number | null; sorts: Record<FileSort, number>; projects: Project[]; /** The newest pictures, and how many there are. */ pictures: ScratchFile[]; images: number; /** What each conversation left behind, by its id. */ left: Record<string, Left>; /** The files of every project counted so far. */ measured: Record<string, Measured>; /** From when on the first of its files can be deleted by itself; only for one project. */ goes: number | null; /** The temp folders they are in. */ temp: string[]; /** Whether some go with a conversation, and whether some are saved answers that go one by one. */ goWith: { talk: boolean; alone: boolean } };
  /** The same for every project, counted again where that is due: a search and the lists of one project leave the others as they were. */
  measured(projectId?: string): Record<string, Measured>;
  search(text: string, projectId?: string): SearchResult;
  /** A note: what it says, and the whole file with the lines Claude keeps above it. */
  note(projectId: string, file: string): { note: Note; body: string; source: string };
  transcript(projectId: string, sessionId: string, from?: number, to?: number): Transcript;
  /** Everything the person wrote in a conversation, to jump to. */
  asks(projectId: string, sessionId: string): Ask[];
  /** What is in one place of the file browser now. Scratchpads are added up by `browse` with `count`. */
  folder(place: Place): Folder;
  /** The files below a place, newest first. The filter is for `all`. */
  below(place: Place, what: 'media' | 'all', filter?: FileFilter): Below;
  /** How large pictures are that `below` has told of, in the same order. Each has to be opened for it, which can take long. */
  sizes(paths: string[]): ({ width: number; height: number } | null)[];
  /** What fills a place, by sort, the heaviest first. */
  weights(place: Place): Weight[];
  file(ref: FileRef): ScratchFile;
  /** A part of a text file, or null when it is not text. */
  text(ref: FileRef, from: From, encoding?: Encoding): TextPart | null;
  /** What happened to it since: asked again and again while it is on screen. */
  follow(ref: FileRef, known: Known, only?: 'look'): Followed;
  /** The scratchpad of one conversation, and how many files the file browser has for it: also what its commands printed, and what is in packages. */
  sessionFiles(projectId: string, sessionId: string): { files: ScratchFile[]; all: number };
  suggest(projectId: string): FolderSuggestion[];
  planCarry(request: CarryRequest): CarryPlan;
  carry(request: CarryRequest): Outcome;
  remove(projectId: string, item: { note: string } | { session: string } | 'project'): Outcome;
  backupSizes(options: BackupOptions): BackupSizes;
  backup(options: BackupOptions, to: string): Outcome;
  previewRestore(file: string): RestorePreview;
  restore(request: RestoreRequest): Outcome;
  /** `newer` counts files written after the change that found no other place when it was undone. */
  activity(): (Activity & { bytes: number; newer: number })[];
  /** Answers with the files it left in place because they changed since. */
  undo(id: string): Undone;
  forget(id: string): void;
  exportConversation(projectId: string, sessionId: string, to: string): void;
}

export interface Preferences {
  checkForUpdates: boolean;
  /** Projects whose missing folder the person does not want to hear about. */
  quiet: string[];
}

export interface AppInfo {
  version: string;
  platform: 'linux' | 'darwin' | 'win32';
  dataFolder: string;
  preferences: Preferences;
}

/** The answer to a change whose window was closed before it was done. */
export interface Ended { method: string; answer: Answer }

/** Things only the desktop can do. */
export interface HostApi {
  info(): AppInfo;
  setPreferences(preferences: Partial<Preferences>): Preferences;
  /** Changes that were begun in a window that is closed now: whether one still goes on, and how the others ended. Each is told once. */
  earlier(): { running: boolean; ended: Ended[] };
  /** The answer to `closing`. */
  close(sure: boolean): void;
  /** The newer version, or null. Asks GitHub at most once a day. */
  update(): { version: string } | null;
  chooseFolder(title: string, start?: string): string | null;
  chooseBackup(): string | null;
  saveAs(name: string, kind: 'backup' | 'markdown' | 'any'): string | null;
  /** Saves a copy of a file that belongs to Claude Code, where the person says. */
  saveCopy(path: string): string | null;
  show(path: string): void;
  openFolder(path: string): void;
  /** Opens a picture, page or document of Claude Code's in the program the system uses for it. Never something that runs. */
  openFile(path: string): void;
  openLink(url: string): void;
  copy(text: string): void;
}

type Remote<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never };
export type Service = Remote<ServiceApi>;
export type Host = Remote<HostApi>;
export type Answer = { ok: true; value: unknown } | { ok: false; error: string };

export interface Events {
  progress: Progress;
  /** Conversations read so far for searching. */
  indexed: { done: number; total: number };
  /** The person wants to close the window while files are being changed. */
  closing: null;
  /** There is something new to ask `earlier` about. */
  ended: null;
  /** Escape was pressed, wherever in the window. A PDF keeps its keys from the page around it. */
  escape: null;
}

export interface Bridge {
  call(side: 'service' | 'host', method: string, args: unknown[]): Promise<Answer>;
  on<K extends keyof Events>(event: K, listener: (value: Events[K]) => void): void;
}
