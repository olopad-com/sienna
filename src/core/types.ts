/** Shapes shared by the core, the service process and the interface. */

export type ItemKind = 'note' | 'conversation' | 'file';

export interface RunningSession {
  sessionId: string;
  pid: number;
  cwd: string;
  name: string;
}

export type FolderState = 'present' | 'missing' | 'unknown';

export interface Project {
  /** Name of the folder under `projects/`; the project's stable id. */
  id: string;
  /** Last part of the path, or the raw id when the path can't be worked out. */
  name: string;
  /** The working folder, or null when nothing on disk says which one it was. */
  folder: string | null;
  folderState: FolderState;
  notes: number;
  conversations: number;
  /** Scratchpad files, dependency folders counted as one; null until they have been counted. */
  files: number | null;
  noteBytes: number;
  conversationBytes: number;
  scratchpadBytes: number | null;
  /** Milliseconds since the epoch; 0 when nothing is dated. */
  lastUsed: number;
  running: RunningSession[];
  /** Set when this project's memory folder is a link to another one. */
  memoryLink: { target: string; projectId: string | null; broken: boolean } | null;
  /** Projects whose memory folder links here. */
  sharedWith: string[];
  /** The project whose memory Claude reads here, when that is not this one (a sub-folder of a repository). */
  memoryFrom: string | null;
}

export interface Note {
  kind: 'note';
  projectId: string;
  /** Path inside the memory folder. */
  file: string;
  path: string;
  title: string;
  summary: string;
  type: string;
  bytes: number;
  modified: number;
}

export interface Conversation {
  kind: 'conversation';
  projectId: string;
  sessionId: string;
  path: string;
  title: string;
  started: number;
  modified: number;
  bytes: number;
  cwd: string | null;
  running: boolean;
  /** Scratchpad folder, when it still exists. */
  scratchpad: string | null;
}

export interface ScratchFile {
  kind: 'file';
  projectId: string;
  sessionId: string;
  /** Path inside the scratchpad, with forward slashes. */
  file: string;
  path: string;
  bytes: number;
  modified: number;
  look: FileLook;
  /** A folder of downloaded dependencies, shown as one entry. */
  bundle: { files: number } | null;
}

export type FileLook = 'image' | 'markdown' | 'text' | 'pdf' | 'binary';
export type Item = Note | Conversation | ScratchFile;

export interface Library {
  configDir: string;
  homeDir: string;
  tempRoot: string;
  /** `memory`: the temp folder lives in RAM and a restart certainly empties it. `temp`: the system may. */
  scratchpadStore: 'memory' | 'temp';
  customMemoryFolder: string | null;
  retentionDays: number;
  projects: Project[];
}

export interface Hit {
  item: Item;
  /** Text around the match, split so the interface can mark it. */
  before: string;
  match: string;
  after: string;
  count: number;
  /** For a conversation, the position of the matching message. */
  message: number | null;
}

export interface SearchResult {
  query: string;
  notes: Hit[];
  conversations: Hit[];
  files: Hit[];
  totals: Record<ItemKind, number>;
  byProject: Record<string, number>;
  /** Conversations read so far, while the index is still being built. */
  indexed: { done: number; total: number };
}

export type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; media: string; data: string }
  | { type: 'tool'; name: string; summary: string; input: string; result: string; failed: boolean };

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'summary';
  time: number;
  blocks: Block[];
}

export interface Transcript {
  conversation: Conversation;
  messages: Message[];
  /** The slice of the conversation these messages cover, for "Show earlier messages". */
  from: number;
  to: number;
  total: number;
}

export type CarryMode = 'move' | 'copy' | 'share';

export interface CarryRequest {
  projectId: string;
  to: string;
  mode: CarryMode;
  conversations: boolean;
  scratchpads: boolean;
  settings: boolean;
  updatePaths: boolean;
}

export interface PlanLine {
  what: string;
  /** What travels, in two words: shown on its way from the old path to the new one. */
  short?: string;
  detail: string;
}

export interface Problem {
  /** `stop` blocks the action; `note` is something to know. */
  level: 'stop' | 'note';
  text: string;
}

export interface CarryPlan {
  request: CarryRequest;
  from: string | null;
  to: string;
  /** Where memory is filed, when it is not the chosen folder itself. */
  memoryRoot: string;
  lines: PlanLine[];
  problems: Problem[];
  /** Notes that mention the old folder. */
  notesWithOldPath: number;
  alreadyThere: { notes: number; conversations: number };
}

export interface FolderSuggestion {
  folder: string;
  found: number;
  checked: number;
}

export interface Activity {
  id: string;
  time: number;
  title: string;
  detail: string;
  undoable: boolean;
  undone: boolean;
  /** Cut off half-way and not put back yet. */
  unfinished: boolean;
  /** Why it could not be put back at the last attempt. */
  why: string | null;
  /** It was cut off, and has been put back since. */
  interrupted: boolean;
}

/** A change that was cut off, found at the next start. `error` says why it could not be put back. */
export interface Recovered {
  title: string;
  error: string | null;
}

export type BackupScope =
  | { kind: 'everything' }
  | { kind: 'project'; projectId: string }
  | { kind: 'session'; projectId: string; sessionId: string };

export interface BackupOptions {
  scope: BackupScope;
  conversations: boolean;
  scratchpads: boolean;
  dependencies: boolean;
  personal: boolean;
}

export interface BackupSizes {
  notes: { files: number; bytes: number };
  conversations: { files: number; bytes: number };
  scratchpads: { files: number; bytes: number };
  dependencies: { files: number; bytes: number };
  personal: { files: number; bytes: number };
}

export interface BackupProject {
  id: string;
  name: string;
  folder: string | null;
  notes: number;
  sessions: { id: string; title: string }[];
  scratchpadFiles: number;
  bytes: number;
  memoryLink: string | null;
}

export interface BackupManifest {
  format: 1;
  app: string;
  created: string;
  platform: string;
  homeDir: string;
  scope: 'everything' | 'project' | 'session';
  projects: BackupProject[];
  personal: string[];
  /** Links that stay inside the backed-up folders, recreated on restore. */
  links: { file: string; target: string }[];
  files: number;
  bytes: number;
}

export interface RestoreTarget {
  projectId: string;
  folder: string;
  include: boolean;
}

export interface RestoreRequest {
  file: string;
  targets: RestoreTarget[];
  personal: boolean;
  /** Also the MCP servers and allowed tools of these folders: programs Claude Code will run. */
  settings: boolean;
  /** `add` keeps what is on this computer; `replace` sets it aside first. */
  mode: 'add' | 'replace';
}

export interface RestorePreview {
  file: string;
  manifest: BackupManifest;
  projects: (BackupProject & {
    suggestedFolder: string | null;
    folderExists: boolean;
    here: { notes: number; conversations: number };
    /** Everything in its folder settings that decides what Claude Code runs. */
    programs: { what: string; runs: string; with: string[] }[];
  })[];
}

export interface RestoredProject {
  id: string;
  name: string;
  folder: string;
  /** What this restore really wrote; the rest was already here. */
  notes: number;
  conversations: number;
  scratchpadFiles: number;
  /** Everything together, also files no one counts. Nothing means that it was complete. */
  written: number;
}

export interface Outcome {
  title: string;
  detail: string;
  activityId: string | null;
  file?: string;
  projectId?: string;
  restored?: RestoredProject[];
}

export interface Progress {
  task: string;
  done: number;
  total: number;
}
