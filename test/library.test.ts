import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { mock, test, type TestContext } from 'node:test';
import { bench, openLibrary } from './help.ts';
import { suggestFolders } from '../src/core/find-folder.ts';
import { folderName } from '../src/core/paths.ts';
import { Search } from '../src/core/search.ts';
import { emptyIndex, readOn, toMarkdown } from '../src/core/transcript.ts';

test('finds projects, missing folders and shared memory', async (t) => {
  const { library, code } = await bench(t);
  const tide = library.project(folderName(code('tide-clock')));
  assert.equal(tide.folder, code('tide-clock'));
  assert.equal(tide.folderState, 'missing');
  assert.deepEqual([tide.notes, tide.conversations, tide.files], [7, 3, 38]);
  const notes = library.project(folderName(code('field-notes')));
  assert.equal(notes.memoryLink?.projectId, folderName(code('field-app')));
  assert.deepEqual(library.project(folderName(code('field-app'))).sharedWith, [notes.id]);
});

test('suggests where a renamed project went, by the files Claude worked on', async (t) => {
  const { library, code } = await bench(t);
  const [best] = await library.suggest(folderName(code('tide-clock')));
  assert.deepEqual(best, { folder: code('harbour-clock'), found: 3, checked: 3 });
});

test('reads titles, notes and both scratchpad layouts', async (t) => {
  const { library, code } = await bench(t);
  const [first] = library.conversations(folderName(code('tide-clock')));
  assert.equal(first?.title, 'Fix the spring tide drift');
  const [index, note] = library.notes(folderName(code('tide-clock')));
  assert.equal(index?.type, 'index');
  assert.deepEqual([note?.title, note?.type], ['Tide tables come from the harbour office', 'project']);
  assert.equal((await library.files(folderName(code('harbour-map')))).length, 3, 'the short layout is found from the session id');
  const bundle = (await library.files(folderName(code('tide-clock')))).find((one) => one.bundle);
  assert.equal(bundle?.file, 'check/node_modules');
});

test('joins steps with their results, and reads on as a transcript grows', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const session = library.conversations(id)[0]!;
  const before = await library.transcript(id, session.sessionId);
  assert.deepEqual(before.messages.map((one) => one.role), ['user', 'assistant', 'user', 'assistant']);
  const steps = before.messages[1]!.blocks.filter((one) => one.type === 'tool');
  assert.deepEqual(steps.map((one) => [one.name, one.result.split('\n').length]), [['Read', 3], ['Bash', 2]]);

  const line = JSON.stringify({ type: 'user', message: { role: 'user', content: 'One more thing about seagulls' }, uuid: 'x', sessionId: session.sessionId, timestamp: '2026-03-14T10:00:00Z' });
  await fsp.appendFile(session.path, `${line}\n{"type":"user","message":{"content":"half a li`);
  await library.scan();
  const after = await library.transcript(id, session.sessionId);
  assert.equal(after.total, before.total + 1, 'the unfinished line waits');
  assert.equal(after.messages.at(-1)?.blocks[0]?.type, 'text');
});

test('reading that breaks off goes on where it stopped', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const session = library.conversations(id)[0]!;
  const whole = await library.transcript(id, session.sessionId);
  const lines = (await fsp.readFile(session.path, 'utf8')).split('\n');
  const half = Buffer.byteLength(lines.slice(0, Math.ceil(lines.length / 2)).join('\n')) + 5;

  const index = emptyIndex();
  const mocked = mock.method(fs, 'createReadStream', () => Readable.from((async function* () {
    yield (await fsp.readFile(session.path)).subarray(0, half);
    throw new Error('EIO');
  })()) as unknown as fs.ReadStream);
  await assert.rejects(readOn(session.path, index), /EIO/);
  mocked.mock.restore();
  assert.ok(index.offsets.length > 0 && index.size <= half);
  await readOn(session.path, index);
  assert.equal(index.offsets.length, whole.total);
  assert.deepEqual(index, await readOn(session.path, emptyIndex()));
});

test('remembers what it read, not what has taken its place meanwhile', async (t) => {
  const { library, code } = await bench(t);
  const { path: file } = library.conversations(folderName(code('tide-clock')))[0]!;
  const was = await fsp.readFile(file, 'latin1');
  const mocked = mock.method(fs, 'createReadStream', () => Readable.from((async function* () {
    yield Buffer.from(was.slice(0, 900), 'latin1');
    yield Buffer.from(was.slice(900), 'latin1');
    await fsp.writeFile(file, `{"type":"system"}\n${was}`, 'latin1'); // Written anew, and longer, while it was read.
  })()) as unknown as fs.ReadStream);
  const index = await readOn(file, emptyIndex());
  mocked.mock.restore();
  assert.equal(index.mark, was.slice(0, index.size).slice(-512));
});

test('a record of a shape nobody knows stops nothing', async (t) => {
  const odd = [[null], [5, 'words', { text: 'without a type' }, { type: 'text', text: 7 }], { type: 'text' }, 12];
  const read = await written(t, ({ you, say, ask, got, raw }) => {
    you('Before');
    for (const content of odd) raw(content);
    got('nobody', [null, { type: 'image' }]);
    for (const [i, content] of [{ rows: [1, 2] }, 12, [null], [{ type: 'text', text: 7 }]].entries()) {
      ask(`odd${i}`, 'Bash', { command: 'ls' });
      got(`odd${i}`, content);
    }
    say('After');
  });
  const { messages, steps } = await read(0, 99);
  assert.deepEqual(messages.flatMap((one) => one.blocks).filter((one) => one.type === 'text').map((one) => one.text), ['Before', 'After']);
  assert.equal(steps.length, 4);
});

test('an interruption and a command typed with "!" are told as what they are', async (t) => {
  const read = await written(t, ({ you, say, ask, got }) => {
    you('<bash-input>ls src/*/test/* && echo `date` __init__</bash-input>');
    you('<bash-stdout>plan.txt</bash-stdout><bash-stderr></bash-stderr>');
    ask('a', 'Edit', { file_path: '/a/b.ts', old_string: 'x', new_string: 'y' });
    got('a', '<tool_use_error>File has not been read yet</tool_use_error>', true);
    you('[Request interrupted by user for tool use]');
    you('Read it first');
    say('Yes');
  });
  const { messages, steps } = await read(0, 99);
  assert.deepEqual(messages.map((one) => one.role), ['user', 'assistant', 'stop', 'user', 'assistant']);
  assert.deepEqual(messages[0]!.blocks, [{ type: 'text', text: '```\n! ls src/*/test/* && echo `date` __init__\n```' }], 'Markdown leaves its signs alone');
  assert.equal(steps[0]?.result, 'File has not been read yet');
  assert.match(toMarkdown('x', messages), /\n\n\*You stopped Claude here\.\*\n\n## You\n/);
});

test('words sent together with an interruption are not lost, and what Claude looked at was not sent by the person', async (t) => {
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } };
  const read = await written(t, ({ you, say, ask, got, sent }) => {
    you('Look at both charts');
    ask('a', 'Read', { file_path: '/a/1.png' });
    ask('b', 'Read', { file_path: '/a/2.png' });
    got('a', [picture]);
    got('b', [picture]);
    say('The curve is steep.');
    sent([picture]);
    sent([{ type: 'text', text: '[Request interrupted by user]' }, { type: 'text', text: '<system-reminder>Be brief</system-reminder>' }]);
    sent([{ type: 'text', text: '[Request interrupted by user]' }, { type: 'text', text: 'The pelican can wait' }]);
  });
  const { messages } = await read(0, 99);
  assert.deepEqual(messages.slice(-2).map((one) => one.role), ['stop', 'user']);
  assert.match(toMarkdown('x', messages.slice(-1)), /The pelican can wait/);
  assert.deepEqual(toMarkdown('x', messages.slice(0, -2)).match(/^(## .*|\*\(image\)\*)$/gm), ['## You', '## Claude', '*(image)*', '*(image)*', '## Claude', '## You', '*(image)*']);
});

test('what a step was asked can be read by a person', async (t) => {
  const read = await written(t, ({ you, ask }) => {
    you('Go');
    ask('a', 'AskUserQuestion', { questions: [{ question: 'Which harbour?', options: [{ label: 'North', description: 'The old one' }, { label: 'South' }] }, { question: 'Since when?', options: [] }] });
    ask('b', 'TaskCreate', { subject: 'Draw the curves', description: 'Both of them' });
    ask('c', 'WebSearch', { query: 'tides', allowed_domains: ['example.org', 'example.com'], limit: 3 });
  });
  const { steps } = await read(0, 99);
  assert.deepEqual(steps.map((one) => one.summary), ['Which harbour? Since when?', 'Draw the curves', 'tides']);
  assert.equal(steps[0]?.fields.questions?.trim(), '- question: Which harbour?\n  options: \n    - label: North\n      description: The old one\n    - label: South\n- question: Since when?\n  options:');
  assert.deepEqual([steps[2]?.fields.allowed_domains?.trim(), steps[2]?.fields.limit], ['- example.org\n- example.com', '3']);
});

/** A conversation of its own, one record for each block, as Claude Code writes them. */
async function written(t: TestContext, records: (words: { you: (text: string) => void; say: (text: string) => void; ask: (id: string, name: string, input: object) => void; got: (id: string, content: unknown, failed?: boolean) => void; raw: (content: unknown) => void; sent: (content: unknown) => void }) => void) {
  const { library, data, code, look } = await bench(t);
  const lines: string[] = [];
  const add = (type: string, content: unknown): void => void lines.push(JSON.stringify({ type, uuid: `u${lines.length}`, timestamp: '2026-03-14T10:00:00Z', message: { role: type, content } }));
  records({
    you: (text) => add('user', text), say: (text) => add('assistant', [{ type: 'text', text }]), ask: (id, name, input) => add('assistant', [{ type: 'tool_use', id, name, input }]),
    raw: (content) => add('assistant', content), sent: (content) => add('user', content),
    got: (id, content, failed) => add('user', [{ type: 'tool_result', tool_use_id: id, content, ...(failed ? { is_error: true } : {}) }]),
  });
  const id = '22222222-2222-4333-8444-555555555555';
  await fsp.writeFile(path.join(data(code('harbour-map')), `${id}.jsonl`), `${lines.join('\n')}\n`);
  await look();
  return async (from: number, to: number) => {
    const { messages } = await library.transcript(folderName(code('harbour-map')), id, from, to);
    return { messages, steps: messages.flatMap((one) => one.blocks.filter((block) => block.type === 'tool')) };
  };
}

test('keeps what a step was asked and what came back as it was', async (t) => {
  const post = 'title: Hello\nauthor: Anna\ncontent: First words\nend: yes\n';
  const read = await written(t, ({ you, ask, got }) => {
    you('Go');
    ask('a', 'Write', { file_path: '/a/post.yaml', content: post });
    got('a', 'File created');
    ask('b', 'Bash', { command: 'npm run deploy', dangerouslyDisableSandbox: true });
    got('b', '');
    ask('c', 'Read', { file_path: '/a/shot.png' });
    got('c', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }]);
    ask('d', 'ToolSearch', { query: 'web', max_results: 5 });
    got('d', [{ type: 'tool_reference', tool_name: 'WebFetch' }, { type: 'tool_reference', tool_name: 'WebSearch' }]);
    ask('e', 'Read', { file_path: '/a/doc.pdf' });
    got('e', [{ type: 'text', text: 'Two pages' }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AA' } }]);
    ask('f', 'Edit', { file_path: '/a/b.ts', old_string: 'x'.repeat(30_000), new_string: 'short' });
  });
  const { steps, messages } = await read(0, 99);
  assert.deepEqual(steps[0]?.fields, { file_path: '/a/post.yaml', content: post });
  assert.deepEqual(steps[1]?.fields, { command: 'npm run deploy', dangerouslyDisableSandbox: 'true' });
  assert.deepEqual(steps.map((one) => one.result), ['File created', '', 'A picture, shown below', 'WebFetch\nWebSearch', 'Two pages\nA PDF', '']);
  assert.deepEqual(steps.map((one) => one.answered), [true, true, true, true, true, false]);
  assert.equal(messages.flatMap((one) => one.blocks).filter((one) => one.type === 'image').length, 1);
  assert.match(steps[5]?.fields.old_string ?? '', /^x{20000}\n… 10,000 more characters$/);
  assert.equal(steps[5]?.fields.new_string, 'short', 'each is cut by itself');
});

test('a step finds the answer that came after its part', async (t) => {
  const ids = Array.from({ length: 45 }, (_, i) => `q${i}`);
  const read = await written(t, ({ you, say, ask, got }) => {
    you('Read them all');
    ask('lost', 'Bash', { command: 'sleep 1' });
    you('Go on');
    for (const id of ids) ask(id, 'Read', { file_path: `/a/${id}.txt` });
    for (const id of ids.toReversed()) got(id, id === 'q7' ? 'No such file' : `text of ${id}`, id === 'q7');
    say('Done');
  });
  const { steps, messages } = await read(0, 48);
  assert.deepEqual(steps.map((one) => one.result), ['', ...ids.map((id) => (id === 'q7' ? 'No such file' : `text of ${id}`))]);
  assert.deepEqual(steps.filter((one) => !one.answered || one.failed).map((one) => [one.answered, one.failed]), [[false, false], [true, true]], 'one was never answered, one failed');
  assert.doesNotMatch(JSON.stringify(messages), /Done/, 'what comes after the part stays out of it');
});

test('search needs every word and says where it was found', async (t) => {
  const { library, code } = await bench(t);
  const search = new Search(library);
  await search.prepare(() => undefined);
  const found = await search.run('harbour office');
  assert.equal(found.notes[0]?.item.kind === 'note' && found.notes[0].item.title, 'Tide tables come from the harbour office');
  const drift = found.conversations.find((one) => one.item.kind === 'conversation' && one.item.title === 'Fix the spring tide drift');
  assert.equal(drift?.match, 'harbour office');
  const transcript = await library.transcript(folderName(code('tide-clock')), drift?.item.kind === 'conversation' ? drift.item.sessionId : '', drift?.message ?? 0, (drift?.message ?? 0) + 1);
  assert.match(JSON.stringify(transcript.messages), /harbour office/, 'the hit points at the right message');
  assert.equal((await search.run('spring-tide')).files.length, 2);
  assert.deepEqual((await search.run('harbour zebra')).totals, { note: 0, conversation: 0, file: 0 });
  assert.equal((await search.run('((')).totals.note, 0, 'punctuation is not a pattern');
});

test('what a search shows of a text reads like a sentence', async (t) => {
  const { library, code, data, look } = await bench(t);
  await fsp.writeFile(path.join(data(code('harbour-map')), 'memory', 'signs.md'), [
    '---', 'name: signs', 'description: Painted on “white boards”', '---', '', '# What they say', '',
    '- [Keep left](slowly-to-the-left.md) — lanterns at dusk', '- **Speed:** three knots, see [[quay-rules]]', '',
    'The pilot wrote them down while', 'the barges waited | and so on.', '', '[The list](https://example.org/signs/of-the-pilot) has the rest', '',
  ].join('\n'));
  await fsp.writeFile(path.join(data(code('harbour-map')), 'memory', 'ends.md'), [
    '**Not tested:**', '- tugs', '- the crane ✅', '- half of it, 50 %', '', '**Yes.**', '', 'Is it “so?”', '', '```sh', 'npm run barnacle', '```', '', 'Then look', '## Why', 'It drifts', '',
    'The type is `buoy[` for now. See [the list', 'of them](buoys.md) and go on', '', `A windlass on [the chart](https://example.org/${'x'.repeat(500)}) and more`, '',
  ].join('\n'));
  await fsp.writeFile(path.join(data(code('harbour-map')), 'memory', 'boats.md'), `${'⛵🚢'.repeat(90)}ferry${'⛵🚢'.repeat(90)}\n`);
  await look();
  const search = new Search(library);
  const shown = async (words: string, file = 'signs.md'): Promise<string> => {
    const [hit] = (await search.run(words)).notes.filter(({ item }) => item.kind === 'note' && item.file === file);
    return `${hit?.before}[${hit?.match}]${hit?.after}`.trim();
  };
  assert.deepEqual(await Promise.all(['white boards', 'keep left', 'slowly', 'lanterns', 'quay', 'barges', 'example.org', 'rest'].map((words) => shown(words))), [
    'Painted on “[white boards]”. What they say. Keep left — lanterns at dusk. Speed: three knots, see quay-rules. The pilot wrote them down while the barges waited and so',
    '…“white boards”. What they say. [Keep left] — lanterns at dusk. Speed: three knots, see quay-rules. The pilot wrote them down while the barges waited and so on. The list has the rest',
    '…What they say. Keep left ([slowly]-to-the-left.md) — lanterns at dusk. Speed: three knots, see quay-rules. The pilot wrote them down while the barges waited and so on. The li',
    '…What they say. Keep left — [lanterns] at dusk. Speed: three knots, see quay-rules. The pilot wrote them down while the barges waited and so on. The list has the rest',
    '…at dusk. Speed: three knots, see [quay]-rules. The pilot wrote them down while the barges waited and so on. The list has the rest',
    '…pilot wrote them down while the [barges] waited and so on. The list has the rest',
    '…and so on. The list (https://[example.org]/signs/of-the-pilot) has the rest',
    '…and so on. The list has the [rest]',
  ]);
  assert.deepEqual(await Promise.all(['tugs', 'buoy', 'windlass'].map((words) => shown(words, 'ends.md'))), [
    'Not tested: [tugs]. the crane ✅. half of it, 50 %. Yes. Is it “so?” sh npm run barnacle. Then look. Why. It drifts. The type is buoy[ for now. See the list of',
    '…Why. It drifts. The type is [buoy][ for now. See the list of them and go on. A windlass on the chart',
    '…the list of them and go on. A [windlass] on the chart',
  ]);
  assert.match(await shown('ferry', 'boats.md'), /^…(🚢|⛵)+\[ferry\](🚢|⛵)+$/u, 'no emoji is cut in half');
});

test('a running session belongs to the nearest project; a dead one is ignored', async (t) => {
  const { library, code, configDir, look } = await bench(t);
  await fsp.mkdir(path.join(configDir, 'sessions'));
  const session = (pid: number, cwd: string) => fsp.writeFile(path.join(configDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: crypto.randomUUID(), cwd, name: 'here' }));
  await session(process.pid, path.join(code('harbour-map'), 'tiles'));
  await session(4_190_000, code('field-app'));
  await look();
  assert.equal(library.project(folderName(code('harbour-map'))).running.length, 1);
  assert.equal(library.project(folderName(code('field-app'))).running.length, 0);
});

test('looking for a moved folder ends in time, with the neighbours checked first', async (t) => {
  const { library, code, home } = await bench(t);
  const touched = library.indexNow(folderName(code('tide-clock')), library.conversations(folderName(code('tide-clock')))[0]!.sessionId).touched;
  const [best] = await suggestFolders(code('tide-clock'), touched.size ? touched : [path.join(code('tide-clock'), 'src/import.ts')], home, () => false, 0);
  assert.equal(best?.folder, code('harbour-clock'));
});

test('reading for search is silent when nothing is new', async (t) => {
  const { library } = await bench(t);
  const search = new Search(library);
  const told: number[] = [];
  await search.prepare((done) => told.push(done));
  const first = told.length;
  await search.prepare((done) => told.push(done));
  assert.ok(first > 0);
  assert.equal(told.length, first, 'otherwise every search would set off another one');
});

test('lists what the person wrote, and where steps failed', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const { sessionId } = library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const asks = await library.asks(id, sessionId);
  assert.deepEqual(asks.map(({ text, failed }) => [text, failed]), [['The clock was 8 minutes late this morning. Can you find out why?', 0], ['Do that, and draw me both curves so I can show Marta.', 1]]);
  const { messages } = await library.transcript(id, sessionId, 0);
  assert.deepEqual(messages.filter((one) => one.role === 'user').map((one) => one.at), asks.map((one) => one.at));
  const { prompts, opening } = library.conversation(id, sessionId);
  assert.deepEqual([prompts, opening], [2, asks[0]?.text]);
});

let date = Math.ceil(Date.now() / 1000);
/** With a date of its own. The clock that Windows dates files by ticks every 16 ms, and within one tick two texts of the same length look the same. */
const rewrite = (file: string, text: string | Buffer): void => {
  fs.writeFileSync(file, text);
  fs.utimesSync(file, ++date, date);
};

test('shows what is said in a conversation at once, without reading everything again', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const { sessionId, path: file } = library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const before = await library.transcript(id, sessionId, 0);
  const said = { type: 'user', uuid: 'said-now', timestamp: new Date().toISOString(), message: { role: 'user', content: 'And the moon?' } };
  await fsp.appendFile(file, `${JSON.stringify(said)}\n`);
  const after = await library.transcript(id, sessionId, 0);
  assert.equal(after.total, before.total + 1);
  assert.equal((await library.asks(id, sessionId)).at(-1)?.text, 'And the moon?');
  // Written anew and shorter: nothing of the old text may stay.
  await fsp.writeFile(file, `${JSON.stringify(said)}\n`);
  assert.deepEqual((await library.asks(id, sessionId)).map((one) => one.text), ['And the moon?']);
  // With as many messages as before, only this tells.
  const { anew, total } = await library.transcript(id, sessionId, 0);
  assert.equal(after.anew, before.anew);
  assert.notEqual(anew, after.anew);
  await fsp.writeFile(file, `${JSON.stringify({ ...said, message: { role: 'user', content: 'And the stars, and the sun?' } })}\n`);
  const last = await library.transcript(id, sessionId, 0);
  assert.deepEqual([last.total, last.anew === anew], [total, false]);
  // Nor do length and end tell when a word further up is another one.
  await fsp.writeFile(file, `${JSON.stringify(said)}\n${JSON.stringify({ ...said, message: { role: 'assistant', content: [{ type: 'text', text: 'tide '.repeat(200) }] } })}\n`);
  const long = await library.transcript(id, sessionId, 0);
  rewrite(file, (await fsp.readFile(file, 'utf8')).replace('And the moon?', 'And the boat?'));
  await library.scan();
  assert.ok(library.unread().some((one) => one.sessionId === sessionId), 'for searching, too');
  const edited = await library.transcript(id, sessionId, 0);
  assert.deepEqual([edited.total, edited.anew === long.anew, (await library.asks(id, sessionId))[0]?.text], [2, false, 'And the boat?']);
  assert.ok(!library.unread().some((one) => one.sessionId === sessionId));
  // Nor is a number given again when the file was gone in between.
  await fsp.rename(file, `${file}.away`);
  await assert.rejects(library.transcript(id, sessionId, 0), /no longer there/);
  await fsp.rename(`${file}.away`, file);
  await library.scan();
  assert.ok(![before.anew, anew, last.anew].includes((await library.transcript(id, sessionId, 0)).anew));
});

test('a conversation that is written anew at the very moment it is read comes right with the next look', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const { sessionId, path: file } = library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const said = (text: string): string => `${JSON.stringify({ type: 'user', uuid: text, timestamp: '2026-03-14T10:00:00Z', message: { role: 'user', content: text } })}\n`;
  await library.transcript(id, sessionId, 0);
  // Between the look at whether it is still the same and the reading of what is new.
  const other = Array.from({ length: 400 }, (_, i) => said(`Word ${i}`)).join('');
  await fsp.appendFile(file, said('One more'));
  const { createReadStream, openSync } = fs;
  const stream = mock.method(fs, 'createReadStream', (...args: Parameters<typeof createReadStream>) => {
    rewrite(file, other);
    return createReadStream(...args);
  });
  const { total } = await library.transcript(id, sessionId, 0);
  stream.mock.restore();
  assert.equal(total, 400);
  // While all of it is read once more: the start of one text, and the end of another that is as long.
  const [buoys, boats] = ['Buoy', 'Boat'].map((word) => Buffer.from(Array.from({ length: 400 }, (_, i) => said(`${word} ${i}`)).join(''))) as [Buffer, Buffer];
  rewrite(file, buoys);
  let times = 0;
  const halves = mock.method(fs, 'createReadStream', (...args: Parameters<typeof createReadStream>) => {
    if (times++) return createReadStream(...args);
    rewrite(file, boats);
    return Readable.from([buoys.subarray(0, 40_000), boats.subarray(40_000)]) as unknown as fs.ReadStream;
  });
  await library.transcript(id, sessionId, 0);
  halves.mock.restore();
  assert.ok((await library.asks(id, sessionId)).every((ask) => ask.text.startsWith('Boat')));
  rewrite(file, other);
  await library.transcript(id, sessionId, 0);
  // While its messages are read it is empty for a moment.
  const empty = `${file}.empty`;
  await fsp.writeFile(empty, '');
  const opened = mock.method(fs, 'openSync', () => openSync(empty, 'r'));
  const torn = await library.transcript(id, sessionId, 0);
  opened.mock.restore();
  assert.equal(torn.messages.length, 0);
  const whole = await library.transcript(id, sessionId, 0);
  assert.equal(whole.messages.length, 400);
  assert.notEqual(whole.anew, torn.anew, 'or nobody would know that something is missing');
  assert.equal((await library.transcript(id, sessionId, 0)).anew, whole.anew);
});

test('what was counted before a change of Sienna’s own is not kept after it, and two looks have one order', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const { sessionId } = library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const [pad = ''] = library.scratchpads(id, sessionId);
  library.forget();
  const early = library.files(id);
  assert.equal(await library.files(id), await early, 'counted once for both');
  library.forget();
  const old = library.files(id);
  await fsp.writeFile(path.join(pad, 'new.txt'), 'new');
  library.forget();
  const now = await library.files(id);
  await old;
  assert.ok(now.some((one) => one.file === 'new.txt'));
  assert.equal(library.filesNow(id), now, 'the older count came to its end, and is not what is known');
  await fsp.writeFile(path.join(pad, 'newer.txt'), 'newer');
  assert.ok((await library.filesOf(id, sessionId)).some((one) => one.file === 'newer.txt'), 'the open conversation knows at once');

  const notes = (): number => library.project(id).notes;
  const before = notes();
  const first = library.scan();
  await fsp.writeFile(path.join(library.projectFolder(id), 'memory', 'late.md'), 'late');
  await library.scan();
  assert.equal(notes(), before + 1);
  await first;
  assert.equal(notes(), before + 1);
});

test('what can’t be read to its end is tried once, until it changes', async (t) => {
  const { library, code } = await bench(t);
  const search = new Search(library);
  const reads = async (): Promise<number> => {
    const told: string[] = [];
    await search.prepare((done, total) => told.push(`${done} of ${total}`));
    assert.equal(told.at(-1), told.length ? `${told.length} of ${told.length}` : undefined, 'the end is always told');
    return told.length;
  };
  await reads();
  const { path: file } = library.conversations(folderName(code('tide-clock')))[0]!;
  await fsp.appendFile(file, '{"type":"user","message":{"role":"user","content":"cut off he');
  await library.scan();
  assert.deepEqual([await reads(), await reads()], [1, 0], 'otherwise every look would set off another one');
  await library.scan();
  assert.equal(await reads(), 0);
  await fsp.appendFile(file, 're"}}\n');
  await library.scan();
  assert.deepEqual([await reads(), await reads()], [1, 0]);
  assert.equal((await search.run('cut off here')).totals.conversation, 1);

  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  await fsp.appendFile(file, '{"type":"system"}\n');
  await fsp.chmod(file, 0);
  await library.scan();
  assert.deepEqual([await reads(), await reads()], [1, 0], 'a file that can’t be opened');
});

test('a record that is taken out again takes nothing else with it', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const { sessionId, path: file } = b.library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const said = (library: typeof b.library) => library.transcript(id, sessionId, 0).then(({ messages }) => messages);
  await said(b.library);
  const lines = (await fsp.readFile(file, 'utf8')).split('\n');
  const more = JSON.stringify({ type: 'user', uuid: 'later', message: { role: 'user', content: `Longer than what was there. ${'And so on. '.repeat(400)}` } });
  await fsp.writeFile(file, [...lines.slice(0, 1), ...lines.slice(2, -1), more, ''].join('\n'));
  await b.library.scan();
  assert.deepEqual(await said(b.library), await said(await openLibrary(b)));

  await fsp.writeFile(path.join(file.slice(0, -6), 'custom-title.json'), '{"customTitle":"My own title"}');
  await b.look();
  await fsp.writeFile(file, `${lines[0]}\n`);
  assert.equal((await said(b.library)).length, 1);
  assert.equal(b.library.conversation(id, sessionId).title, 'My own title', 'a shorter file keeps its title');
});

test('a conversation that Claude Code deleted is gone everywhere', async (t) => {
  const { library, code } = await bench(t);
  const search = new Search(library);
  await search.prepare(() => undefined);
  const id = folderName(code('tide-clock'));
  assert.equal((await search.run('1,411 tides')).totals.conversation, 1);
  const named = (title: string) => library.conversations(id).find((one) => one.title === title)!;
  await fsp.rm(named('Import a year of tide tables').path);
  await library.scan();
  assert.deepEqual([library.conversations(id).length, library.project(id).conversations], [2, 2]);
  assert.equal((await search.run('1,411 tides')).totals.conversation, 0);

  // Opened before the next look at the disk.
  const other = named('Make the digits readable from the door');
  await fsp.rm(other.path);
  assert.equal((await library.suggest(id))[0]?.folder, code('harbour-clock'), 'the others still say where the project went');
  await assert.rejects(library.transcript(id, other.sessionId), /^Error: That conversation is no longer there\.$/);
  assert.equal(library.conversations(id).length, 1);
});

test('a typing mistake in settings.json keeps nothing from being shown', async (t) => {
  const b = await bench(t);
  const before = b.library.projects.length;
  for (const [text, days] of [['{\n  "cleanupPeriodDays": 30,\n}\n', null], ['', 30], ['null', 30]] as const) {
    await fsp.writeFile(path.join(b.configDir, 'settings.json'), text);
    await b.look();
    assert.deepEqual([b.library.projects.length, (await b.library.scan()).expiry.days], [before, days]);
  }
});

test('a conversation whose file became a folder is gone', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const [one, ...others] = b.library.conversations(id);
  await fsp.rm(one!.path);
  await fsp.mkdir(one!.path);
  await b.look();
  assert.equal(b.library.conversations(id).length, others.length);
});

test('a look at the disk leaves standing what was counted meanwhile', async (t) => {
  const b = await bench(t);
  const all = () => b.library.projects.map((one) => [one.id, one.files, one.scratchpadBytes]).sort();
  for (const { id } of b.library.projects) await b.library.files(id);
  const counted = all();
  assert.ok(counted.some(([, files]) => Number(files) > 30));
  for (const wait of [0, 1, 3, 6]) {
    b.library.forget();
    await b.library.scan();
    const ids = b.library.projects.map((one) => one.id);
    const looking = b.library.scan();
    if (wait) await new Promise((done) => setTimeout(done, wait));
    await Promise.all([looking, ...ids.map((id) => b.library.files(id))]);
    assert.deepEqual(all(), counted, `begun ${wait} ms after it`);
  }
});
