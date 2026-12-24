/** Names, places and dates of the file browser, in the words and the length that fit. */
import type { Folder, FolderRow, Place, ScratchFile } from '../../core/types.ts';
import { sortOf } from '../../shared/sorts.ts';
import { fullDate, when } from '../words.ts';

const WRITTEN = 90_000;

/** A long name in two parts: the first may be cut short, the second, with the ending, always stays. */
export function splitName(name: string, keep = 9): [start: string, end: string] {
  // Written from right to left, two parts would change places.
  if (name.length < keep + 4 || /[\u0590-\u08ff\ufb1d-\ufefc]/.test(name)) return [name, ''];
  let at = name.length - keep;
  // Never between the halves of one sign.
  if (/[\udc00-\udfff\u0300-\u036f\u200d\ufe0f]/.test(name.charAt(at))) at--;
  return [name.slice(0, at), name.slice(at)];
}

/** The name below a picture that is so many pixels wide. A narrow one has no room for the ending, and keeps only the number that tells one picture from the next. */
export function captionOf(name: string, width: number): { text: string; keep?: number } {
  if (width >= 120) return { text: name };
  const text = name.replace(/(?<=.)\.\w{1,5}$/, '');
  // Without room for the start, 12345678 would read as 15678.
  if (width < 64 && text.length > 5 && /\d$/.test(text)) return { text: `…${[...text].slice(-3).join('')}`, keep: 0 };
  return { text, keep: /\d$/.test(text) ? 4 : 0 };
}

/** The same place always gives the same text, and `JSON.parse` gives the place back. */
export const keyOf = ({ projectId, sessionId, area, folder }: Place): string => JSON.stringify({ projectId, sessionId, area, folder });

/** One level up, or null at the very top. */
export function parentOf({ projectId, sessionId, area, folder }: Place): Place | null {
  if (projectId === null) return null;
  if (folder) return { projectId, sessionId, area, folder: folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '' };
  if (area !== 'scratchpad') return { projectId, sessionId, area: 'scratchpad', folder: '' };
  return { projectId: sessionId === null ? null : projectId, sessionId: null, area: 'scratchpad', folder: '' };
}

/** What a part of the way down is, for its icon. */
export function typeOf({ projectId, sessionId, area, folder }: Place): FolderRow['type'] | 'top' {
  if (projectId === null) return 'top';
  if (sessionId === null) return 'project';
  if (folder) return 'folder';
  return area === 'scratchpad' ? 'session' : area;
}

/** "Today, 16:58", "Yesterday, 18:02", "13 Mar, 17:41". */
export function exactly(time: number): string {
  if (!time) return '';
  const [day, clock] = [when(time), fullDate(time).split(', ').at(-1) ?? ''];
  return `${day === clock ? 'Today' : day}, ${clock}`;
}

/** "0:42", "12:05", "1:02:09". */
export function lasting(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), String(whole % 60).padStart(2, '0')];
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export const pixels = ({ width, height }: { width: number; height: number }): string => `${Math.round(width)} × ${Math.round(height)}`;

/** A log that changed a moment ago is most likely still being written. */
export const beingWritten = (file: ScratchFile, now: number): boolean => file.link === null && !file.bundle && now - file.modified < WRITTEN && sortOf(file) === 'log';

/** Videos and sounds that the system may open in a program of its own; those in `main.ts`. */
export const playsElsewhere = ({ file }: { file: string }): boolean => /\.(mp4|m4v|mov|webm|ogv|avi|mkv|wmv|mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i.test(file);
export const UNSHOWN = 'It may be damaged, or not all there yet.';
export const UNPLAYED = 'It may be damaged, not all there yet, or of a kind that needs another program.';
export const [SOUND_ONLY, NO_PICTURE] = ['Only its sound can be played here', 'It has no picture, or one of a kind that needs another program.'];

const sameFile = (a: ScratchFile, b: ScratchFile): boolean =>
  a.path === b.path && a.modified === b.modified && a.bytes === b.bytes && a.title === b.title && a.link === b.link && a.goes === b.goes && a.size?.width === b.size?.width && a.size?.height === b.size?.height;
export const sameFiles = (a: ScratchFile[], b: ScratchFile[]): boolean => a.length === b.length && a.every((one, i) => sameFile(one, b[i]!));
export const sameTitles = (a: Record<string, string>, b: Record<string, string>): boolean => JSON.stringify(a) === JSON.stringify(b);
export const sameFolder = (a: Folder, b: Folder): boolean =>
  a.counted === b.counted && a.path === b.path && sameFiles(a.files, b.files) && JSON.stringify([a.trail, a.folders]) === JSON.stringify([b.trail, b.folders]);

export type Column = 'name' | 'kind' | 'size' | 'changed' | 'expires';
export interface Sorting {
  by: Column;
  down: boolean;
}
interface Sortable {
  /** What always comes first, whatever the column: 0 before 1. */
  rank: number;
  name: string;
  word: string;
  bytes: number | null;
  modified: number;
  /** When it goes, or went when the list was put in this order. */
  due: number | null;
}
const NAMES = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Folders stay first, but not where the question is what goes next. What has no date to go by comes last there. Whatever is equal goes by name. */
export function sorted<T extends Sortable>(rows: T[], { by, down }: Sorting): T[] {
  const way = down ? -1 : 1;
  const compare = { name: () => 0, kind: (a: T, b: T) => NAMES.compare(a.word, b.word), size: (a: T, b: T) => (a.bytes ?? -1) - (b.bytes ?? -1), changed: (a: T, b: T) => a.modified - b.modified, expires: (a: T, b: T) => (a.due === null || b.due === null ? (Number(a.due === null) - Number(b.due === null)) * way : a.due - b.due) }[by];
  return rows.toSorted((a, b) => (by === 'expires' ? 0 : a.rank - b.rank) || compare(a, b) * way || a.rank - b.rank || NAMES.compare(a.name, b.name) * (by === 'name' ? way : 1));
}
