import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { bench, openLibrary, read, snapshot, there, type Bench } from './help.ts';
import { carry, planCarry, removeItem } from '../src/core/carry.ts';
import { folderName } from '../src/core/paths.ts';
import type { CarryRequest, Progress } from '../src/core/types.ts';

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

test('copy: a second time only what is new comes along', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  const copy = (): Promise<{ activityId: string | null; detail: string }> => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  await copy();
  await b.look();
  const first = await snapshot(b.root);
  await assert.rejects(copy(), /All of this is in the new folder already/);
  await assert.rejects(carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', updatePaths: false })), /already/, 'a note whose folder was updated is still the same one');
  assert.deepEqual(await snapshot(b.root), first);

  const [old, other] = b.library.conversations(folderName(from));
  const mine = b.library.conversations(folderName(to)).find((one) => one.title === other!.title)!;
  await fsp.appendFile(mine.path, `${JSON.stringify({ type: 'user', message: { content: 'only in the copy' }, sessionId: mine.sessionId })}\n`);
  await fsp.appendFile(old!.path, `${JSON.stringify({ type: 'user', message: { content: 'went on' }, sessionId: old!.sessionId })}\n`);
  await fsp.writeFile(path.join(b.data(from), 'memory', 'new.md'), `In ${from}/src\n`);
  await b.look();
  const plan = await planCarry(b.library, ask(b, from, to, { mode: 'copy' }));
  assert.ok(plan.problems.some((one) => /^An earlier copy brought \d+ notes and conversations there/.test(one.text)));
  await thenUndo(b, copy, async () => {
    assert.equal(b.library.project(folderName(to)).conversations, 4);
    assert.match(await read(mine.path), /only in the copy/);
    const notes = await fsp.readdir(path.join(b.data(to), 'memory'));
    assert.deepEqual(notes.filter((one) => /-2\.md$/.test(one)), []);
    assert.equal(await read(path.join(b.data(to), 'memory', 'new.md')), `In ${to}/src\n`);
  });
  await b.look();
  const { detail } = await copy();
  assert.match(detail, /^1 note copied, 1 conversation copied(, \d+ scratchpad files? copied)?, folder updated in 1 note$/);
  await b.look();
  await assert.rejects(copy(), /already/, 'the longer one is found again as well');
});

test('copy: the notes of a folder below come along, and one that reads these notes reads the new ones', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  const memory = (folder: string): string => path.join(b.data(folder), 'memory');
  await fsp.mkdir(path.join(from, 'tower'), { recursive: true });
  await fsp.mkdir(memory(path.join(from, 'kiosk')), { recursive: true });
  await fsp.writeFile(path.join(memory(path.join(from, 'kiosk')), 'screen.md'), `The screen is in ${path.join(from, 'kiosk')}/ui\n`);
  const config = JSON.parse(await read(b.library.at.configFile));
  config.projects[path.join(from, 'tower')] = {};
  await fsp.writeFile(b.library.at.configFile, JSON.stringify(config));
  await fsp.mkdir(b.data(path.join(from, 'tower')), { recursive: true });
  await fsp.symlink(memory(from), memory(path.join(from, 'tower')), 'junction');
  await b.look();
  for (const conversations of [true, false]) {
    const plan = await planCarry(b.library, ask(b, from, to, { mode: 'copy', conversations }));
    assert.match(plan.lines.find((one) => one.what === 'kiosk copied too')!.detail, conversations ? /^1 conversation and 1 note, / : /^1 note, /);
    await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', conversations })), async () => {
      assert.equal(await read(path.join(memory(path.join(to, 'kiosk')), 'screen.md')), `The screen is in ${path.join(to, 'kiosk')}/ui\n`);
      assert.equal(await fsp.realpath(memory(path.join(to, 'tower'))), memory(to));
    });
  }
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => {
    assert.equal(await read(path.join(memory(path.join(to, 'kiosk')), 'screen.md')), `The screen is in ${path.join(to, 'kiosk')}/ui\n`, 'also when moving');
  });
});

test('copy: a link among a conversation’s files is copied as a link, and nothing is written through it', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-map')];
  await fsp.mkdir(to);
  const { sessionId } = b.library.conversations(folderName(from))[0]!;
  const side = path.join(b.data(from), sessionId);
  await fsp.mkdir(side, { recursive: true });
  await fsp.symlink(b.data(from), path.join(side, 'all'));
  await fsp.symlink('..', path.join(side, 'up'));
  await b.look();
  const before = await snapshot(b.root);
  const { activityId } = await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  const after = await snapshot(b.root);
  for (const [file, was] of Object.entries(before)) if (!file.endsWith('.claude.json')) assert.equal(after[file], was, file);
  await b.look();
  assert.deepEqual((await fsp.readdir(b.data(to))).filter((one) => one.endsWith('.jsonl')).length, b.library.project(folderName(from)).conversations);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('copy: what can’t be read is left out and named, and everything else comes along', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  const { scratchpad } = b.library.conversations(folderName(from)).find((one) => one.scratchpad)!;
  const [file, folder, note] = [path.join(scratchpad!, 'zz.txt'), path.join(scratchpad!, 'zz'), path.join(b.data(from), 'memory', 'who-signs-off.md')] as const;
  await fsp.writeFile(file, 'x');
  await fsp.mkdir(folder);
  t.after(() => fsp.chmod(folder, 0o700).catch(() => undefined));
  await b.look();
  const before = await snapshot(b.root);
  for (const one of [file, folder, note]) await fsp.chmod(one, 0o000);
  const { left, activityId } = await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  assert.match(left!, /^3 files or folders could not be read and were left out: /);
  for (const one of [file, folder, note]) await fsp.chmod(one, one === folder ? 0o755 : 0o644);
  await b.look();
  const [old, copy] = [from, to].map((one) => b.library.project(folderName(one)));
  assert.deepEqual([copy!.notes, copy!.conversations, copy!.files], [old!.notes - 1, old!.conversations, old!.files! - 1]);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('copy: a second time finds a note that stands beside another one of its name', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  const memory = path.join(b.data(to), 'memory');
  await fsp.mkdir(to);
  await fsp.mkdir(memory, { recursive: true });
  for (const name of ['who-signs-off.md', 'tide-tables-source.md']) await fsp.writeFile(path.join(memory, name), 'Something else.\n');
  await fsp.symlink(b.data(from), path.join(b.data(from), 'memory', 'all.md'), 'junction');
  await b.look();
  await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  await b.look();
  const names = await fsp.readdir(memory);
  assert.deepEqual(names.filter((one) => /-\d\.md$/.test(one)).sort(), ['tide-tables-source-2.md', 'who-signs-off-2.md']);
  await assert.rejects(carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })), /already/);
  assert.deepEqual(await fsp.readdir(memory), names);
});

test('copy: into the project whose link leads to the notes ends the sharing, too', async (t) => {
  const b = await bench(t);
  const [first, middle, notes] = [b.code('paper-boats'), b.code('river-map'), b.code('harbour-map')];
  await fsp.mkdir(middle);
  const memory = (folder: string): string => path.join(b.data(folder), 'memory');
  await fsp.mkdir(b.data(middle), { recursive: true });
  await fsp.symlink(memory(notes), memory(middle), 'junction');
  await fsp.rm(memory(first), { recursive: true, force: true });
  await fsp.symlink(memory(middle), memory(first), 'junction');
  await b.look();
  const have = await fsp.readdir(memory(notes));
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, first, middle, { mode: 'copy', notes: true })), async () => {
    const places = await Promise.all([first, middle].map((one) => fsp.realpath(memory(one))));
    assert.deepEqual(places, [memory(first), memory(notes)]);
    for (const one of places) assert.deepEqual(await fsp.readdir(one), have);
  });
});

test('a list of notes that is a link to a drive that is away comes back with undo', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-map')];
  const list = path.join(b.data(to), 'memory', 'MEMORY.md');
  await fsp.rm(list);
  await fsp.symlink('/media/not-here/MEMORY.md', list);
  await b.look();
  for (const mode of ['move', 'copy'] as const) {
    await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode })), async () => assert.match(await read(list), /who-signs-off/));
    await b.look();
  }
});

test('move: undo gives the old folder the permissions it had', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-map')];
  const folders = [b.data(from), path.join(b.data(from), 'memory')];
  for (const one of folders) await fsp.chmod(one, 0o775);
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => assert.equal(await there(b.data(from)), false));
  for (const one of folders) assert.equal((await fsp.stat(one)).mode & 0o777, 0o775);
});

test('copy: pipes and sockets that programs left behind stay behind', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-map')];
  await fsp.mkdir(to);
  const pad = b.library.conversations(folderName(from)).find((one) => one.scratchpad)!.scratchpad!;
  assert.equal(spawnSync('mkfifo', [path.join(pad, 'left.pipe')]).status, 0);
  await b.look();
  await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  await b.look();
  assert.equal(b.library.project(folderName(to)).files, b.library.project(folderName(from)).files);
});

test('copy: ends sharing when the new folder was linked', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('field-app'), b.code('field-notes')];
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', notes: true, conversations: false })), async () => {
    assert.equal((await fsp.lstat(path.join(b.data(to), 'memory'))).isSymbolicLink(), false);
    assert.equal(b.library.project(folderName(to)).notes, 3);
    assert.equal(b.library.project(folderName(from)).notes, 3);
  });
});

test('copy: two folders that share one memory go on sharing it, unless its notes are asked for', async (t) => {
  const b = await bench(t);
  const [app, linked] = [b.code('field-app'), b.code('field-notes')];
  const link = path.join(b.data(linked), 'memory');
  await fsp.writeFile(path.join(b.data(linked), '99999999-2222-4333-8444-555555555555.jsonl'), `${JSON.stringify({ type: 'user', timestamp: '2026-03-14T10:00:00Z', message: { role: 'user', content: 'Where do the notes go?' } })}\n`);
  await b.look();
  for (const [from, to] of [[app, linked], [linked, app]] as const) {
    const plan = await planCarry(b.library, ask(b, from, to, { mode: 'copy' }));
    assert.equal(plan.memory, 'linked');
    assert.ok(!plan.lines.some((one) => /note/.test(one.what)));
    assert.ok(plan.problems.some((one) => /go on sharing it/.test(one.text)));
    await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })), async () => {
      assert.equal(await fsp.readlink(link).then((one) => path.resolve(one)), path.join(b.data(app), 'memory'));
    });
    await b.look();
  }
  await assert.rejects(carry(b.library, b.journal, ask(b, app, linked, { mode: 'copy', conversations: false, settings: false })), /nothing would come along/);
});

test('copy: conversations without the notes, also of the folders below', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  const kiosk = path.join(b.data(path.join(from, 'kiosk')), 'memory');
  await fsp.mkdir(kiosk, { recursive: true });
  await fsp.writeFile(path.join(kiosk, 'screen.md'), 'The screen\n');
  await b.look();
  const seen: Progress[] = [];
  const only = ask(b, from, to, { mode: 'copy', notes: false, settings: false });
  const plan = await planCarry(b.library, only);
  assert.equal(plan.memory, 'apart');
  assert.equal(plan.notesWithOldPath, 0);
  assert.deepEqual(plan.lines.filter((one) => /note/.test(one.what + one.detail)), []);
  await thenUndo(b, () => carry(b.library, b.journal, only, (progress) => seen.push(progress)).then((outcome) => {
    assert.equal(outcome.title, 'tide-clock’s conversations copied to river-clock');
    return outcome;
  }), async () => {
    const [ours, theirs] = [from, to].map((one) => b.library.project(folderName(one)));
    assert.deepEqual([theirs!.notes, theirs!.conversations, theirs!.files], [0, ours!.conversations, ours!.files]);
    assert.equal(await there(path.join(b.data(path.join(to, 'kiosk')), 'memory')), false);
    assert.equal(b.library.conversations(folderName(path.join(to, 'kiosk'))).length, 1);
  });
  // It says how far it is, from nothing to all of it.
  const [first, last] = [seen[0]!, seen.at(-1)!];
  assert.match(first.task, /^Copying conversation 1 of (\d+)$/);
  assert.equal(last.task, `Copying conversation ${last.task.split(' ').at(-1)} of ${last.task.split(' ').at(-1)}`);
  assert.ok(first.done === 0 && last.done === last.total && last.total > 0, `${last.done} of ${last.total}`);
  assert.ok(seen.every((one, i) => i === 0 || one.done >= seen[i - 1]!.done));
});

/** Copies once, and leaves the library as it is then. */
async function copied(b: Bench, from: string, to: string, more: Partial<CarryRequest> = {}): Promise<void> {
  await fsp.mkdir(to, { recursive: true });
  await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy', ...more }));
  await b.look();
}
const memoryIn = (b: Bench, folder: string): string => path.join(b.data(folder), 'memory');

test('copy: into a folder whose name begins with the old one, again and again', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('tide-clock copy')];
  await copied(b, from, to);
  const notes = (): Promise<string[]> => Promise.all([...b.library.notes(folderName(to))].sort((x, y) => x.file.localeCompare(y.file)).filter((one) => one.type !== 'index').map((one) => read(one.path)));
  const first = await notes();
  assert.ok(first.some((one) => one.includes(`${to}/src`) || one.includes(`${to}\\src`)));
  await fsp.writeFile(path.join(memoryIn(b, from), 'new.md'), 'Nothing about folders\n');
  await b.look();
  await copied(b, from, to);
  assert.deepEqual((await notes()).filter((one) => !one.startsWith('Nothing')), first);
  await assert.rejects(copied(b, from, to), /already/);
});

test('copy: notes that were there before stay word for word', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('harbour-map'), b.code('paper-boats')];
  const own = path.join(memoryIn(b, to), 'origin.md');
  await fsp.writeFile(own, `Taken from ${from}/src, which stays its master copy\n`);
  await fsp.writeFile(path.join(memoryIn(b, from), 'where.md'), `In ${from}/src\n`);
  await fsp.appendFile(path.join(memoryIn(b, from), 'MEMORY.md'), `- [Where](where.md) — ${from}/src\n`);
  await b.look();
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })), async () => {
    assert.match(await read(own), /master copy/);
    assert.ok((await read(own)).includes(from));
    assert.equal(await read(path.join(memoryIn(b, to), 'where.md')), `In ${to}/src\n`);
    assert.ok((await read(path.join(memoryIn(b, to), 'MEMORY.md'))).includes(`— ${to}/src`));
  });
});

test('copy: scratchpad files that were left out the first time can still come', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await copied(b, from, to, { scratchpads: false });
  const all = b.library.project(folderName(from)).files!;
  assert.equal(b.library.project(folderName(to)).files, 0);
  await assert.rejects(copied(b, from, to, { scratchpads: false }), /already/);
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })).then((outcome) => {
    assert.match(outcome.detail, /^\d+ scratchpad files copied/);
    return outcome;
  }), async () => assert.equal(b.library.project(folderName(to)).files, all));
  await b.look();
  await copied(b, from, to);
  await assert.rejects(copied(b, from, to), /already/);
});

test('what comes along is counted as everywhere else, with every file of a downloaded package', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  const id = folderName(from);
  const before = b.library.project(id).files!;
  const packages = (await b.library.files(id)).find((one) => one.bundle)!;
  for (const name of ['a', 'b', 'c']) {
    await fsp.mkdir(path.join(packages.path, name), { recursive: true });
    await fsp.writeFile(path.join(packages.path, name, 'index.js'), 'module.exports = 1;\n');
  }
  await b.look();
  const files = before + 3;
  assert.equal(b.library.project(id).files, files);
  await b.library.scan();
  assert.equal(b.library.project(id).files, files, 'also when the projects were read again and the files not yet');
  const said = async (more: Partial<CarryRequest>): Promise<string | undefined> => (await planCarry(b.library, ask(b, from, to, more))).lines.map((one) => one.short ?? '').find((one) => one.includes('scratchpad'));
  assert.equal(await said({}), `${files} scratchpad files`);
  assert.equal(await said({ mode: 'copy' }), `${files} scratchpad files`);
  await copied(b, from, to, { scratchpads: false });
  assert.equal(await said({ mode: 'copy' }), `${files} scratchpad files`, 'also those that were left out the first time');
  await copied(b, from, to);
  assert.equal(b.library.project(folderName(to)).files, files);
});

test('copy: back again, and after the copy was renamed, nothing is there twice', async (t) => {
  const b = await bench(t);
  const [from, to, renamed] = [b.code('tide-clock'), b.code('river-clock'), b.code('river-clock-2')];
  await copied(b, from, to);
  await assert.rejects(copied(b, to, from), /already/);
  await fsp.rename(to, renamed);
  // Sienna was closed since. Only its own list of changes still says which folders the copies belong to.
  b.library = await openLibrary(b);
  for (const folder of await b.journal.folders()) b.library.remember(folder);
  await b.look();
  await carry(b.library, b.journal, ask(b, to, renamed));
  await b.look();
  await assert.rejects(copied(b, from, renamed), /already/);
  // A conversation that goes on and on is copied each time, and never without a reason.
  const { path: file, sessionId } = b.library.conversations(folderName(from))[0]!;
  for (let i = 0; i < 10; i++) {
    await fsp.appendFile(file, `${JSON.stringify({ type: 'user', message: { content: `more ${i}` }, sessionId })}\n`);
    await b.look();
    await copied(b, from, renamed);
  }
  await assert.rejects(copied(b, from, renamed), /already/);
});

test('copy: a list of notes in other words by now does not get its lines twice', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await copied(b, from, to);
  const list = path.join(memoryIn(b, to), 'MEMORY.md');
  await fsp.writeFile(list, (await read(list)).replace(/ — .*$/gm, ' — shorter now'));
  await fsp.writeFile(path.join(memoryIn(b, from), 'new.md'), 'New\n');
  await fsp.appendFile(path.join(memoryIn(b, from), 'MEMORY.md'), '- [New](new.md) — new\n');
  await b.look();
  await copied(b, from, to);
  const links = (await read(list)).split('\n').flatMap((line) => /\]\(([^)]+)\)/.exec(line)?.[1] ?? []);
  assert.equal(new Set(links).size, links.length);
  assert.ok(links.includes('new.md'));
});

test('move and share after a copy: a note whose folder was updated is still the same one', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await copied(b, from, to);
  const twice = async (memory: string): Promise<string[]> => (await fsp.readdir(memory)).filter((one) => /-2\.md$/.test(one));
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => assert.deepEqual(await twice(memoryIn(b, to)), []));
  await b.look();
  const plan = await planCarry(b.library, ask(b, from, to, { mode: 'share' }));
  assert.ok(!plan.lines.some((one) => /joined/.test(one.what)), 'there is nothing to join');
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'share' })), async () => assert.deepEqual(await twice(memoryIn(b, from)), []));
});

test('the notes of a folder below go where Claude reads them, also into a repository', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(path.join(to, '.git'), { recursive: true });
  await fsp.mkdir(path.join(to, 'kiosk'));
  const kiosk = memoryIn(b, path.join(from, 'kiosk'));
  await fsp.mkdir(kiosk, { recursive: true });
  await fsp.writeFile(path.join(kiosk, 'screen.md'), 'The screen\n');
  await b.look();
  for (const mode of ['copy', 'move'] as const) {
    const plan = await planCarry(b.library, ask(b, from, to, { mode }));
    assert.match(plan.lines.find((one) => /kiosk/.test(one.what))!.detail, /from the root of the repository/);
    await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode })), async () => {
      assert.equal(await read(path.join(memoryIn(b, to), 'screen.md')), 'The screen\n');
      assert.equal(await there(memoryIn(b, path.join(to, 'kiosk'))), false);
    });
    await b.look();
  }
});

test('copy: a list that can’t be read is named, and pictures among the notes come along', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-map')];
  await copied(b, from, to);
  await fsp.writeFile(path.join(memoryIn(b, from), 'hall.png'), 'a picture');
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })).then((outcome) => {
    assert.equal(outcome.detail, '1 other file copied');
    return outcome;
  }), async () => assert.equal(await read(path.join(memoryIn(b, to), 'hall.png')), 'a picture'));
  const list = path.join(memoryIn(b, from), 'MEMORY.md');
  await fsp.chmod(list, 0o000);
  await b.look();
  const { left } = await carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' }));
  assert.ok(left?.includes(list));
});

test('it says when notes stay behind with their repository, and when a sharing ends', async (t) => {
  const b = await bench(t);
  const from = b.code('tide-clock');
  await fsp.mkdir(path.join(from, '.git'), { recursive: true });
  await fsp.mkdir(path.join(from, 'kiosk'), { recursive: true });
  await b.look();
  const said = async (request: CarryRequest): Promise<string> => (await planCarry(b.library, request)).problems.map((one) => one.text).join('\n');
  assert.match(await said(ask(b, path.join(from, 'kiosk'), b.code('harbour-clock'), { mode: 'copy' })), /Claude reads the notes of tide-clock here.*They stay there/);
  assert.doesNotMatch(await said(ask(b, from, b.code('harbour-clock'), { mode: 'copy' })), /stay there/);
  const share = await planCarry(b.library, ask(b, from, b.code('field-notes'), { mode: 'share' }));
  assert.ok(share.problems.some((one) => /^field-notes shares the memory of field-app today\. That ends/.test(one.text)));
  assert.deepEqual(share.lines.filter((one) => /joined/.test(one.what)).map((one) => one.detail), ['Of field-app, which keeps its own.']);
});

test('settings of the folders below come along, and never mix with those of a folder that is about to go', async (t) => {
  const b = await bench(t);
  const file = b.library.at.configFile;
  const settings = async (): Promise<Record<string, { allowedTools?: string[] } | undefined>> => JSON.parse(await read(file)).projects;
  const set = async (all: Record<string, unknown>): Promise<void> => {
    const config = JSON.parse(await read(file));
    config.projects = { ...all, ...config.projects };
    await fsp.writeFile(file, JSON.stringify(config));
    await b.look();
  };
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await set({ [path.join(from, 'kiosk')]: { allowedTools: ['Bash(kiosk)'] } });
  await fsp.mkdir(to);
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to, { mode: 'copy' })), async () => {
    assert.deepEqual((await settings())[path.join(to, 'kiosk')]?.allowedTools, ['Bash(kiosk)']);
  });

  const app = b.code('app');
  const [middle, deep] = [path.join(app, 'app'), path.join(app, 'app', 'app')];
  await fsp.mkdir(app, { recursive: true });
  await fsp.mkdir(b.data(middle));
  await fsp.writeFile(path.join(b.data(middle), '99999999-2222-4333-8444-555555555555.jsonl'), `${JSON.stringify({ type: 'user', cwd: middle, timestamp: '2026-03-14T10:00:00Z', message: { role: 'user', content: 'Up' } })}\n`);
  await set({ [deep]: { allowedTools: ['deep'] }, [middle]: { allowedTools: ['middle'] } });
  await carry(b.library, b.journal, ask(b, middle, app));
  assert.deepEqual([(await settings())[app]?.allowedTools, (await settings())[middle]?.allowedTools, (await settings())[deep]], [['middle'], ['deep'], undefined]);
});

test('move: a conversation that went on in both places keeps what belongs to it', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  await fsp.cp(b.data(from), b.data(to), { recursive: true });
  const ours = b.library.conversations(folderName(from)).find((one) => b.library.filesNow(folderName(from)).some((file) => file.sessionId === one.sessionId))!;
  const say = (words: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: words }, sessionId: ours.sessionId })}\n`;
  await fsp.appendFile(ours.path, say('went on here'));
  await fsp.appendFile(path.join(b.data(to), `${ours.sessionId}.jsonl`), say('went on there'));
  const agents = path.join(b.data(from), ours.sessionId, 'subagents');
  await fsp.mkdir(agents, { recursive: true });
  await fsp.writeFile(path.join(agents, 'agent-a1.jsonl'), say('only here'));
  await b.look();
  const files = b.library.filesNow(folderName(from)).filter((one) => one.sessionId === ours.sessionId).length;
  await thenUndo(b, () => carry(b.library, b.journal, ask(b, from, to)), async () => {
    const texts = await Promise.all(b.library.conversations(folderName(to)).map(async (one) => ({ id: one.sessionId, text: await read(one.path) })));
    const mine = texts.find((one) => one.text.includes('went on here'))!;
    assert.notEqual(mine.id, ours.sessionId);
    assert.ok(texts.find((one) => one.id === ours.sessionId)!.text.includes('went on there'));
    assert.match(await read(path.join(b.data(to), mine.id, 'subagents', 'agent-a1.jsonl')), new RegExp(mine.id));
    assert.equal(await there(path.join(b.data(to), ours.sessionId, 'subagents', 'agent-a1.jsonl')), false);
    assert.equal(b.library.filesNow(folderName(to)).filter((one) => one.sessionId === mine.id).length, files);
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
  assert.deepEqual((await b.journal.undo(activityId!)).stayed, [added]);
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
