/** One icon, colour and word for every kind of thing, the same in the menu, in lists, in the reader and in the gallery. */
import Audio from '@lucide/svelte/icons/audio-lines';
import Bot from '@lucide/svelte/icons/bot';
import Flag from '@lucide/svelte/icons/flag';
import Data from '@lucide/svelte/icons/file-braces';
import Code from '@lucide/svelte/icons/file-code';
import Unknown from '@lucide/svelte/icons/file';
import Gone from '@lucide/svelte/icons/file-x';
import Pen from '@lucide/svelte/icons/file-pen';
import Plus from '@lucide/svelte/icons/file-plus';
import Sheet from '@lucide/svelte/icons/file-spreadsheet';
import Log from '@lucide/svelte/icons/file-terminal';
import Document from '@lucide/svelte/icons/file-text';
import Pdf from '@lucide/svelte/icons/file-type';
import Film from '@lucide/svelte/icons/film';
import FolderIcon from '@lucide/svelte/icons/folder';
import Lost from '@lucide/svelte/icons/folder-x';
import Globe from '@lucide/svelte/icons/globe';
import Picture from '@lucide/svelte/icons/image';
import Link from '@lucide/svelte/icons/link-2';
import Checks from '@lucide/svelte/icons/list-checks';
import Todo from '@lucide/svelte/icons/list-todo';
import Talk from '@lucide/svelte/icons/message-square-text';
import Index from '@lucide/svelte/icons/notebook-tabs';
import Package from '@lucide/svelte/icons/package';
import Saved from '@lucide/svelte/icons/scroll-text';
import Search from '@lucide/svelte/icons/search';
import Signpost from '@lucide/svelte/icons/signpost';
import Terminal from '@lucide/svelte/icons/square-terminal';
import You from '@lucide/svelte/icons/user-round';
import Wrench from '@lucide/svelte/icons/wrench';
import type { Component } from 'svelte';
import type { FolderRow, Item, ScratchFile } from '../core/types.ts';
import { extensionOf, sortOf, wordFor, type FileSort } from '../shared/sorts.ts';
import { lookUp } from '../shared/look-up.ts';

export type Tone = 'about' | 'index' | 'you' | 'how' | 'where' | 'talk' | 'media' | 'code' | 'log' | 'data' | 'folder' | 'document' | 'asleep' | 'lost' | 'other';
export type Icon = Component<{ size?: number | string; strokeWidth?: number | string; 'aria-label'?: string }>;
export interface Kind {
  tone: Tone;
  word: string;
  icon: Icon;
  /** In a few words what it is, where its name doesn't say so. */
  about?: string;
}

export const NOTE_TYPES = ['user', 'feedback', 'project', 'reference'] as const;
const NOTES: Record<string, Kind> = {
  user: { tone: 'you', word: 'About you', icon: You },
  feedback: { tone: 'how', word: 'How to work', icon: Checks },
  project: { tone: 'about', word: 'About the project', icon: Flag },
  reference: { tone: 'where', word: 'Where to look', icon: Signpost },
  index: { tone: 'index', word: 'Read first', icon: Index },
};
const PLAIN_NOTE: Kind = { tone: 'document', word: 'Memory note', icon: Document };
export const noteKind = (type: string): Kind => lookUp(NOTES, type) ?? PLAIN_NOTE;
export const TALK: Kind = { tone: 'talk', word: 'Conversation', icon: Talk };

export const SORT_KINDS: Record<FileSort, Kind> = {
  media: { tone: 'media', word: 'Media', icon: Picture },
  code: { tone: 'code', word: 'Code', icon: Code },
  log: { tone: 'log', word: 'Logs', icon: Log },
  data: { tone: 'data', word: 'Data', icon: Data },
  document: { tone: 'document', word: 'Documents', icon: Document },
  other: { tone: 'other', word: 'Other files', icon: Unknown },
};
const SHEETS = new Set(['csv', 'tsv', 'xls', 'xlsx', 'ods', 'parquet']);

export function fileKind(file: Pick<ScratchFile, 'file' | 'area' | 'look' | 'bundle' | 'link'>): Kind {
  if (file.bundle) return PACKAGES;
  if (file.link !== null) return { tone: 'other', word: 'Link', icon: Link };
  const sort = sortOf(file);
  const icon = file.look === 'video' ? Film : file.look === 'audio' ? Audio : file.look === 'pdf' ? Pdf : SHEETS.has(extensionOf(file.file)) ? Sheet : SORT_KINDS[sort].icon;
  return { tone: SORT_KINDS[sort].tone, word: wordFor(file), icon };
}

const PACKAGES: Kind = { tone: 'asleep', word: 'Packages', icon: Package, about: 'downloaded, and can be fetched again' };
const FOLDERS: Record<FolderRow['type'], Kind> = {
  project: { tone: 'folder', word: 'Project', icon: FolderIcon },
  session: TALK,
  output: { tone: 'log', word: 'Output', icon: Terminal, about: 'what its commands print' },
  results: { tone: 'document', word: 'Results', icon: Saved, about: 'long answers kept as files' },
  folder: { tone: 'folder', word: 'Folder', icon: FolderIcon },
  packages: PACKAGES,
};
export const folderKind = (type: FolderRow['type']): Kind => FOLDERS[type];
/** What was open and is no longer there. */
export const GONE: Pick<Kind, 'tone' | 'icon'> = { tone: 'other', icon: Gone };
export const LOST: Kind = { tone: 'lost', word: 'Folder missing', icon: Lost };

export const kindOf = (item: Item): Kind => (item.kind === 'note' ? noteKind(item.type) : item.kind === 'conversation' ? TALK : fileKind(item));

/** The steps Claude takes, by what they do. */
export function stepKind(tool: string): Omit<Kind, 'word'> {
  if (/^(Bash|BashOutput|KillShell|PowerShell|Monitor)$/.test(tool)) return { tone: 'log', icon: Terminal };
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool)) return { tone: 'code', icon: Pen };
  if (tool === 'Write') return { tone: 'code', icon: Plus };
  if (tool === 'Read') return { tone: 'document', icon: Document };
  if (/^(Grep|Glob|LS|ToolSearch)$/.test(tool)) return { tone: 'document', icon: Search };
  if (/^Web|chrome|browser/i.test(tool)) return { tone: 'where', icon: Globe };
  if (/^(Agent|Task|Workflow|SendMessage)$/.test(tool)) return { tone: 'talk', icon: Bot };
  if (/^(Todo|Task)/.test(tool)) return { tone: 'how', icon: Todo };
  return { tone: 'other', icon: Wrench };
}
