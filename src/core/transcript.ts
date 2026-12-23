/**
 * Reading Claude Code's transcripts: one JSON record per line, up to hundreds
 * of megabytes, most of it bookkeeping. One pass finds the records a person
 * would recognise as the conversation, keeps their text for searching, and
 * remembers where each one is so the reader can load a few at a time.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Block, Message } from './types.ts';

export interface TranscriptIndex {
  /** Bytes read so far. Transcripts only grow, so a longer file is read on from here. */
  size: number;
  offsets: number[];
  lengths: number[];
  /** Readable text of every record, joined; `starts[i]` is where record i begins. */
  text: string;
  starts: number[];
  customTitle: string;
  aiTitle: string;
  firstPrompt: string;
  started: number;
  lastTime: number;
  /** Working folders seen, first one first. */
  folders: string[];
  /** Files Claude opened or wrote, used to recognise a project that moved. */
  touched: Set<string>;
}

const NEWLINE = 10;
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
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  aiTitle?: string;
  customTitle?: string;
  message?: { id?: string; content?: string | RawBlock[] };
}

interface RawBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string | RawBlock[];
  is_error?: boolean;
  source?: { type?: string; media_type?: string; data?: string };
}

export const emptyIndex = (): TranscriptIndex => ({
  size: 0, offsets: [], lengths: [], text: '', starts: [], customTitle: '', aiTitle: '', firstPrompt: '',
  started: 0, lastTime: 0, folders: [], touched: new Set(),
});

/** Wrappers Claude Code adds around what the person typed. */
export function cleanPrompt(text: string): string {
  const command = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(text)?.[1];
  const argument = /<command-args>\s*([^<]*?)\s*<\/command-args>/.exec(text)?.[1];
  if (command) return `${command} ${argument ?? ''}`.trim();
  return text
    .replace(/<(system-reminder|ide_opened_file|ide_selection|ide_diagnostics|local-command-[a-z]+|command-[a-z]+|task-notification|browser_instruction)>[\s\S]*?<\/\1>/g, '')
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
    const time = record.timestamp ? Date.parse(record.timestamp) : 0;
    if (time) {
      index.started ||= time;
      index.lastTime = time;
    }
    if (record.isSidechain || record.isMeta) return;
    const content = record.message?.content;
    const blocks: RawBlock[] = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
    const parts: string[] = [];
    let visible = false;
    for (const block of blocks) {
      if (block.type === 'text' && block.text) {
        const text = record.type === 'user' ? cleanPrompt(block.text) : block.text;
        if (text) parts.push(text);
      } else if (block.type === 'tool_use' || block.type === 'tool_result' || block.type === 'image') visible = true;
      const touched = block.type === 'tool_use' ? block.input?.file_path : undefined;
      if (typeof touched === 'string' && index.touched.size < 400) index.touched.add(touched);
    }
    const text = parts.join('\n');
    if (!text && !visible) return;
    if (record.type === 'user' && text && !index.firstPrompt && !record.isCompactSummary) index.firstPrompt = text.slice(0, 300);
    add(text, offset, line.length);
  };

  const stream = fs.createReadStream(file, { start: index.size, highWaterMark: 4 << 20 });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const buffer: Buffer = carried ? Buffer.concat([carried, chunk]) : chunk;
    let start = 0;
    for (let end = buffer.indexOf(NEWLINE); end >= 0; end = buffer.indexOf(NEWLINE, start)) {
      readLine(buffer.subarray(start, end), position);
      position += end - start + 1;
      start = end + 1;
    }
    carried = start < buffer.length ? buffer.subarray(start) : null;
  }
  // An unfinished last line is left for next time: Claude Code may be mid-write.
  index.text += pieces.join('');
  index.size = position;
  return index;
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

/** Loads records `from` to `to` and joins them into the messages a person would see. */
export async function readMessages(file: string, index: TranscriptIndex, from: number, to: number): Promise<Message[]> {
  const messages: Message[] = [];
  const tools = new Map<string, Extract<Block, { type: 'tool' }>>();
  const handle = await fsp.open(file);
  try {
    for (let i = from; i < to; i++) {
      const buffer = Buffer.alloc(index.lengths[i] ?? 0);
      await handle.read(buffer, 0, buffer.length, index.offsets[i] ?? 0);
      let record: RawRecord;
      try {
        record = JSON.parse(buffer.toString('utf8')) as RawRecord;
      } catch {
        continue;
      }
      const content = record.message?.content;
      const raw: RawBlock[] = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
      const blocks = raw.flatMap((block) => toBlock(block, record.type === 'user', tools));
      if (!blocks.length) continue;
      const time = record.timestamp ? Date.parse(record.timestamp) : 0;
      const last = messages.at(-1);
      if (record.type === 'assistant' && last?.role === 'assistant') {
        last.blocks.push(...blocks);
      } else {
        const role = record.isCompactSummary ? 'summary' : record.type === 'user' ? 'user' : 'assistant';
        messages.push({ id: record.uuid ?? String(i), role, time, blocks });
      }
    }
  } finally {
    await handle.close();
  }
  return messages;
}

function toBlock(block: RawBlock, fromUser: boolean, tools: Map<string, Extract<Block, { type: 'tool' }>>): Block[] {
  if (block.type === 'text' && block.text) {
    const text = fromUser ? cleanPrompt(block.text) : block.text;
    return text ? [{ type: 'text', text }] : [];
  }
  if (block.type === 'image') return toImage(block);
  if (block.type === 'tool_use') {
    const input = block.input ?? {};
    const tool: Extract<Block, { type: 'tool' }> = {
      type: 'tool', name: block.name ?? 'Tool', summary: summarise(input), input: shorten(describe(input)), result: '', failed: false,
    };
    if (block.id) tools.set(block.id, tool);
    return [tool];
  }
  if (block.type === 'tool_result') {
    // The result belongs under the step that asked for it, not in a message of its own.
    const tool = tools.get(block.tool_use_id ?? '');
    const parts: RawBlock[] = typeof block.content === 'string' ? [{ type: 'text', text: block.content }] : (block.content ?? []);
    if (tool) {
      tool.result = shorten(parts.flatMap((part) => part.text ?? []).join('\n'));
      tool.failed = block.is_error === true;
    }
    return parts.filter((part) => part.type === 'image').flatMap(toImage);
  }
  return [];
}

function toImage(block: RawBlock): Block[] {
  const { source } = block;
  if (source?.type !== 'base64' || !source.data || !/^image\/(png|jpeg|gif|webp)$/.test(source.media_type ?? '')) return [];
  return [{ type: 'image', media: source.media_type ?? '', data: source.data }];
}

function summarise(input: Record<string, unknown>): string {
  for (const key of ['description', 'file_path', 'path', 'pattern', 'query', 'url', 'command', 'prompt', 'skill']) {
    const value = input[key];
    if (typeof value === 'string' && value) return value.split('\n')[0]?.slice(0, 160) ?? '';
  }
  return '';
}

function describe(input: Record<string, unknown>): string {
  const only = Object.keys(input).length <= 2 && typeof input.command === 'string' ? input.command : null;
  return only ?? Object.entries(input).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`).join('\n');
}

/** A conversation as Markdown, for "Save as Markdown". */
export function toMarkdown(title: string, messages: Message[]): string {
  const parts = [`# ${title}`];
  for (const message of messages) {
    parts.push(`## ${message.role === 'user' ? 'You' : message.role === 'summary' ? 'Summary of earlier messages' : 'Claude'}`);
    for (const block of message.blocks) {
      if (block.type === 'text') parts.push(block.text);
      else if (block.type === 'image') parts.push('*(image)*');
      else parts.push(`- ${block.name}${block.summary ? `: ${block.summary}` : ''}`);
    }
  }
  return `${parts.join('\n\n')}\n`;
}
