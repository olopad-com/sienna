/**
 * Reading text files of any size, a part at a time, and following one that is
 * still being written. Nothing is kept between calls: whoever reads says how
 * far it got, so a reader that goes away leaves nothing behind.
 */
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import type { Encoding, Followed, TextPart } from './types.ts';

/** Up to here a file comes in one piece. */
const WHOLE = 4 << 20;
const PART = 2 << 20;
const HEAD = 8000;
const MARK = 64;
/** Up to here all that was read is compared with the file again, and not only its last bytes. */
const COMPARED = 1 << 20;
const NEWLINE = 10;

export type From = 'start' | 'end' | { before: number } | { after: number };
export type Known = Pick<TextPart, 'to' | 'size' | 'modified' | 'id' | 'mark' | 'encoding'>;

/** Null when it is not text. */
export async function readText(file: string, from: From = 'start', known?: Encoding, sizes = { whole: WHOLE, part: PART }): Promise<TextPart | null> {
  const handle = await fsp.open(file);
  try {
    return await readPart(handle, from, known, sizes);
  } finally {
    await handle.close();
  }
}

async function readPart(handle: Handle, from: From, known?: Encoding, sizes = { whole: WHOLE, part: PART }): Promise<TextPart | null> {
  const stat = await handle.stat();
  const { size } = stat;
  const encoding = known ?? (await guess(handle, size));
  if (!encoding) return null;
  const wide = encoding.startsWith('utf-16');

  let start = 0;
  let end = size;
  if (typeof from === 'object') {
    [start, end] = 'before' in from ? [Math.max(0, from.before - sizes.part), Math.min(size, from.before)] : [Math.min(size, from.after), Math.min(size, from.after + sizes.part)];
  } else if (size > sizes.whole) {
    [start, end] = from === 'start' ? [0, sizes.part] : [size - sizes.part, size];
  }
  if (wide) [start, end] = [start - (start % 2), end - (end % 2)];

  let bytes = await readAt(handle, start, end - start);
  end = start + bytes.length;
  // Going on from where the last part ended is always right; everywhere else a part begins with a whole line.
  if (start > 0 && !(typeof from === 'object' && 'after' in from)) {
    const skip = afterLine(bytes, encoding) ?? firstWhole(bytes, encoding);
    start += skip;
    bytes = bytes.subarray(skip);
  }
  const last = end < size && !(typeof from === 'object' && 'before' in from) ? lineEnd(bytes, encoding) : null;
  bytes = bytes.subarray(0, last ?? lastWhole(bytes, encoding));
  end = start + bytes.length;

  // The hole a log can begin with is not text, but its bytes count.
  return {
    text: new TextDecoder(encoding).decode(bytes).replace(/^\0+/, ''), from: start, to: end, size, modified: stat.mtimeMs, encoding,
    linesBefore: from === 'end' ? await countLines(handle, start, encoding) : from === 'start' ? 0 : null,
    id: `${stat.dev}:${stat.ino}`, mark: await markAt(handle, end, bytes),
  };
}

/** What happened to a file since `known` was read. Only a look reads nothing of what is new, however much it is. */
export async function follow(file: string, known: Known, only?: 'look'): Promise<Followed> {
  const handle = await fsp.open(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
  if (!handle) return { state: 'gone' };
  try {
    const { size, mtimeMs, dev, ino } = await handle.stat();
    if (`${dev}:${ino}` !== known.id || size < known.size) return { state: 'new' };
    if (only) return (await markAt(handle, known.to)) === known.mark ? { state: 'there', size, modified: mtimeMs } : { state: 'new' };
    if (size === known.size && mtimeMs !== known.modified) return { state: 'new' };
    // Less than a character is not worth coming for; anything more has not been read yet.
    if (size === known.size && known.to >= size - 3) return { state: 'same' };
    // What an empty file is written in shows when the first of it comes.
    const part = await readPart(handle, { after: known.to }, known.to ? known.encoding : undefined);
    // A longer file may be the old one with more at its end, or something else altogether, also since a moment ago.
    return part && (await markAt(handle, known.to)) === known.mark ? { state: 'more', part } : { state: 'new' };
  } finally {
    await handle.close();
  }
}

type Handle = Awaited<ReturnType<typeof fsp.open>>;

async function readAt(handle: Handle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(Math.max(0, length));
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await handle.read(buffer, done, buffer.length - done, position + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return buffer.subarray(0, done);
}

/** Tells later whether a file still says the same up to `end`. `read`: the last bytes before that, as they were when they were read. */
async function markAt(handle: Handle, end: number, read: Buffer = Buffer.alloc(0)): Promise<string> {
  const start = end <= COMPARED ? 0 : end - MARK;
  const before = await readAt(handle, start, end - read.length - start);
  return createHash('sha1').update(before).update(read.subarray(-(end - start) || read.length)).digest('base64');
}

async function guess(handle: Handle, size: number): Promise<Encoding | null> {
  const head = await readAt(handle, 0, Math.min(size, HEAD));
  // What PowerShell writes with `>`.
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  if (head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
  if (pastHole(head).includes(0)) return null;
  if (head[0] !== 0) return encodingOf(head);
  // A log that was emptied while its program wrote on where it had been. Its end says what it is.
  const tail = pastHole(await readAt(handle, Math.max(0, size - HEAD), Math.min(size, HEAD)));
  return !tail.length || tail.includes(0) ? null : encodingOf(tail.subarray(firstWhole(tail, 'utf-8')));
}
function pastHole(bytes: Buffer): Buffer {
  const at = bytes.findIndex((byte) => byte !== 0);
  return bytes.subarray(at < 0 ? bytes.length : at);
}
function encodingOf(bytes: Buffer): Encoding {
  const end = lastWhole(bytes, 'utf-8');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
    return 'utf-8';
  } catch {
    // Cut or damaged in one place, it is still what most of its letters say.
    const text = new TextDecoder().decode(bytes.subarray(firstWhole(bytes, 'utf-8'), end));
    const count = (sign: RegExp): number => text.match(sign)?.length ?? 0;
    const [good, bad] = [count(/[^\0-\x7f\ufffd]/gu), count(/\ufffd/g)];
    // Nothing but the first byte is odd: a letter cut in two in a log that goes on, and a sign such as £ or • in a file that is all here.
    return good >= bad && (good > 0 || bytes.length === HEAD) ? 'utf-8' : 'windows-1252';
  }
}

const unit = (encoding: Encoding): number => (encoding.startsWith('utf-16') ? 2 : 1);

/** Where the byte pair or byte of a line break is, searching on from `at`; -1 for none. */
function findBreak(bytes: Buffer, encoding: Encoding, at: number, back = false): number {
  if (unit(encoding) === 1) return back ? bytes.lastIndexOf(NEWLINE, at) : bytes.indexOf(NEWLINE, at);
  const low = encoding === 'utf-16le' ? 0 : 1;
  const step = back ? -2 : 2;
  for (let i = at - (at % 2); i >= 0 && i + 1 < bytes.length; i += step) if (bytes[i + low] === NEWLINE && bytes[i + 1 - low] === 0) return i;
  return -1;
}
const afterLine = (bytes: Buffer, encoding: Encoding): number | null => {
  const at = findBreak(bytes, encoding, 0);
  return at < 0 || at + unit(encoding) >= bytes.length ? null : at + unit(encoding);
};
const lineEnd = (bytes: Buffer, encoding: Encoding): number | null => {
  const at = findBreak(bytes, encoding, bytes.length - unit(encoding), true);
  return at < 0 ? null : at + unit(encoding);
};

const continues = (byte: number | undefined): boolean => byte !== undefined && (byte & 0xc0) === 0x80;
/** Bytes to leave out at the front, because they end a character that began earlier. */
function firstWhole(bytes: Buffer, encoding: Encoding): number {
  let skip = 0;
  if (encoding === 'utf-8') while (skip < 3 && continues(bytes[skip])) skip++;
  return skip;
}
/** Length without a character at the end that is not all there yet. */
function lastWhole(bytes: Buffer, encoding: Encoding): number {
  if (unit(encoding) === 2) {
    const even = bytes.length - (bytes.length % 2);
    const high = bytes[even - (encoding === 'utf-16le' ? 1 : 2)] ?? 0;
    return (high & 0xfc) === 0xd8 ? even - 2 : even;
  }
  if (encoding !== 'utf-8') return bytes.length;
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const byte = bytes[bytes.length - back] ?? 0;
    if (continues(byte)) continue;
    const needs = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return needs > back ? bytes.length - back : bytes.length;
  }
  return bytes.length;
}

async function countLines(handle: Handle, end: number, encoding: Encoding): Promise<number> {
  let lines = 0;
  for (let at = 0; at < end; at += PART) {
    const bytes = await readAt(handle, at, Math.min(PART, end - at));
    if (unit(encoding) === 1) {
      for (let i = bytes.indexOf(NEWLINE); i >= 0; i = bytes.indexOf(NEWLINE, i + 1)) lines++;
    } else {
      for (let i = findBreak(bytes, encoding, 0); i >= 0; i = findBreak(bytes, encoding, i + 2)) lines++;
    }
  }
  return lines;
}
