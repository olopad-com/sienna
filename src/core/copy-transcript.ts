/** Copying a conversation under a new id, so that two of them never write to the same file. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';
import { makeFolder, type Seen } from './files.ts';

/**
 * Only the record's own session id is changed; the words of the conversation
 * are left alone. The link to a claude.ai session is dropped, or two
 * conversations would report to the same one.
 */
export async function copyTranscript(from: string, to: string, oldId: string, newId: string, seen?: Seen): Promise<void> {
  await makeFolder(path.dirname(to));
  await writeTranscript(fs.createReadStream(from), to, oldId, newId, seen);
  const stat = await fsp.stat(from);
  await fsp.utimes(to, stat.atime, stat.mtime);
}

/** Splits at line feeds only. Node's own `readline` also splits at U+2028, which JSON allows inside a text. */
async function* linesOf(source: AsyncIterable<Buffer>, seen?: Seen): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let waiting: string[] = [];
  for await (const chunk of source) {
    seen?.(chunk.length);
    const parts = decoder.write(chunk).split('\n');
    for (const part of parts.slice(0, -1)) {
      yield waiting.join('') + part;
      waiting = [];
    }
    waiting.push(parts.at(-1) ?? '');
  }
  const last = waiting.join('') + decoder.end();
  if (last) yield last;
}

/** The lines of a conversation as they read under another id. */
async function* underId(source: AsyncIterable<Buffer>, oldId: string, newId: string, seen?: Seen): AsyncGenerator<string> {
  const old = `"sessionId":"${oldId}"`;
  const next = `"sessionId":"${newId}"`;
  for await (const line of linesOf(source, seen)) if (!line.startsWith('{"type":"bridge-session"')) yield `${line.replaceAll(old, next)}\n`;
}

export async function writeTranscript(input: NodeJS.ReadableStream, to: string, oldId: string, newId: string, seen?: Seen): Promise<void> {
  await pipeline(input, (source: AsyncIterable<Buffer>) => underId(source, oldId, newId, seen), fs.createWriteStream(to, { mode: 0o600 }));
}

/** Whether a copy made earlier still has every word of the conversation, whatever was added to the copy since. */
export async function hasAllOf(from: string, copy: string, oldId: string, newId: string): Promise<boolean> {
  // Either may fail before anyone reads from it. Whoever does then hears of it.
  const files = [from, copy].map((one) => fs.createReadStream(one).on('error', () => undefined)) as [fs.ReadStream, fs.ReadStream];
  const there = underId(files[1], newId, newId);
  try {
    for await (const line of underId(files[0], oldId, newId)) if ((await there.next()).value !== line) return false;
    return true;
  } finally {
    for (const one of files) one.destroy();
  }
}
