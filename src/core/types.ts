/** Shapes shared by the core, the service process and the interface. */
import type { FileSort } from '../shared/sorts.ts';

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
  /** How often the person wrote something, once the conversation has been read. */
  prompts: number | null;
  /** The first thing they wrote. */
  opening: string;
  /** Scratchpad folder, when there was one at the last look. */
  scratchpad: string | null;
  /** From when on it can be deleted by itself; null when nothing says so. */
  goes: number | null;
}

/** What a session leaves behind: its scratchpad, what its background commands print, and long answers saved beside the conversation. */
export type Area = 'scratchpad' | 'output' | 'results';

/** Names one file of a session, wherever it is on the disk. */
export interface FileRef {
  projectId: string;
  sessionId: string;
  area: Area;
  /** Path inside its area, with forward slashes. */
  file: string;
  /** Where it was found: a conversation can have two scratchpads, with the same name in both. */
  path?: string;
}

export interface ScratchFile extends FileRef {
  kind: 'file';
  path: string;
  bytes: number;
  modified: number;
  /** From when on it can be deleted by itself, as things are now; null when nothing says so. */
  goes: number | null;
  look: FileLook;
  /** What the command or answer behind it was for, when the conversation says so. Its own name means nothing to a person. */
  title: string | null;
  /** A folder of downloaded dependencies, shown as one entry. */
  bundle: { files: number } | null;
  /** Where a link leads that Sienna does not follow, because it leaves Claude Code's folders. */
  link: string | null;
  /** In pixels, for the pictures of a gallery, once it has them measured; null when that can't be done. */
  size?: { width: number; height: number } | null;
}

export type FileLook = 'image' | 'video' | 'audio' | 'markdown' | 'text' | 'pdf' | 'binary';
export type Item = Note | Conversation | ScratchFile;

/** A spot in the file browser: every project, one project, one conversation, or a folder inside it. */
export interface Place {
  projectId: string | null;
  sessionId: string | null;
  area: Area;
  /** Inside the area, with forward slashes; empty for its top. */
  folder: string;
}

export interface FolderRow {
  type: 'project' | 'session' | 'output' | 'results' | 'folder' | 'packages';
  name: string;
  place: Place;
  /** Null while nobody has counted yet. */
  files: number | null;
  bytes: number | null;
  /** While nobody has counted, when it was last used. */
  modified: number;
  /** From when on the first file in it can be deleted by itself. */
  goes: number | null;
  /** The newest pictures inside, for a glimpse of it. */
  pictures: { path: string; modified: number }[];
  /** Open in Claude Code now. */
  running: boolean;
}

export interface Folder {
  place: Place;
  /** From the top down to here. */
  trail: { name: string; place: Place }[];
  /** The folder on the disk, when there is one. */
  path: string | null;
  folders: FolderRow[];
  files: ScratchFile[];
  /** False as long as the disk was not asked about each file. How many there are is known before that, but not how large they are. */
  counted: boolean;
}

export interface FileFilter {
  only?: FileSort | null;
  /** Every word has to be in the name, or in the name of a folder it is in. */
  contains?: string;
}

export interface Below {
  /** The newest of them. */
  files: ScratchFile[];
  /** How many there are in all. */
  total: number;
  /** How many more there are in folders of downloaded packages, which are not listed. */
  packages: number;
  /** By sort, whatever the filter for sorts says. */
  sorts: Record<FileSort, number>;
  /** What their conversations are called, by session. One that is gone is not in it. */
  titles: Record<string, string>;
}

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

/** A stretch of a text file. Parts start and end at a line, unless one line is longer than a part. */
export interface TextPart {
  text: string;
  from: number;
  to: number;
  /** Size of the whole file at that moment. */
  size: number;
  modified: number;
  /** Lines before `from`; null when the reader knows better than the disk. */
  linesBefore: number | null;
  encoding: Encoding;
  /** Recognise this file and what was read of it, for `follow`. */
  id: string;
  mark: string;
}

export type Followed =
  | { state: 'same' }
  | { state: 'more'; part: TextPart }
  /** The same file still, when nothing else was asked. */
  | { state: 'there'; size: number; modified: number }
  /** Written anew: what was read before no longer holds. */
  | { state: 'new' }
  | { state: 'gone' };

export interface Library {
  configDir: string;
  homeDir: string;
  tempRoot: string;
  customMemoryFolder: string | null;
  expiry: Expiry;
  projects: Project[];
}

/** What deletes conversations and scratchpads by itself. */
/** What the system does by itself in one of the temp folders Claude Code uses. */
export interface Temp {
  root: string;
  /** Days after which it deletes what was neither read nor changed; null when it doesn't. */
  unused: number | null;
  /** False when nothing says what it does. */
  known: boolean;
  /** A restart empties it. */
  restart: boolean;
}
export interface Expiry {
  /** Days after it was last used that Claude Code deletes a conversation, with all it left behind; null while its clean-up stands still. */
  days: number | null;
  /** The same for those of the desktop app; null when they stay. Only there when some are kept for another time than the rest. */
  desktop?: number | null;
  /** The folder whose settings say so. They count for all projects. */
  by: string | null;
  /** The settings file because of which it stands still. */
  paused: string | null;
  /** The one Claude Code writes to now comes first. */
  temp: Temp[];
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
  | Tool;

/** One thing Claude did, with what came of it. */
export interface Tool {
  type: 'tool';
  name: string;
  summary: string;
  /** What it was asked, by name. Lists and groups are written out in lines. */
  fields: Record<string, string>;
  result: string;
  /** Without this, an empty result only means that none is there yet. */
  answered: boolean;
  failed: boolean;
}

export interface Message {
  id: string;
  /** Position in the conversation, as `Ask` and `Hit` count it. */
  at: number;
  /** `stop`: the person interrupted Claude, without a word. */
  role: 'user' | 'assistant' | 'summary' | 'stop';
  time: number;
  blocks: Block[];
}

/** Something the person wrote, to find the way in a long conversation. */
export interface Ask {
  at: number;
  time: number;
  text: string;
  /** Steps that failed before the next one. */
  failed: number;
}

export interface Transcript {
  conversation: Conversation;
  messages: Message[];
  /** The slice of the conversation these messages cover, for "Show earlier messages". */
  from: number;
  to: number;
  total: number;
  /** Another number each time the file is written anew. What was read before then is no longer what it says. */
  anew: number;
}

export type CarryMode = 'move' | 'copy' | 'share';

export interface CarryRequest {
  projectId: string;
  to: string;
  mode: CarryMode;
  /** Only when copying. When nobody said, they come along unless the two folders share theirs over a link, which would end. */
  notes?: boolean;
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
  /** Whether the two folders read the same notes today: over a link, which copying the notes ends, or because Claude Code keeps one memory for both. */
  memory: 'apart' | 'linked' | 'one';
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

/** What was written since a change that is now undone. */
export interface Undone {
  /** Left where it is. */
  stayed: string[];
  /** Kept with the change, because something older has its place again. */
  aside: string[];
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
  /** Folders with nothing in them, which a list of files leaves out. Git takes no folder for a repository without some of them. */
  folders?: string[];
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
  /** Everything together, also files no one counts. */
  written: number;
  /** What was left out, because of what is in its place now. Neither this nor `written` means that it was complete. */
  left: number;
}

export interface Outcome {
  /** What could not come along, if anything. */
  left?: string;
  title: string;
  detail: string;
  /** What came along, one by one. */
  lines?: PlanLine[];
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
export type Report = (progress: Progress) => void;
