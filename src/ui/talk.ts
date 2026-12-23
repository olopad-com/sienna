/** A conversation as it is shown: who speaks, what they said, and the steps in between. Everything here only rearranges. */
import type { Block, Message, ScratchFile } from '../core/types.ts';
import { count } from '../shared/format.ts';
import { Terminal } from './terminal.ts';

export type Step = Extract<Block, { type: 'tool' }>;
export type Picture = Extract<Block, { type: 'image' }>;
export type Piece = {
  key: string;
  /** Position in the conversation. The parts of one long answer share out the stretch it covers. */
  at: number;
} & (
  | { type: 'day'; time: number }
  | { type: 'you' | 'summary'; time: number; text: string; pictures: Picture[] }
  /** The person interrupted Claude. */
  | { type: 'stop'; time: number }
  /** The name above an answer. The time is 0 where it would only repeat what stands above. */
  | { type: 'claude'; time: number }
  | { type: 'text'; text: string }
  | { type: 'steps'; steps: Step[] }
  | { type: 'pictures'; pictures: Picture[] }
);

const DAY = 86_400_000;
const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
const DAY_NAME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
export const clock = (time: number): string => (time ? CLOCK.format(time) : '');

/** "Today", "Yesterday", "12 March", "12 March 2025". */
export function dayName(time: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return (new Date(time).getFullYear() === new Date(now).getFullYear() ? DAY_NAME : DAY_YEAR).format(time);
}

/** "12 to 13 Mar 2026", as short as it can be said. */
export function fromTo(from: number, to: number): string {
  const [a, b] = [new Date(from || to), new Date(to)];
  const say = (time: Date, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-GB', options).format(time);
  const whole = say(b, { day: 'numeric', month: 'short', year: 'numeric' });
  if (a > b || a.toDateString() === b.toDateString()) return whole;
  const sameYear = a.getFullYear() === b.getFullYear();
  const start = say(a, sameYear && a.getMonth() === b.getMonth() ? { day: 'numeric' } : sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${start} to ${whole}`;
}

const isStep = (block: Block | undefined): block is Step => block?.type === 'tool';
const isText = (block: Block): block is Extract<Block, { type: 'text' }> => block.type === 'text';
const isPicture = (block: Block): block is Picture => block.type === 'image';

/** `end` is the position after the last message. */
export function piecesOf(messages: Message[], end: number): Piece[] {
  const pieces: Piece[] = [];
  let speaker: 'you' | 'claude' | 'summary' | null = null;
  let day = NaN;
  let shown = '';
  for (const [i, { at, role, time, blocks }] of messages.entries()) {
    if (time && startOfDay(time) !== day) {
      day = startOfDay(time);
      shown = '';
      pieces.push({ key: `day${at}`, at, type: 'day', time });
      if (speaker === 'claude') speaker = null;
    }
    const minute = clock(time);
    if (role === 'stop') {
      pieces.push({ key: String(at), at, type: 'stop', time });
      [speaker, shown] = [null, ''];
      continue;
    }
    const text = blocks.filter(isText).map((one) => one.text).join('\n\n');
    // A picture without a word, right after a step, is what the step looked at and nothing the person sent.
    const seen = role === 'user' && !text && (i === 0 || isStep(messages[i - 1]?.blocks.at(-1)) || messages[i - 1]?.blocks.every(isPicture) === true);
    if (role !== 'assistant' && !seen) {
      speaker = role === 'summary' ? 'summary' : 'you';
      shown = minute;
      pieces.push({ key: String(at), at, type: speaker, time, text, pictures: blocks.filter(isPicture) });
      continue;
    }
    if (speaker !== 'claude') {
      pieces.push({ key: `claude${at}`, at, type: 'claude', time: minute === shown ? 0 : time });
      speaker = 'claude';
      shown = minute;
    }
    const next = messages[i + 1]?.at ?? Math.max(end, at + 1);
    for (const [j, block] of blocks.entries()) {
      const own = { key: `${at}.${j}`, at: at + Math.floor((j / blocks.length) * (next - at)) };
      const last = pieces.at(-1);
      if (isText(block)) pieces.push({ ...own, type: 'text', text: block.text });
      else if (isStep(block)) {
        if (last?.type === 'steps') last.steps.push(block);
        else pieces.push({ ...own, type: 'steps', steps: [block] });
      } else if (last?.type === 'pictures') last.pictures.push(block);
      else pieces.push({ ...own, type: 'pictures', pictures: [block] });
    }
  }
  return pieces;
}

const alike = (a: unknown, b: unknown): boolean => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, i) => one === b[i]));
/** Keeps the pieces that did not change, so that what is on screen stays as it is when more is read. */
export function keepSame(pieces: Piece[], before: Piece[]): Piece[] {
  const old = new Map(before.map((one) => [one.key, one]));
  return pieces.map((piece) => {
    const same = old.get(piece.key);
    return same && Object.entries(piece).every(([name, value]) => alike(value, same[name as keyof Piece])) ? same : piece;
  });
}

/** Where the person last spoke. A step from before that and still without an answer gets none any more. */
export const spokeAt = (messages: Message[]): number => messages.findLast((one) => one.role !== 'assistant' && one.blocks.some(isText))?.at ?? -1;
/** Whether one of these messages has a step that still waits for its answer. */
export const endsWaiting = (messages: Message[], spoke = spokeAt(messages)): boolean => messages.some((one) => one.at > spoke && one.blocks.some((block) => isStep(block) && !block.answered));

const CUT = /\n… [\d,.]+ more characters$/;
export const isCommand = ({ name, fields }: Step): boolean => /^(Bash|PowerShell)$/.test(name) && fields.command !== undefined;
export const pathOf = ({ fields }: Step): string | null => fields.file_path || fields.notebook_path || null;

const lasting = (ms: number): string => {
  const all = Math.round(ms / 1000);
  const [minutes, seconds] = [Math.floor(all / 60), all % 60];
  return [minutes && `${minutes} min`, seconds && `${seconds} s`].filter(Boolean).join(' ');
};
/** What was set beside a command or an edit and changes what it does: "Outside the sandbox, stops after 5 min". */
export function optionsOf(step: Step): string {
  const set = (field: string): boolean => step.fields[field] === 'true';
  const limit = lasting(Number(step.fields.timeout));
  const said = isCommand(step)
    ? [set('dangerouslyDisableSandbox') && 'outside the sandbox', set('run_in_background') && 'in the background', limit && `stops after ${limit}`]
    : [step.name === 'Edit' && set('replace_all') && 'every occurrence'];
  const text = said.filter(Boolean).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** `mcp__browser__take_picture` is "take picture" of "browser". */
export function nameOf({ name }: Step): { name: string; of: string } {
  const [, of = '', own = ''] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return own ? { name: own.replaceAll('_', ' '), of: of.replace(/^claude_ai_/, '').replaceAll('_', ' ') } : { name, of: '' };
}

export interface Line {
  sign: ' ' | '+' | '-';
  text: string;
}
const MOST_COMPARED = 400_000;
/** What an edit took away and put in, line by line. */
export function compareLines(before: string, after: string): Line[] {
  // Beside nothing, the end of the last line is no line of its own.
  const split = (text: string, other: string): string[] => (text ? (other ? text : text.replace(/\n$/, '')).split('\n') : []);
  const [a, b] = [split(before, after), split(after, before)];
  const all = (sign: Line['sign'], texts: string[]): Line[] => texts.map((text) => ({ sign, text }));
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const middle: Line[] = [];
  if (x.length * y.length > MOST_COMPARED) middle.push(...all('-', x), ...all('+', y));
  else {
    const width = y.length + 1;
    const longest = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) longest[i * width + j] = x[i] === y[j] ? longest[(i + 1) * width + j + 1]! + 1 : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) middle.push({ sign: ' ', text: x[i]! }), i++, j++;
      else if (i < x.length && (j >= y.length || longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!)) middle.push({ sign: '-', text: x[i++]! });
      else middle.push({ sign: '+', text: y[j++]! });
    }
  }
  return [...all(' ', a.slice(0, start)), ...middle, ...all(' ', a.slice(a.length - end))];
}
export function changeOf({ name, fields: { old_string: before, new_string: after } }: Step): Line[] | null {
  if (name !== 'Edit' || before === undefined || after === undefined || CUT.test(before) || CUT.test(after)) return null;
  return compareLines(before, after);
}

const linesIn = (text: string): number => (text ? text.replace(/\n$/, '').split('\n').length : 0);
/** What came of a step in a word or two, for the end of its row. */
export function outcomeOf(step: Step): { text: string; says?: string } {
  if (step.failed) return { text: 'Failed' };
  if (!step.answered) return { text: 'No answer', says: 'No answer was recorded' };
  const change = changeOf(step);
  if (change) {
    const [added, gone] = [change.filter((one) => one.sign === '+').length, change.filter((one) => one.sign === '-').length];
    return { text: `+${added} −${gone}`, says: `${count(added, 'line')} added, ${gone} removed` };
  }
  // Too long to compare, or not told apart: how long the tool's own answer is says nothing.
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(step.name)) return { text: '' };
  const written = step.name === 'Write' ? step.fields.content : undefined;
  if (written !== undefined) return { text: CUT.test(written) ? 'Long file' : count(linesIn(written), 'line') };
  if (/^Command running in background/.test(step.result)) return { text: 'In the background' };
  if (!step.result.trim()) return { text: isCommand(step) ? 'No output' : '' };
  const thing = /^(A picture|A PDF|A document)(, shown below)?$/.exec(step.result)?.[1];
  if (thing) return { text: thing };
  const lines = linesIn(step.result);
  return { text: CUT.test(step.result) ? `Over ${count(lines - 1, 'line')}` : count(lines, 'line') };
}

/** The line of a failed step that says what went wrong. */
export function errorOf({ result }: Step): string {
  const lines = printed(result).split('\n').map((one) => one.trim()).filter(Boolean);
  return (lines.find((one) => !/^(Exit code \d+|Error:?)$/i.test(one)) ?? lines[0] ?? '').slice(0, 300);
}
/** What a command printed, without the codes for its colours. */
export const printed = (text: string): string => (text.includes('\u001b') || text.includes('\r') ? new Terminal().read(text).text : text);

/** The numbers Claude sees beside the lines of a file, and the file itself. */
export function numbered(text: string): { numbers: string[]; code: string } | null {
  const cut = CUT.exec(text)?.[0] ?? '';
  const lines = text.slice(0, text.length - cut.length).replace(/\n$/, '').split('\n').map((line) => /^\s*(\d+)[→\t](.*)$/s.exec(line));
  if (cut && !lines.at(-1)) lines.pop(); // Cut in the middle of its number.
  return lines.length && lines.every((one) => one !== null) ? { numbers: lines.map((one) => one[1]!), code: lines.map((one) => one[2]!).join('\n') + cut } : null;
}

type Says = (steps: Step[]) => string;
const files = (list: Step[]): number => new Set(list.map((one) => one.summary)).size;
const WORDS: [tools: RegExp, says: Says][] = [
  [/^Read$/, (all) => `read ${count(files(all), 'file')}`],
  [/^(Edit|MultiEdit|NotebookEdit|Write)$/, (all) => `${all.every((one) => one.name === 'Write') ? 'wrote' : 'changed'} ${count(files(all), 'file')}`],
  [/^(Bash|PowerShell)$/, (all) => `ran ${count(all.length, 'command')}`],
  [/^(BashOutput|KillShell|Monitor|TaskOutput|TaskStop)$/, () => 'looked after a running command'],
  [/^(Grep|Glob|LS|ToolSearch)$/, (all) => `searched ${all.length === 1 ? 'once' : `${all.length} times`}`],
  [/^Web/, (all) => `looked up ${count(files(all), 'web page')}`],
  [/chrome|browser/i, () => 'used the browser'],
  [/^(Agent|Task|Workflow)$/, (all) => `gave ${count(all.length, 'task')} to a helper`],
  [/^(Todo|Task)/, () => 'kept its to-do list'],
];
/** "Read 2 files, ran 3 commands": what a row of steps did, in the order it began. */
export function inWords(all: Step[]): string {
  const groups = Map.groupBy(all, (one) => WORDS.find(([tools]) => tools.test(one.name))?.[1] ?? null);
  const said = [...groups].map(([says, mine]) => says?.(mine) ?? `used ${[...new Set(mine.map((one) => nameOf(one).of || nameOf(one).name))].slice(0, 3).join(', ')}`);
  const text = said.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Finds a file of this conversation by a path from it, also where the system has two names for the same folder. */
export function fileFinder(all: ScratchFile[], sessionId: string): (path: string) => ScratchFile | null {
  const byPath = new Map(all.filter((one) => !one.bundle).map((one) => [one.path, one]));
  const byName = new Map(all.filter((one) => !one.bundle && one.area === 'scratchpad').map((one) => [one.file, one]));
  return (path) => {
    const found = byPath.get(path);
    if (found) return found;
    const [, before = '', name = ''] = /^(.*[\\/])scratchpad[\\/](.+)$/.exec(path) ?? [];
    return before.includes(sessionId) ? (byName.get(name.replaceAll('\\', '/')) ?? null) : null;
  };
}
/** The same for a text that is a file itself, and names its neighbours as seen from its own folder. */
export function neighbourFinder(all: ScratchFile[], sessionId: string, folder: string): (path: string) => ScratchFile | null {
  const find = fileFinder(all, sessionId);
  const by = folder.includes('\\') ? '\\' : '/';
  return (path) => {
    const way = folder.split(by);
    for (const step of path.split('/')) if (step === '..') way.pop(); else if (step && step !== '.') way.push(step);
    return find(path) ?? find(way.join(by));
  };
}
