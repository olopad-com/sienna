/**
 * Reading Claude Code's transcripts: one JSON record per line, up to hundreds
 * of megabytes, most of it bookkeeping. One pass finds the records a person
 * would recognise as the conversation, keeps their text for searching, and
 * remembers where each one is so the reader can load a few at a time.
 */
import fs from 'node:fs';
import { LOOK_AHEAD } from '../shared/api.ts';
import type { Ask, Block, Message, Tool } from './types.ts';

export interface TranscriptIndex {
  /** Bytes read so far. Transcripts only grow, so a longer file is read on from here. */
  size: number;
  /** The last bytes of those, to tell a file that grew from one that was written anew. */
  mark: string;
  offsets: number[];
  lengths: number[];
  /** Readable text of every record, joined; `starts[i]` is where record i begins. */
  text: string;
  starts: number[];
  times: number[];
  /** Records that hold something the person wrote, and those with a step that failed. */
  asks: number[];
  /** How each of those begins. Looking it up in the whole text would copy all of that every time something was added. */
  said: string[];
  failures: number[];
  customTitle: string;
  aiTitle: string;
  firstPrompt: string;
  started: number;
  lastTime: number;
  /** Where it was started, and where it was last gone on with: "cli", "claude-vscode", "claude-desktop". */
  entrypoints: [first: string, last: string];
  /** Working folders seen, first one first. */
  folders: string[];
  /** Files Claude opened or wrote, used to recognise a project that moved. */
  touched: Set<string>;
  /** What background commands, agents and saved answers were for, by the name of their file. */
  names: Map<string, string>;
  /** Steps still waiting for their result, by id. */
  asked: Map<string, string>;
}

const NEWLINE = 10;
/** Long enough to hold a record's own id: what comes after it is the same in every record. */
export const MARK = 512;
const LARGEST_RECORD = 64 << 20;
const SEPARATOR = '\n\u0000\n';
const USER = Buffer.from('"type":"user"');
const ASSISTANT = Buffer.from('"type":"assistant"');
const TITLES = [Buffer.from('{"type":"ai-title"'), Buffer.from('{"type":"custom-title"')];
const BOOKKEEPING = [Buffer.from('{"type":"api-request'), Buffer.from('{"type":"attachment"')];

interface RawRecord {
  type?: string;
  uuid?: string;
  timestamp?: string;
  cwd?: string;
  entrypoint?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  aiTitle?: string;
  customTitle?: string;
  message?: { id?: string; content?: string | RawBlock[] };
  toolUseResult?: { backgroundTaskId?: unknown; agentId?: unknown } | string;
}

interface RawBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  tool_name?: string;
  content?: string | RawBlock[];
  is_error?: boolean;
  source?: { type?: string; media_type?: string; data?: string };
}

/** What a message is made of. Whatever a record holds that is not of a known shape is left out, and never stops the reading. */
const blocksOf = (content: unknown): RawBlock[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }]
  : Array.isArray(content) ? (content as RawBlock[]).filter((one) => typeof one?.type === 'string' && ['string', 'undefined'].includes(typeof one.text)) : [];
/** Claude Code writes this down as if the person had said it. */
const STOPPED = /^\[Request interrupted by user(?: for tool use)?\]$/;
const isStop = (record: RawRecord, blocks: RawBlock[]): boolean => {
  const said = record.type === 'user' ? blocks.map((one) => (one.type === 'text' ? cleanPrompt(one.text ?? '') : '')).filter(Boolean) : [];
  return said.length > 0 && said.every((one) => STOPPED.test(one));
};

export const emptyIndex = (): TranscriptIndex => ({
  size: 0, mark: '', offsets: [], lengths: [], text: '', starts: [], times: [], asks: [], said: [], failures: [], customTitle: '', aiTitle: '', firstPrompt: '',
  started: 0, lastTime: 0, entrypoints: ['', ''], folders: [], touched: new Set(), names: new Map(), asked: new Map(),
});

/** Wrappers Claude Code adds around what the person typed. */
export function cleanPrompt(text: string): string {
  const command = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(text)?.[1];
  const argument = /<command-args>\s*([^<]*?)\s*<\/command-args>/.exec(text)?.[1];
  if (command) return `${command} ${argument ?? ''}`.trim();
  return text
    .replace(/<bash-input>([\s\S]*?)<\/bash-input>/g, '! $1')
    .replace(/<(system-reminder|ide_opened_file|ide_selection|ide_diagnostics|local-command-[a-z]+|bash-std(?:out|err)|command-[a-z]+|task-notification|browser_instruction)>[\s\S]*?<\/\1>/g, '')
    .trim();
}

/** Reads what was added since `index` was made. Returns the same object, updated. */
export async function readOn(file: string, index: TranscriptIndex): Promise<TranscriptIndex> {
  const pieces: string[] = [];
  let length = index.text.length;
  let position = index.size;
  let carried: Buffer | null = null;

  const add = (text: string, offset: number, bytes: number): void => {
    index.offsets.push(offset);
    index.lengths.push(bytes);
    index.starts.push(length);
    pieces.push(text, SEPARATOR);
    length += text.length + SEPARATOR.length;
  };

  const readLine = (line: Buffer, offset: number): void => {
    if (line.length < 2 || line.length > LARGEST_RECORD) return;
    if (BOOKKEEPING.some((prefix) => line.subarray(0, prefix.length).equals(prefix))) return;
    const isTitle = TITLES.some((prefix) => line.subarray(0, prefix.length).equals(prefix));
    if (!isTitle && line.indexOf(USER) < 0 && line.indexOf(ASSISTANT) < 0) return;
    let record: RawRecord;
    try {
      record = JSON.parse(line.toString('utf8')) as RawRecord;
    } catch {
      return; // A record cut short by a crash: skip it, as Claude Code does.
    }
    if (record.type === 'ai-title') index.aiTitle = record.aiTitle ?? index.aiTitle;
    else if (record.type === 'custom-title') index.customTitle = record.customTitle ?? index.customTitle;
    if (record.type !== 'user' && record.type !== 'assistant') return;
    if (record.cwd && !index.folders.includes(record.cwd)) index.folders.push(record.cwd);
    if (typeof record.entrypoint === 'string') index.entrypoints = [index.entrypoints[0] || record.entrypoint, record.entrypoint];
    const time = record.timestamp ? Date.parse(record.timestamp) : 0;
    if (time) {
      index.started ||= time;
      index.lastTime = time;
    }
    if (record.isSidechain || record.isMeta) return;
    const blocks = blocksOf(record.message?.content);
    const stop = isStop(record, blocks);
    const parts: string[] = [];
    let visible = stop;
    let failed = false;
    for (const block of blocks) {
      if (block.type === 'text' && block.text && !stop) {
        const text = record.type === 'user' ? cleanPrompt(block.text) : block.text;
        if (text) parts.push(text);
      } else if (block.type === 'tool_use' || block.type === 'tool_result' || block.type === 'image') visible = true;
      if (block.type === 'tool_use' && block.id) index.asked.set(block.id, summarise(block.input ?? {}) || (block.name ?? ''));
      if (block.type === 'tool_result' && block.tool_use_id) {
        failed ||= block.is_error === true;
        const asked = index.asked.get(block.tool_use_id);
        index.asked.delete(block.tool_use_id);
        for (const name of asked ? filesOf(record, block) : []) index.names.set(name, asked ?? '');
      }
      const touched = block.type === 'tool_use' ? block.input?.file_path : undefined;
      if (typeof touched === 'string' && index.touched.size < 400) index.touched.add(touched);
    }
    const text = parts.join('\n');
    if (!text && !visible) return;
    if (record.type === 'user' && text && !index.firstPrompt && !record.isCompactSummary) index.firstPrompt = text.slice(0, 300);
    if (record.type === 'user' && text && !record.isCompactSummary) {
      index.asks.push(index.offsets.length);
      index.said.push(text.slice(0, 240).replace(/\s+/g, ' ').trim().slice(0, 160));
    }
    if (failed) index.failures.push(index.offsets.length);
    index.times.push(time);
    add(text, offset, line.length);
  };

  try {
    const stream = fs.createReadStream(file, { start: index.size, highWaterMark: 4 << 20 });
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const buffer: Buffer = carried ? Buffer.concat([carried, chunk]) : chunk;
      let start = 0;
      for (let end = buffer.indexOf(NEWLINE); end >= 0; end = buffer.indexOf(NEWLINE, start)) {
        readLine(buffer.subarray(start, end), position);
        position += end - start + 1;
        start = end + 1;
      }
      index.mark = (index.mark + buffer.toString('latin1', Math.max(0, start - MARK), start)).slice(-MARK);
      carried = start < buffer.length ? buffer.subarray(start) : null;
    }
  } finally {
    // An unfinished last line is left for next time: Claude Code may be mid-write. So is what follows when reading breaks off.
    index.text += pieces.join('');
    index.size = position;
  }
  return index;
}

/** The files a step's result went to, without their extension. */
function filesOf(record: RawRecord, block: RawBlock): string[] {
  const { backgroundTaskId, agentId } = typeof record.toolUseResult === 'object' && record.toolUseResult ? record.toolUseResult : {};
  const text = partsOf(block).find((one) => one.text)?.text ?? '';
  const saved = /[\\/]tool-results[\\/]([\w.-]+?)\.\w+(?=[\s"')]|$)/.exec(text.slice(0, 1000))?.[1];
  return [backgroundTaskId, agentId, saved].filter((one): one is string => typeof one === 'string');
}

/** What the person wrote, in order. */
export function asksIn(index: TranscriptIndex): Ask[] {
  let failure = 0;
  return index.asks.map((at, i) => {
    const next = index.asks[i + 1] ?? Infinity;
    let failed = 0;
    for (; (index.failures[failure] ?? Infinity) < next; failure++) if ((index.failures[failure] ?? 0) >= at) failed++;
    return { at, time: index.times[at] ?? 0, text: index.said[i] ?? '', failed };
  });
}

/** The record that contains a position in the index text. */
export function recordAt(index: TranscriptIndex, position: number): number {
  let low = 0;
  let high = index.starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((index.starts[middle] ?? 0) <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

const LONGEST_RESULT = 20_000;
const shorten = (text: string): string =>
  text.length > LONGEST_RESULT ? `${text.slice(0, LONGEST_RESULT)}\n… ${(text.length - LONGEST_RESULT).toLocaleString('en')} more characters` : text;

/** Loads records `from` to `to` and joins them into the messages a person would see. `torn`: one is not where it was, so the file is being written anew and this has to be read again. */
export async function readMessages(file: string, index: TranscriptIndex, from: number, to: number, torn: () => void): Promise<Message[]> {
  const messages: Message[] = [];
  /** Steps without an answer so far, by id. */
  const waiting = new Map<string, Tool>();
  const furthest = Math.min(index.offsets.length, to + LOOK_AHEAD);
  // Many small reads, which a promise each would make several times slower. An open conversation asks for them every two seconds.
  const handle = fs.openSync(file, 'r');
  let rested = Date.now();
  try {
    for (let i = from; i < to || (i < furthest && waiting.size > 0); i++) {
      if (Date.now() - rested > 25) {
        await new Promise((resolve) => setImmediate(resolve)); // Others may be waiting for an answer.
        rested = Date.now();
      }
      const buffer = Buffer.alloc(index.lengths[i] ?? 0);
      fs.readSync(handle, buffer, 0, buffer.length, index.offsets[i] ?? 0);
      let record: RawRecord;
      try {
        record = JSON.parse(buffer.toString('utf8')) as RawRecord;
      } catch {
        torn();
        continue;
      }
      const raw = blocksOf(record.message?.content);
      for (const block of raw) if (block.type === 'tool_result') toAnswer(block, waiting);
      if (i >= to) continue;
      const blocks = raw.flatMap((block) => toBlock(block, record.type === 'user', waiting));
      if (!blocks.length) continue;
      const time = record.timestamp ? Date.parse(record.timestamp) : 0;
      const last = messages.at(-1);
      if (record.type === 'assistant' && last?.role === 'assistant') {
        last.blocks.push(...blocks);
      } else {
        const role = record.isCompactSummary ? 'summary' : isStop(record, raw) ? 'stop' : record.type === 'user' ? 'user' : 'assistant';
        messages.push({ id: record.uuid ?? String(i), at: i, role, time, blocks });
      }
    }
  } finally {
    fs.closeSync(handle);
  }
  return messages;
}

const partsOf = ({ content }: RawBlock): RawBlock[] => blocksOf(content);

/** The result belongs under the step that asked for it, not in a message of its own. */
function toAnswer(block: RawBlock, waiting: Map<string, Tool>): void {
  const tool = waiting.get(block.tool_use_id ?? '');
  if (!tool) return;
  waiting.delete(block.tool_use_id ?? '');
  tool.answered = true;
  tool.result = shorten(partsOf(block).map(asText).join('\n').replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/, '$1'));
  tool.failed = block.is_error === true;
}

/** Part of an answer as text. What is none is named, so that nobody takes it for missing. */
function asText(part: RawBlock): string {
  if (part.text !== undefined) return part.text;
  if (part.type === 'image') return toImage(part).length ? 'A picture, shown below' : 'A picture';
  if (part.type === 'document') return part.source?.media_type === 'application/pdf' ? 'A PDF' : 'A document';
  return part.tool_name ?? 'Something that can’t be shown here';
}

/** A command keeps its asterisks and underscores, which Markdown would take for its own. Without a language, so that searched words are still marked across it. */
function asCode(text: string): string {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)));
  return `${fence}\n${text}\n${fence}`;
}

function toBlock(block: RawBlock, fromUser: boolean, waiting: Map<string, Tool>): Block[] {
  if (block.type === 'text' && block.text) {
    const text = fromUser ? cleanPrompt(block.text.replace(/<bash-input>([\s\S]*?)<\/bash-input>/g, (_, command: string) => asCode(`! ${command.trim()}`))) : block.text;
    return text ? [{ type: 'text', text }] : [];
  }
  if (block.type === 'image') return toImage(block);
  if (block.type === 'tool_use') {
    const input = block.input ?? {};
    const tool: Tool = { type: 'tool', name: block.name ?? 'Tool', summary: summarise(input), fields: fieldsOf(input), result: '', answered: false, failed: false };
    if (block.id) waiting.set(block.id, tool);
    return [tool];
  }
  if (block.type === 'tool_result') return partsOf(block).filter((part) => part.type === 'image').flatMap(toImage);
  return [];
}

function toImage(block: RawBlock): Block[] {
  const { source } = block;
  if (source?.type !== 'base64' || !source.data || !/^image\/(png|jpeg|gif|webp)$/.test(source.media_type ?? '')) return [];
  return [{ type: 'image', media: source.media_type ?? '', data: source.data }];
}

function summarise(input: Record<string, unknown>): string {
  const questions = Array.isArray(input.questions) ? (input.questions as { question?: unknown }[]).map((one) => one?.question).filter((one) => typeof one === 'string') : [];
  if (questions.length) return questions.join(' ').slice(0, 160);
  for (const key of ['subject', 'description', 'file_path', 'path', 'pattern', 'query', 'url', 'command', 'prompt', 'skill']) {
    const value = input[key];
    if (typeof value === 'string' && value) return value.split('\n')[0]?.slice(0, 160) ?? '';
  }
  return '';
}

/** A list or a group of values as lines a person can read. */
const plain = (value: unknown, by = ''): string =>
  Array.isArray(value) ? value.map((one) => `\n${by}- ${plain(one, `${by}  `).trimStart()}`).join('')
  : value && typeof value === 'object' ? Object.entries(value).map(([key, one]) => `\n${by}${key}: ${plain(one, `${by}  `)}`).join('')
  : String(value).replaceAll('\n', `\n${by}`);
const fieldsOf = (input: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(input).map(([key, value]) => [key, shorten(plain(value))]));

/** A conversation as Markdown, for "Save as Markdown". */
export function toMarkdown(title: string, messages: Message[]): string {
  const parts = [`# ${title}`];
  /** Pictures right after a step are what the step looked at, and nothing the person sent. */
  let seen = false;
  for (const [i, message] of messages.entries()) {
    seen = message.role === 'user' && message.blocks.every((one) => one.type === 'image') && (seen || messages[i - 1]?.blocks.at(-1)?.type === 'tool');
    if (message.role === 'stop') {
      parts.push('*You stopped Claude here.*');
      continue;
    }
    if (!seen) parts.push(`## ${message.role === 'user' ? 'You' : message.role === 'summary' ? 'Summary of earlier messages' : 'Claude'}`);
    for (const block of message.blocks) {
      if (block.type === 'text') parts.push(block.text);
      else if (block.type === 'image') parts.push('*(image)*');
      else parts.push(`- ${block.name}${block.summary ? `: ${block.summary}` : ''}`);
    }
  }
  return `${parts.join('\n\n')}\n`;
}
