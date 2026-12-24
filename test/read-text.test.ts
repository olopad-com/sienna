import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { follow, readText } from '../src/core/read-text.ts';
import type { TextPart } from '../src/core/types.ts';

const SMALL = { whole: 400, part: 200 };

async function fileWith(t: TestContext, content: string | Buffer): Promise<string> {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-text-'));
  t.after(() => fsp.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'a.log');
  await fsp.writeFile(file, content);
  return file;
}
const part = async (...args: Parameters<typeof readText>): Promise<TextPart> => {
  const read = await readText(...args);
  assert.ok(read);
  return read;
};

test('a small file comes whole, a large one by lines from either end', async (t) => {
  const small = await fileWith(t, 'one\ntwo');
  assert.deepEqual([(await part(small)).text, (await part(small, 'end')).text], ['one\ntwo', 'one\ntwo']);

  const lines = Array.from({ length: 100 }, (_, i) => `line ${i} — è 日本 🌊\n`);
  const file = await fileWith(t, lines.join(''));
  const first = await part(file, 'start', undefined, SMALL);
  assert.ok(first.text.startsWith('line 0 ') && first.text.endsWith('\n') && first.to < first.size);
  const last = await part(file, 'end', undefined, SMALL);
  assert.ok(last.text.endsWith('line 99 — è 日本 🌊\n'));
  assert.equal(lines.slice(last.linesBefore ?? -1).join(''), last.text, 'it knows how many lines come before');

  // Walking the file both ways gives every line exactly once.
  let forward = first;
  let text = first.text;
  while (forward.to < forward.size) text += (forward = await part(file, { after: forward.to }, forward.encoding, SMALL)).text;
  assert.equal(text, lines.join(''));
  let back = last;
  text = last.text;
  while (back.from > 0) text = (back = await part(file, { before: back.from }, back.encoding, SMALL)).text + text;
  assert.equal(text, lines.join(''));
});

test('one endless line is cut between characters, never inside one', async (t) => {
  const content = '🌊è'.repeat(300);
  const file = await fileWith(t, content);
  let now = await part(file, 'start', undefined, { whole: 100, part: 101 });
  let text = now.text;
  while (now.to < now.size) text += (now = await part(file, { after: now.to }, now.encoding, { whole: 100, part: 101 })).text;
  assert.equal(text, content);
  const end = await part(file, 'end', undefined, { whole: 100, part: 101 });
  assert.ok(content.endsWith(end.text) && end.text.length > 20);
  assert.ok(!end.text.includes('�'));
});

test('knows the encodings Windows writes, and what is not text', async (t) => {
  const wide = await fileWith(t, Buffer.from('\ufeffuno\r\ndue 🌊\r\n', 'utf16le'));
  assert.deepEqual([(await part(wide)).text, (await part(wide)).encoding], ['uno\r\ndue 🌊\r\n', 'utf-16le']);
  const old = await fileWith(t, Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  assert.deepEqual([(await part(old)).text, (await part(old)).encoding], ['café\n', 'windows-1252']);
  assert.equal(await readText(await fileWith(t, Buffer.from([1, 0, 2, 3]))), null);
  assert.equal((await part(await fileWith(t, ''))).text, '');
});

test('damage in one place does not spoil the letters everywhere else', async (t) => {
  const good = 'é café — naïve\n'.repeat(50);
  const cut = await part(await fileWith(t, Buffer.from(good).subarray(1)));
  assert.deepEqual([cut.encoding, cut.text], ['utf-8', `\ufffd${good.slice(1)}`], 'begins inside a character, as after `tail -c`');
  const later = `${'A plain line\n'.repeat(700)}Größe — naïve café\n`;
  for (const rest of [Buffer.from('é started\n').subarray(1), Buffer.from('🌊 started\n').subarray(2)]) {
    const log = await part(await fileWith(t, Buffer.concat([rest, Buffer.from(later)])));
    assert.equal(log.encoding, 'utf-8', 'also when the first letters after it are all plain');
    assert.ok(log.text.endsWith(later));
  }
  const quote = await part(await fileWith(t, Buffer.from([0x93, 0x48, 0x69, 0x94, 0x0a])));
  assert.deepEqual([quote.encoding, quote.text], ['windows-1252', '“Hi”\n']);
  // The only odd letter is the first: a sign in a short file, and the rest of a letter in a log that goes on.
  for (const words of ['£5 each', '• one\r\n- two', '“Hello', '© 2024 Anna']) {
    const bytes = Buffer.from([...words].map((one) => ({ '•': 0x95, '“': 0x93 })[one] ?? one.charCodeAt(0)));
    assert.equal((await part(await fileWith(t, bytes))).text, words);
  }
  const long = await part(await fileWith(t, Buffer.concat([Buffer.from('é').subarray(1), Buffer.from('plain words\n'.repeat(900)), Buffer.from('café\n')])));
  assert.deepEqual([long.encoding, long.text.slice(-5)], ['utf-8', 'café\n']);
  const stray = await part(await fileWith(t, Buffer.concat([Buffer.from(good), Buffer.from([0xff]), Buffer.from(good)])));
  assert.deepEqual([stray.encoding, stray.text], ['utf-8', `${good}\ufffd${good}`]);
  const old = await part(await fileWith(t, Buffer.from(good.replaceAll('—', '-'), 'latin1')));
  assert.deepEqual([old.encoding, old.text], ['windows-1252', good.replaceAll('—', '-')]);
});

test('a log that begins with a hole, because it was emptied while its program wrote on', async (t) => {
  const said = 'Größe 12\nfertig\n';
  for (const hole of [1, 300, 7995, 20_000]) {
    const file = await fileWith(t, Buffer.concat([Buffer.alloc(hole), Buffer.from(said)]));
    const read = await part(file, 'end');
    assert.deepEqual([read.text, read.encoding, read.from, read.to, read.linesBefore], [said, 'utf-8', 0, read.size, 0], `a hole of ${hole}`);
  }
  const long = await fileWith(t, Buffer.concat([Buffer.alloc(300), Buffer.from('é — '.repeat(5000))]));
  assert.equal((await part(long)).encoding, 'utf-8', 'its last bytes begin inside a character');
  for (const other of [Buffer.alloc(20_000), Buffer.concat([Buffer.alloc(3), Buffer.from(' ftypisom'), Buffer.alloc(2), Buffer.from('x'.repeat(9000))]), Buffer.concat([Buffer.alloc(9000), Buffer.from([1, 0, 2])])]) assert.equal(await readText(await fileWith(t, other)), null);
});

test('follows a file: more at the end, written anew, or gone', async (t) => {
  const file = await fileWith(t, 'start\n');
  let known = await part(file, 'end');
  assert.deepEqual(await follow(file, known), { state: 'same' });

  // A character that arrives in two halves is shown once it is whole.
  const wave = Buffer.from('🌊\n');
  await fsp.appendFile(file, Buffer.concat([Buffer.from('more '), wave.subarray(0, 2)]));
  const { size, mtimeMs: modified } = await fsp.stat(file);
  assert.deepEqual(await follow(file, known, 'look'), { state: 'there', size, modified });
  let next = await follow(file, known);
  assert.ok(next.state === 'more');
  assert.equal(next.part.text, 'more ');
  known = next.part;
  assert.deepEqual(await follow(file, known), { state: 'same' });
  await fsp.appendFile(file, wave.subarray(2));
  next = await follow(file, known);
  assert.ok(next.state === 'more');
  assert.equal(next.part.text, '🌊\n');
  known = next.part;

  await fsp.writeFile(file, 'x\n');
  assert.deepEqual(await follow(file, known), { state: 'new' }, 'shorter than before');
  known = await part(file);
  await fsp.appendFile(file, 'y\n');
  const look = await follow(file, known, 'look');
  assert.ok(look.state === 'there' && look.size === 4, 'a look says how long it is and reads nothing');
  await fsp.writeFile(file, 'something else that is longer\n');
  assert.deepEqual(await follow(file, known), { state: 'new' }, 'longer, but not a continuation');
  assert.deepEqual(await follow(file, known, 'look'), { state: 'new' });
  known = await part(file);
  await fsp.writeFile(file, `one ${'and the same\n'.repeat(20)}`);
  known = await part(file);
  await fsp.writeFile(file, `two ${'and the same\n'.repeat(21)}`);
  assert.deepEqual(await follow(file, known), { state: 'new' }, 'longer, and changed further up');
  await fsp.writeFile(file, 'something else that is longer\n');
  known = await part(file);
  await fsp.writeFile(file, 'something else that is longer!'.slice(0, known.size));
  await fsp.utimes(file, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(await follow(file, known), { state: 'new' }, 'same length, written again');
  known = await part(file);
  await fsp.writeFile(`${file}.new`, `${known.text}and more\n`);
  await fsp.rename(`${file}.new`, file);
  assert.deepEqual(await follow(file, known), { state: 'new' }, 'another file took its place');
  await fsp.rm(file);
  assert.deepEqual(await follow(file, known), { state: 'gone' });
});

test('goes on with a file that stopped growing before all of it was read', async (t) => {
  const file = await fileWith(t, 'start\n');
  let known = await part(file, 'end');
  const all = 'one more line, which is of a certain length\n'.repeat(120_000);
  await fsp.appendFile(file, `${all}é`);
  let text = '';
  for (let looks = 0; looks < 4; looks++) {
    const next = await follow(file, known);
    if (next.state === 'same') break;
    assert.ok(next.state === 'more');
    text += next.part.text;
    known = next.part;
  }
  assert.equal(text, `${all}é`);
  assert.deepEqual(await follow(file, known), { state: 'same' });
});

test('an empty file says what it is written in when the first of it comes', async (t) => {
  const file = await fileWith(t, '');
  const known = await part(file, 'end');
  await fsp.appendFile(file, Buffer.from('\ufeffGröße 12\r\n', 'utf16le'));
  const next = await follow(file, known);
  assert.ok(next.state === 'more');
  assert.deepEqual([next.part.text, next.part.encoding], ['Größe 12\r\n', 'utf-16le']);
  await fsp.appendFile(file, Buffer.from('fertig\r\n', 'utf16le'));
  const more = await follow(file, next.part);
  assert.equal(more.state === 'more' && more.part.text, 'fertig\r\n');
  const other = await fileWith(t, '');
  const nothing = await part(other);
  await fsp.appendFile(other, Buffer.from([1, 0, 2, 3]));
  assert.deepEqual(await follow(other, nothing), { state: 'new' }, 'not text after all');
});

test('a large file opens at its end at once', async (t) => {
  const file = await fileWith(t, '');
  const block = `${'2026-03-13 13:58:02 INFO  tide 5.41 m at the harbour office\n'.repeat(18_000)}`;
  const handle = await fsp.open(file, 'a');
  for (let i = 0; i < 100; i++) await handle.write(block);
  await handle.close();
  const started = performance.now();
  const end = await part(file, 'end');
  const took = performance.now() - started;
  assert.equal((end.linesBefore ?? 0) + end.text.split('\n').length - 1, 1_800_000);
  assert.ok(took < 3000, `${Math.round(end.size / 1e6)} MB took ${Math.round(took)} ms`);
});
