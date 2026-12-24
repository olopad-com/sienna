import type { Expiry, Project, Temp } from '../core/types.ts';
import { count } from '../shared/format.ts';

const day = 86_400_000;
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const DATE_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);

/** "14:20", "Yesterday", "12 Mar", "12 Mar 2025". */
export function when(time: number): string {
  if (!time) return '';
  const days = Math.round((startOfDay(Date.now()) - startOfDay(time)) / day);
  if (days === 0) return TIME.format(time);
  if (days === 1) return 'Yesterday';
  return (new Date(time).getFullYear() === new Date().getFullYear() ? DATE : DATE_YEAR).format(time);
}
export const fullDate = (time: number): string => (time ? `${DATE_YEAR.format(time)}, ${TIME.format(time)}` : '');
export const dateOnly = (time: number): string => DATE_YEAR.format(time);

/** The first day something can go by itself: "any time now", "from tomorrow", "from 12 Mar". */
export function expires(goes: number, now = Date.now()): string {
  if (goes <= now) return 'any time now';
  const days = Math.round((startOfDay(goes) - startOfDay(now)) / day);
  return `from ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : (new Date(goes).getFullYear() === new Date(now).getFullYear() || days < 31 ? DATE : DATE_YEAR).format(goes)}`;
}
/** Today or tomorrow. */
export const isSoon = (goes: number | null, now = Date.now()): boolean => goes !== null && startOfDay(goes) - startOfDay(now) < 1.5 * day;

/** "10 days", "12 hours". Never longer than it is. */
export const lasting = (days: number): string => (days < 2 && days % 1 ? count(Math.max(1, Math.floor(days * 24)), 'hour') : count(Math.floor(days), 'day'));
const because = (by: string | null, name: (folder: string) => string): string => (by === null ? '' : `, because of the settings of ${name(by)}`);
/** Everything that deletes scratchpads by itself, in the order in which it comes to most of them. */
export function rulesOf({ days, desktop, by, paused, temp }: Expiry, name: (folder: string) => string, tidy: (path: string) => string): string {
  // Only where they differ is it worth saying which of the temp folders is meant.
  const same = new Set(temp.map(({ root: _, ...rules }) => JSON.stringify(rules))).size < 2;
  return [
    ...(same ? temp.slice(0, 1) : temp).flatMap(({ root, unused, known, restart }) => {
      const here = same ? '' : ` in ${tidy(root)}`;
      return [
        restart ? `Restarting the computer deletes all scratchpads${here}.` : '',
        unused ? `The system deletes files${here} that nothing has read or changed for ${lasting(unused)}.` : unused === 0 ? `The system deletes the files${here || ' in its temp folder'} every day.` : known ? '' : `The system can clear ${here ? tidy(root) : 'its temp folder'}, too, and doesn’t say when.`,
      ];
    }),
    days !== null ? `Claude Code deletes a conversation and its files ${count(days, 'day')} after it was last used${because(by, name)}.${desktop === undefined ? '' : ` ${ofDesktop(desktop)}`}`
    : paused !== null ? `Claude Code deletes nothing by itself at the moment, because it can’t make sense of ${tidy(paused)}.` : '',
  ].filter(Boolean).join(' ');
}
/** What Claude Code saved with a conversation, such as a long answer of a command, also goes one by one. */
export const savedRule = ({ days, by }: Expiry, name: (folder: string) => string): string =>
  days === null ? '' : `Claude Code deletes a saved result ${count(days, 'day')} after it was written, or earlier with its conversation${because(by, name)}.`;
/** The conversations of the desktop app have a period of their own. */
export const ofDesktop = (days: number | null): string => (days === null ? 'Those of its desktop app stay.' : `Those of its desktop app go after ${count(days, 'day')}.`);
/** The temp folder a file is in. What Claude Code saved with a conversation is in none. */
export const tempOf = (temp: Temp[], file: string): Temp[] => temp.filter(({ root }) => file.startsWith(root) && /^[\\/]/.test(file.slice(root.length)));

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long' });
const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
/** The heading something of that date goes under: "Today", "This week", "Earlier in March", "February", "March 2025". */
export function period(time: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / day);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'This week';
  const [then, today] = [new Date(time), new Date(now)];
  if (then.getFullYear() !== today.getFullYear()) return MONTH_YEAR.format(time);
  return then.getMonth() === today.getMonth() ? `Earlier in ${MONTH.format(time)}` : MONTH.format(time);
}
/** Puts things that are in order of time under such headings. */
export function byPeriod<T>(list: T[], timeOf: (one: T) => number): { name: string; rows: T[] }[] {
  const groups: { name: string; rows: T[] }[] = [];
  for (const one of list) {
    const name = period(timeOf(one));
    const last = groups.at(-1);
    if (last?.name === name) last.rows.push(one);
    else groups.push({ name, rows: [one] });
  }
  return groups;
}

/** `~/code/app` instead of `/home/anna/code/app`. */
export const tidy = (folder: string, home: string): string =>
  home && (folder === home || folder.startsWith(`${home}/`) || folder.startsWith(`${home}\\`)) ? `~${folder.slice(home.length)}` : folder;

/** A path or command as short as it can be: inside the project, or from the home folder. */
export function shorter(text: string, folder: string, home: string): string {
  const inside = folder ? text.replaceAll(`${folder}/`, '').replaceAll(`${folder}\\`, '') : text;
  return home ? inside.replaceAll(`${home}/`, '~/').replaceAll(`${home}\\`, '~\\') : inside;
}

/** Opens Claude in a folder. The PowerShell that comes with Windows knows no `&&`. */
export const openCommand = (folder: string, windows: boolean): string =>
  `cd ${/[^\w./~-]/.test(folder) ? `'${folder.replaceAll("'", windows ? "''" : "'\\''")}'` : folder}${windows ? ';' : ' &&'} claude`;

export const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** Projects whose folders have the same name get the one above it too. */
export function labels(projects: Project[]): Map<string, string> {
  const times = new Map<string, number>();
  for (const { name } of projects) times.set(name, (times.get(name) ?? 0) + 1);
  return new Map(projects.map((one) => [one.id, (times.get(one.name) ?? 0) > 1 && one.folder ? one.folder.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : one.name]));
}

/** Which parts of two paths differ, by whole folder names. */
export function compare(from: string, to: string): { start: string; from: string; to: string; endFrom: string; endTo: string } {
  const split = (path: string): string[] => path.split(/(?<=[\\/])/);
  const [a, b] = [split(from), split(to)];
  const name = (part: string | undefined): string | undefined => part?.replace(/[\\/]$/, '');
  let start = 0;
  while (start < Math.min(a.length, b.length) && name(a[start]) === name(b[start])) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && name(a[a.length - 1 - end]) === name(b[b.length - 1 - end])) end++;
  const middle = (parts: string[]): string => parts.slice(start, parts.length - end).join('');
  return { start: a.slice(0, start).join(''), from: middle(a), to: middle(b), endFrom: a.slice(a.length - end).join(''), endTo: b.slice(b.length - end).join('') };
}

/** "All 3 files Claude last worked on are there", "4 of the 9 files…". */
export const foundThere = (found: number, checked: number): string =>
  found === checked ? (found === 1 ? 'the file Claude last worked on is there' : `all ${checked} files Claude last worked on are there`) : `${found} of the ${checked} files Claude last worked on ${found === 1 ? 'is' : 'are'} there`;
