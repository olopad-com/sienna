import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { bench, read, snapshot, there, type Bench } from './help.ts';
import { carry, planCarry, removeItem } from '../src/core/carry.ts';
import { folderName } from '../src/core/paths.ts';
import type { CarryRequest } from '../src/core/types.ts';

const ask = (_bench: Bench, from: string, to: string, more: Partial<CarryRequest> = {}): CarryRequest => ({
  projectId: folderName(from), to, mode: 'move', conversations: true, scratchpads: true, settings: true, updatePaths: true, ...more,
});

/** Runs a change, lets the test look at the result, then checks that undo brings everything back exactly. */
async function thenUndo(b: Bench, change: () => Promise<{ activityId: string | null }>, check: () => Promise<void>): Promise<void> {
  const before = await snapshot(b.root);
  const { activityId } = await change();
  await b.look();
  await check();
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before, 'undo puts every file, link and date back');
}

test('move: a renamed project keeps everything', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const sessions = b.library.conversations(folderName(from)).map((one) => one.sessionId);
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => {
    assert.equal(await there(b.data(from)), false);
    const project = b.library.project(folderName(to));
    assert.deepEqual([project.folder, project.folderState, project.notes, project.conversations, project.files], [to, 'present', 7, 3, 38]);
    assert.deepEqual(b.library.conversations(project.id).map((one) => one.sessionId), sessions, 'same ids, so they can be resumed');
    assert.match(await read(path.join(b.data(to), 'memory', 'tide-tables-source.md')), /harbour-clock\/src\/import\.ts/);
    assert.equal(b.library.project(folderName(path.join(to, 'kiosk'))).conversations, 1, 'the folder below came along');
    const config = JSON.parse(await read(b.library.at.configFile));
    assert.equal(config.projects[from], undefined);
    assert.deepEqual([config.projects[to].allowedTools, config.projects[to].hasTrustDialogAccepted], [['Bash(npm test)'], true]);
    assert.deepEqual(config.githubRepoPaths, { 'anna/tide-clock': [to] });
    assert.equal(config.numStartups, 41, 'the rest of the file is untouched');
    const history = await read(path.join(b.configDir, 'history.jsonl'));
    assert.ok(history.includes(JSON.stringify(to)) && history.includes(JSON.stringify(b.code('harbour-map'))));
  });
});

test('move: joins what Claude already wrote in the new folder', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const memory = path.join(b.data(to), 'memory');
  await fsp.mkdir(memory, { recursive: true });
  await fsp.writeFile(path.join(memory, 'who-signs-off.md'), 'Different: Paolo signs off now.\n');
  await fsp.writeFile(path.join(memory, 'MEMORY.md'), '- [Paolo signs off](who-signs-off.md) — new\n');
  await fsp.writeFile(path.join(b.data(to), '11111111-2222-4333-8444-555555555555.jsonl'), '{"type":"user","message":{"content":"new"}}\n');
  await b.look();
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { updatePaths: false })), async () => {
    assert.match(await read(path.join(memory, 'who-signs-off.md')), /Paolo/, 'the newer note is not overwritten');
    assert.match(await read(path.join(memory, 'who-signs-off-2.md')), /Marta/);
    const index = await read(path.join(memory, 'MEMORY.md'));
    assert.match(index, /\(who-signs-off\.md\) — new/);
    assert.match(index, /\[Marta signs off the design\]\(who-signs-off-2\.md\)/);
    assert.equal(b.library.project(folderName(to)).conversations, 4);
  });
});

test('move: projects that share the memory stay connected', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('field-app'), b.code('meadow-app')];
  await fsp.rename(from, to);
  await b.look();
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => {
    assert.equal(await fsp.realpath(path.join(b.data(b.code('field-notes')), 'memory')), path.join(b.data(to), 'memory'));
    assert.equal(b.library.project(folderName(b.code('field-notes'))).notes, 3);
  });
});

test('copy: both projects go their own way', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('harbour-map'), b.code('river-map')];
  await fsp.mkdir(to);
  const source = await snapshot(b.data(from));
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', updatePaths: false })), async () => {
    assert.deepEqual(await snapshot(b.data(from)), source, 'the original is untouched');
    const [original] = b.library.conversations(folderName(from));
    const [copied] = b.library.conversations(folderName(to));
    assert.notEqual(copied?.sessionId, original?.sessionId);
    assert.equal(copied?.title, original?.title);
    const text = await read(copied!.path);
    assert.ok(!text.includes(original!.sessionId) && !text.includes('bridge-session'));
    assert.equal(b.library.project(folderName(to)).files, 3, 'its scratchpad came along');
    const config = JSON.parse(await read(b.library.at.configFile));
    assert.equal(config.projects[to]?.hasTrustDialogAccepted, undefined, 'trust is never copied');
  });
});

test('copy: ends sharing when the new folder was linked', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('field-app'), b.code('field-notes')];
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', conversations: false })), async () => {
    assert.equal((await fsp.lstat(path.join(b.data(to), 'memory'))).isSymbolicLink(), false);
    assert.equal(b.library.project(folderName(to)).notes, 3);
    assert.equal(b.library.project(folderName(from)).notes, 3);
  });
});

test('share: one memory, and notes already there are joined', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('harbour-map'), b.code('paper-boats')];
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'share' })), async () => {
    const project = b.library.project(folderName(to));
    assert.equal(project.memoryLink?.projectId, folderName(from));
    assert.equal(b.library.project(folderName(from)).notes, 5);
    assert.equal(project.conversations, 1, 'its own conversations stay');
  });
});

test('memory is filed at the root of the repository', async (t) => {
  const b = await bench(t);
  const to = path.join(b.code('mono'), 'apps', 'clock');
  await fsp.mkdir(to, { recursive: true });
  await fsp.mkdir(path.join(b.code('mono'), '.git'));
  const plan = await planCarry(b.library, ask(b, b.code('tide-clock'), to));
  assert.ok(plan.problems.some((one) => one.level === 'note' && one.text.includes(b.code('mono'))));
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, b.code('tide-clock'), to)), async () => {
    assert.equal(await there(path.join(b.data(b.code('mono')), 'memory', 'MEMORY.md')), true);
    assert.equal(b.library.project(folderName(to)).conversations, 3);
  });
});

test('refuses while Claude Code is open in the project', async (t) => {
  const b = await bench(t);
  await fsp.mkdir(path.join(b.configDir, 'sessions'));
  await fsp.writeFile(path.join(b.configDir, 'sessions', '1.json'), JSON.stringify({ pid: process.pid, sessionId: crypto.randomUUID(), cwd: path.join(b.code('tide-clock'), 'kiosk'), name: 'Kiosk work' }));
  const before = await snapshot(b.root);
  await assert.rejects(carry(b.library, b.journal, ask(b, b.code('tide-clock'), b.code('harbour-clock'))), /Kiosk work/);
  assert.deepEqual(await snapshot(b.root), before);
});

test('refuses folders that make no sense', async (t) => {
  const b = await bench(t);
  const stops = async (to: string, more: Partial<CarryRequest> = {}): Promise<string> => (await planCarry(b.library, ask(b, b.code('field-app'), to, more))).problems.filter((one) => one.level === 'stop').map((one) => one.text).join(' ');
  assert.match(await stops(b.code('nowhere')), /does not exist/);
  assert.match(await stops(b.code('field-app')), /already filed/);
  assert.match(await stops(b.code('field-notes'), { mode: 'share' }), /already share/);
});

test('a failure half-way puts everything back', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  await fsp.writeFile(b.library.at.configFile, '{ not json');
  const broken = await snapshot(b.root);
  await assert.rejects(b.journal.run('Test', '', async (change) => {
    await change.move(b.data(b.code('tide-clock')), b.data(b.code('harbour-clock')));
    await change.settings(b.library.at.configFile, 'x', () => ({}));
  }), /can't be read/);
  assert.deepEqual(await snapshot(b.root), broken);
  assert.notDeepEqual(broken, before);
  assert.equal((await b.journal.list()).length, 0, 'a change that never happened is not listed');
});

test('undo keeps what was written since', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('harbour-map'), b.code('river-map')];
  await fsp.mkdir(to);
  const { activityId } = await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', conversations: false }));
  const added = path.join(b.data(to), 'memory', 'new.md');
  await fsp.writeFile(added, 'Written after the copy.\n');
  await fsp.utimes(added, new Date(), new Date(Date.now() + 1000));
  assert.deepEqual(await b.journal.undo(activityId!), [added]);
  assert.deepEqual(await fsp.readdir(path.join(b.data(to), 'memory')), ['new.md']);
  await assert.rejects(b.journal.undo(activityId!), /already undone/);
});

test('removing a note also takes it off the list; a conversation takes its scratchpad', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  await thenUndo(b, () => removeItem(b.library, b.journal, id, { note: 'who-signs-off.md' }), async () => {
    assert.equal(b.library.project(id).notes, 6);
    assert.ok(!(await read(path.join(b.data(b.code('tide-clock')), 'memory', 'MEMORY.md'))).includes('who-signs-off'));
  });
  await b.look();
  await thenUndo(b, () => removeItem(b.library, b.journal, id, { session: b.library.conversations(id)[0]!.sessionId }), async () => {
    assert.deepEqual([b.library.project(id).conversations, b.library.project(id).files], [2, 0]);
  });
});

test('removing a project takes everything it left, except when others read its memory', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('harbour-map'));
  await thenUndo(b, () => removeItem(b.library, b.journal, id, 'project'), async () => {
    assert.equal(b.library.projects.some((one) => one.id === id), false);
    assert.equal(Object.keys(await snapshot(b.temp)).some((name) => name.includes('moorings')), false);
  });
  await b.look();
  await assert.rejects(removeItem(b.library, b.journal, folderName(b.code('field-app')), 'project'), /read this memory/);
});
