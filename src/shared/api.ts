/** What the interface may ask for. Everything else stays on the other side of the bridge. */
import type {
  Activity, BackupOptions, BackupSizes, CarryPlan, CarryRequest, Conversation, FolderSuggestion, Library, Note, Outcome, Progress, Project, Recovered, RestorePreview, RestoreRequest, ScratchFile, SearchResult, Transcript,
} from '../core/types.ts';

/** Work on Claude Code's files. Runs in a process of its own, so the window never waits for the disk. */
export interface ServiceApi {
  scan(): Library;
  /** Changes that were cut off and have been put back, or not. Each is told once. */
  recovered(): Recovered[];
  /** Everything kept for one project, or for all of them. Counting scratchpad files can take seconds; without `count`, `filesTotal` is null until someone asked. */
  browse(projectId?: string, count?: boolean): { notes: Note[]; conversations: Conversation[]; files: ScratchFile[]; filesTotal: number | null; projects: Project[] };
  search(text: string, projectId?: string): SearchResult;
  note(projectId: string, file: string): { note: Note; body: string };
  transcript(projectId: string, sessionId: string, from?: number, to?: number): Transcript;
  file(projectId: string, sessionId: string, file: string): { file: ScratchFile; text: string | null; cut: boolean };
  sessionFiles(projectId: string, sessionId: string): ScratchFile[];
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
  undo(id: string): string[];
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

/** Things only the desktop can do. */
export interface HostApi {
  info(): AppInfo;
  setPreferences(preferences: Partial<Preferences>): Preferences;
  /** The newer version, or null. Asks GitHub at most once a day. */
  update(): { version: string } | null;
  chooseFolder(title: string, start?: string): string | null;
  chooseBackup(): string | null;
  saveAs(name: string, kind: 'backup' | 'markdown' | 'any'): string | null;
  /** Saves a copy of a file that belongs to Claude Code, where the person says. */
  saveCopy(path: string): string | null;
  show(path: string): void;
  openFolder(path: string): void;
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
}

export interface Bridge {
  call(side: 'service' | 'host', method: string, args: unknown[]): Promise<Answer>;
  on<K extends keyof Events>(event: K, listener: (value: Events[K]) => void): void;
}
