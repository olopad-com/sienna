/** Copying a conversation under a new id, so that two of them never write to the same file. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';

/**
 * Only the record's own session id is changed; the words of the conversation
 * are left alone. The link to a claude.ai session is dropped, or two
 * conversations would report to the same one.
 */
export async function copyTranscript(from: string, to: string, oldId: string, newId: string): Promise<void> {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await writeTranscript(fs.createReadStream(from), to, oldId, newId);
  const stat = await fsp.stat(from);
  await fsp.utimes(to, stat.atime, stat.mtime);
}

/** Splits at line feeds only. Node's own `readline` also splits at U+2028, which JSON allows inside a text. */
async function* linesOf(source: AsyncIterable<Buffer>): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let waiting: string[] = [];
  for await (const chunk of source) {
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

export async function writeTranscript(input: NodeJS.ReadableStream, to: string, oldId: string, newId: string): Promise<void> {
  const old = `"sessionId":"${oldId}"`;
  const next = `"sessionId":"${newId}"`;
  await pipeline(
    input,
    async function* (source: AsyncIterable<Buffer>) {
      for await (const line of linesOf(source)) if (!line.startsWith('{"type":"bridge-session"')) yield `${line.replaceAll(old, next)}\n`;
    },
    fs.createWriteStream(to, { mode: 0o600 }),
  );
}
