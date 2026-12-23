import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { bench } from './help.ts';
import { suggestFolders } from '../src/core/find-folder.ts';
import { folderName } from '../src/core/paths.ts';
import { Search } from '../src/core/search.ts';

test('finds projects, missing folders and shared memory', async (t) => {
  const { library, code } = await bench(t);
  const tide = library.project(folderName(code('tide-clock')));
  assert.equal(tide.folder, code('tide-clock'));
  assert.equal(tide.folderState, 'missing');
  assert.deepEqual([tide.notes, tide.conversations, tide.files], [7, 3, 7]);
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
  assert.equal((await library.files(folderName(code('harbour-map')))).length, 2, 'the short layout is found from the session id');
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
