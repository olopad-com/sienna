/** Backups of a library that goes on being used, and restoring into one where other things have taken their place. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';
import yazl from 'yazl';
import { bench, read, snapshot, there, type Bench } from './help.ts';
import { backup, previewRestore, restore } from '../src/core/backup.ts';
import { sameContent } from '../src/core/files.ts';
import { folderName } from '../src/core/paths.ts';
import type { BackupOptions, Outcome, RestoreRequest } from '../src/core/types.ts';
import { undoChange } from '../src/core/undo.ts';
import { wordFor } from '../src/shared/sorts.ts';

const windows = process.platform === 'win32';
const canLock = !windows && process.getuid?.() !== 0;
const everything: BackupOptions = { scope: { kind: 'everything' }, conversations: true, scratchpads: true, dependencies: true, personal: true };
const fileFor = (b: Bench): string => path.join(path.dirname(b.root), 'test.sienna');
const save = (b: Bench, options: Partial<BackupOptions> = {}, meanwhile?: () => void): Promise<Outcome> => {
  let first = true;
  return backup(b.library, { ...everything, ...options }, fileFor(b), 'test', () => {
    if (first) meanwhile?.();
    first = false;
  });
};
const bringBack = async (b: Bench, more: Partial<RestoreRequest> = {}): Promise<Outcome> => {
  await b.look();
  const { projects } = await previewRestore(b.library, fileFor(b));
  return restore(b.library, b.journal, { file: fileFor(b), targets: projects.map((one) => ({ projectId: one.id, folder: one.suggestedFolder!, include: true })), personal: false, settings: false, mode: 'add', ...more });
};
/** The scratchpad of one conversation, and that conversation. */
const padOf = (b: Bench, name = 'tide-clock') => {
  const { scratchpad, sessionId, path: transcript } = b.library.conversations(folderName(b.code(name))).find((one) => one.scratchpad)!;
  return { pad: scratchpad!, sessionId, transcript };
};
const write = async (file: string, text = 'something'): Promise<void> => (await fsp.mkdir(path.dirname(file), { recursive: true }), fsp.writeFile(file, text));
const memory = (b: Bench, name: string): string => path.join(b.data(b.code(name)), 'memory');

test('a file that is written anew during a backup is in it whole', async (t) => {
  const b = await bench(t);
  const { sessionId } = padOf(b);
  const [task, large, settings] = [path.join(b.configDir, 'tasks', sessionId, '1.json'), path.join(b.configDir, 'tasks', sessionId, '2.json'), path.join(b.configDir, 'settings.json')];
  await write(task, '{"status":"pending"}');
  await write(large, `{"text":"${'long '.repeat(300_000)}","status":"pending"}`);
  const now = { [task]: '{"status":"in_progress","owner":"someone"}', [large]: `{"text":"${'long '.repeat(300_000)}","status":"in_progress"}`, [settings]: `{"model":"opus","more":"${'x'.repeat(500)}"}` };
  await save(b, {}, () => {
    for (const [file, text] of Object.entries(now)) fs.writeFileSync(file, text);
  });
  for (const file of Object.keys(now)) await fsp.rm(file);
  await bringBack(b, { personal: true });
  for (const [file, text] of Object.entries(now)) assert.equal(await read(file), text, file);
});

test('what can’t be saved is named, and nothing else is', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const at = (name: string): string => path.join(pad, 'zz', name);
  await write(at('ok.txt'));
  const { detail: before } = await save(b);
  assert.doesNotMatch(before, /saved/);
  const files = Number(/^\d+/.exec(before)?.[0]);

  // In a zip these are `../out.txt`, `folder/`, `./here.txt` and `two//slashes.txt`.
  const odd = ['..\\out.txt', 'folder\\', '.\\here.txt', 'two\\\\slashes.txt'];
  for (const name of odd) await write(at(name));
  await write(at('C:\\Users\\Anna\\note.txt'), 'comes back below folders of these names');
  const garbled = process.platform === 'linux' ? [Buffer.from('Gr\xfcn.txt', 'latin1'), Buffer.from('B\xfccher', 'latin1')] : [];
  if (garbled.length) {
    fs.writeFileSync(Buffer.concat([Buffer.from(`${at('')}/`), garbled[0]!]), 'x');
    fs.mkdirSync(Buffer.concat([Buffer.from(`${at('')}/`), garbled[1]!]));
  }
  if (canLock) {
    await write(at('listed/a.txt'));
    await write(at('listed/b.txt'));
    await fsp.chmod(at('listed'), 0o600); // Its files can be listed, but not looked at.
  }
  const { detail } = await save(b).finally(() => canLock && fsp.chmod(at('listed'), 0o700));
  assert.equal(Number(/^\d+/.exec(detail)?.[0]), files + 1, detail);
  assert.match(detail, new RegExp(`\\. ${odd.length + garbled.length + (canLock ? 2 : 0)} files or folders could not be saved: /.+ and others$`));
  await fsp.rm(at(''), { recursive: true });
  await bringBack(b);
  assert.deepEqual((await fsp.readdir(at(''))).sort(), ['C:', 'ok.txt']);
});

test('only what belongs in a backup is named when it can’t be read, and once', { skip: !canLock }, async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const { sessionId } = padOf(b);
  const other = b.library.conversations(id).find((one) => one.sessionId !== sessionId)!.sessionId;
  const [mine, theirs, notes] = [path.join(b.data(b.code('tide-clock')), sessionId), path.join(b.data(b.code('tide-clock')), other), memory(b, 'tide-clock')];
  for (const one of [mine, theirs]) await write(path.join(one, 'tool-results', 'a.txt'));
  const locked = async (folder: string, options: Partial<BackupOptions>): Promise<string> => {
    await fsp.chmod(folder, 0);
    return (await save(b, options).finally(() => fsp.chmod(folder, 0o700))).detail;
  };
  const session: Partial<BackupOptions> = { scope: { kind: 'session', projectId: id, sessionId } };
  for (const one of [theirs, path.join(theirs, 'tool-results'), notes]) assert.doesNotMatch(await locked(one, session), /saved/);
  for (const one of [mine, path.join(mine, 'tool-results'), path.dirname(mine)]) assert.ok((await locked(one, session)).endsWith(`. 1 file or folder could not be saved: ${one}`));
  assert.ok((await locked(notes, { scope: { kind: 'project', projectId: id } })).endsWith(`. 1 file or folder could not be saved: ${notes}`));
});

test('the overview promises no more than the backup holds', { skip: !canLock }, async (t) => {
  const b = await bench(t);
  const { transcript, pad } = padOf(b);
  const kept = (await previewRestore(b.library, (await save(b)).file!)).manifest;
  await fsp.chmod(transcript, 0);
  await write(path.join(pad, 'gone.txt'));
  await save(b, {}, () => fs.rmSync(path.join(pad, 'gone.txt')));
  const { manifest, projects } = await previewRestore(b.library, fileFor(b));
  const [before, now] = [kept, manifest].map((one) => one.projects.find(({ name }) => name === 'tide-clock')!);
  assert.deepEqual([manifest.files, now!.sessions.length, now!.scratchpadFiles, now!.notes], [kept.files - 1, before!.sessions.length - 1, before!.scratchpadFiles, before!.notes]);
  assert.equal(projects.reduce((sum, one) => sum + one.bytes, 0) < manifest.bytes, true);
  assert.deepEqual(manifest.personal.sort(), kept.personal.sort());
});

test('a pipe that takes the place of a file stops nothing', { skip: windows, timeout: 20_000 }, async (t) => {
  const b = await bench(t);
  const file = path.join(padOf(b).pad, 'zz-was-a-file');
  await write(file);
  const { detail } = await save(b, {}, () => (fs.rmSync(file), void execFileSync('mkfifo', [file])));
  assert.ok(detail.endsWith(`. 1 file or folder could not be saved: ${file}`), detail);
});

test('a backup needs no more memory for more files', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  for (let i = 0; i < 50; i++) await write(path.join(pad, 'many', `${i}.txt`), 'x'.repeat(1_000_000));
  v8.setFlagsFromString('--expose-gc');
  const collect = vm.runInNewContext('gc') as () => void;
  collect();
  const start = process.memoryUsage().external;
  const held: number[] = [];
  let next = 10_000_000;
  await backup(b.library, everything, fileFor(b), 'test', ({ task, done }) => {
    if (task !== 'Backing up' || done < next) return;
    next += 10_000_000;
    collect();
    held.push(process.memoryUsage().external - start);
  });
  assert.ok(held.length >= 4 && Math.max(...held) < 20_000_000, `${held.join(', ')} bytes held`);
});

test('a backup that fails says at which file, and gives its room back', async (t) => {
  const b = await bench(t);
  const file = path.join(padOf(b).pad, 'zz-large.bin');
  await write(file, 'x'.repeat(3_000_000));
  const real = fs.createReadStream;
  t.mock.method(fs, 'createReadStream', (at: string, options: { fd: number }) => {
    if (at !== '') return real(at, options);
    return Readable.from((async function* () {
      yield Buffer.alloc(1000);
      fs.closeSync(options.fd);
      throw new Error('EIO: i/o error, read');
    })());
  });
  await assert.rejects(save(b), (error: Error) => error.message === `${file} can’t be read (EIO: i/o error, read).`);
  assert.equal(await there(`${fileFor(b)}.part`), false);
  if (process.platform !== 'linux') return;
  const open = fs.readdirSync('/proc/self/fd').map((one) => { try { return fs.readlinkSync(`/proc/self/fd/${one}`); } catch { return ''; } });
  assert.deepEqual(open.filter((one) => one.includes(b.root) || one.includes('.sienna')), []);
});

test('what has taken the place of a folder is left alone, and everything else comes back', { skip: windows }, async (t) => {
  for (const now of ['file', 'dead link', 'link elsewhere'] as const) {
    const b = await bench(t);
    const { pad } = padOf(b);
    const elsewhere = path.join(path.dirname(b.root), 'elsewhere');
    await fsp.mkdir(path.join(pad, 'out', 'logs'), { recursive: true });
    await write(path.join(pad, 'out', 'a.txt'));
    await fsp.symlink('a.txt', path.join(pad, 'out', 'latest'));
    await fsp.mkdir(path.join(pad, 'only links'));
    await fsp.symlink('../out/a.txt', path.join(pad, 'only links', 'head'));
    await save(b);
    for (const name of ['out', 'only links']) {
      await fsp.rm(path.join(pad, name), { recursive: true });
      if (now === 'file') await write(path.join(pad, name), 'mine');
      else await fsp.symlink(elsewhere, path.join(pad, name));
    }
    if (now === 'link elsewhere') await fsp.mkdir(elsewhere);
    const lost = path.join(memory(b, 'harbour-map'), (await fsp.readdir(memory(b, 'harbour-map'))).find((one) => one !== 'MEMORY.md')!);
    await fsp.rm(lost);
    const before = await snapshot(path.dirname(b.root));

    const { detail, activityId, title } = await bringBack(b);
    assert.match(detail, /^1 file added, .+\. 4 files or folders were left out, because of what is in their place now: \/.+\/scratchpad\/out, \/.+\/scratchpad\/only links$/, now);
    assert.equal(title, 'harbour-map restored');
    assert.ok(await there(lost));
    if (now === 'link elsewhere') assert.deepEqual(await fsp.readdir(elsewhere), [], 'nothing is written through a link');
    await b.journal.undo(activityId!);
    assert.deepEqual(without(await snapshot(path.dirname(b.root)), 'app-data'), without(before, 'app-data'));

    await fsp.writeFile(lost, 'as it is now');
    await bringBack(b, { mode: 'replace' });
    assert.deepEqual([(await fsp.readdir(path.join(pad, 'out'))).sort(), await fsp.readlink(path.join(pad, 'only links', 'head'))], [['a.txt', 'latest', 'logs'], '../out/a.txt'], 'going back to the backup sets it aside');
  }
});
const without = (all: Record<string, string>, folder: string): Record<string, string> => Object.fromEntries(Object.entries(all).filter(([name]) => name.split(path.sep)[0] !== folder));

test('a restore can be undone where a file has taken the place of a folder it made', async (t) => {
  const b = await bench(t);
  const out = path.join(padOf(b).pad, 'out');
  await write(path.join(out, 'a.txt'));
  await save(b);
  await fsp.rm(out, { recursive: true });
  const before = await snapshot(b.root);
  const { activityId } = await bringBack(b);
  await fsp.rm(out, { recursive: true });
  await write(out, 'mine');
  assert.deepEqual((await b.journal.undo(activityId!)).stayed, []);
  assert.equal(await read(out), 'mine');
  await fsp.rm(out);
  assert.deepEqual(await snapshot(b.root), before);
});

test('nothing to add, and something in the way', { skip: windows }, async (t) => {
  const b = await bench(t);
  const out = path.join(padOf(b).pad, 'out');
  await write(path.join(out, 'a.txt'));
  await save(b);
  await fsp.rm(out, { recursive: true });
  await write(out, 'mine');
  const { title, detail, activityId } = await bringBack(b);
  assert.deepEqual([title, activityId, detail.replace(/^\d+/, 'N')], ['Nothing was added', null, `N files are already here. 1 file or folder was left out, because of what is in its place now: ${out}`]);
});

test('a skill whose link leads nowhere: the rest comes back, and going back to the backup brings the skill, too', { skip: windows }, async (t) => {
  const b = await bench(t);
  const [shared, skill] = [path.join(b.home, '.agents', 'skills', 'mine'), path.join(b.configDir, 'skills', 'mine')];
  await write(path.join(shared, 'SKILL.md'), 'how to');
  await fsp.mkdir(path.dirname(skill), { recursive: true });
  await fsp.symlink(shared, skill);
  await save(b);
  await fsp.rm(path.join(b.home, '.agents'), { recursive: true });
  const instructions = path.join(b.configDir, 'CLAUDE.md');
  await fsp.rm(instructions);
  const before = await snapshot(b.root);

  const added = await bringBack(b, { personal: true });
  assert.ok(added.detail.endsWith(`. 1 file or folder was left out, because of what is in its place now: ${skill}`), added.detail);
  assert.deepEqual([await there(instructions), await fsp.readlink(skill)], [true, shared]);
  await b.journal.undo(added.activityId!);
  assert.deepEqual(await snapshot(b.root), before);

  const replaced = await bringBack(b, { personal: true, mode: 'replace' });
  assert.equal(await read(path.join(skill, 'SKILL.md')), 'how to');
  assert.doesNotMatch(replaced.detail, /left out/);
  await b.journal.undo(replaced.activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('what is locked is left alone, and everything else comes back', { skip: !canLock }, async (t) => {
  const locked: string[] = [];
  t.after(() => Promise.all(locked.map((one) => fsp.chmod(one, 0o700).catch(() => undefined))));
  const b = await bench(t);
  const { pad } = padOf(b);
  const [store, instructions] = [path.join(path.dirname(b.root), 'store'), path.join(b.configDir, 'CLAUDE.md')];
  // Some people have their skills in a place where nothing can be written, such as the store of Nix.
  await write(path.join(store, 'SKILL.md'), 'how to');
  await fsp.mkdir(path.join(b.configDir, 'skills'), { recursive: true });
  await fsp.symlink(store, path.join(b.configDir, 'skills', 'mine'));
  await write(path.join(pad, 'cache', 'lost.txt'));
  await write(path.join(pad, 'cache', 'here.txt'));
  await save(b);
  await fsp.rm(path.join(pad, 'cache', 'lost.txt'));
  await fsp.rm(instructions);
  locked.push(store, path.join(pad, 'cache'));
  for (const one of locked) await fsp.chmod(one, 0o500);

  const before = await snapshot(b.root);
  const added = await bringBack(b, { personal: true });
  assert.ok(added.detail.endsWith(`. 1 file or folder was left out, because of what is in its place now: ${path.join(pad, 'cache')}`), added.detail);
  assert.deepEqual(added.restored?.filter((one) => one.left).map(({ name, written, left }) => [name, written, left]), [['tide-clock', 0, 1]]);
  assert.ok(await there(instructions));
  await b.journal.undo(added.activityId!);
  assert.deepEqual(await snapshot(b.root), before);

  const replaced = await bringBack(b, { personal: true, mode: 'replace' });
  assert.ok(replaced.detail.endsWith(`. 1 file or folder was left out, because of what is in its place now: ${path.join(b.configDir, 'skills', 'mine')}`), replaced.detail);
  assert.ok(await there(path.join(pad, 'cache', 'lost.txt')));
  await b.journal.undo(replaced.activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('notes come back although the project they were shared from is gone', async (t) => {
  for (const mode of ['add', 'replace'] as const) {
    const b = await bench(t);
    const id = folderName(b.code('field-notes'));
    await save(b, { scope: { kind: 'project', projectId: id } });
    await fsp.rm(b.data(b.code('field-app')), { recursive: true });
    const before = await snapshot(b.root);
    const { restored, activityId } = await bringBack(b, { mode });
    assert.deepEqual([restored?.[0]?.notes, (await fsp.readdir(memory(b, 'field-notes'))).length], [3, 3]);
    assert.equal((await fsp.lstat(memory(b, 'field-notes'))).isSymbolicLink(), false);
    // The link takes its place again, so what was written there since is kept with the change, and not said to be there.
    await fsp.writeFile(path.join(memory(b, 'field-notes'), 'later.md'), 'later');
    await fsp.utimes(path.join(memory(b, 'field-notes'), 'later.md'), new Date(), new Date(Date.now() + 5000));
    assert.deepEqual((await b.journal.undo(activityId!)).stayed, []);
    assert.deepEqual(await snapshot(b.root), before);
  }
});

test('a memory on a drive that is not there at the moment stays connected', { skip: windows }, async (t) => {
  const b = await bench(t);
  const [notes, drive] = [memory(b, 'harbour-map'), path.join(path.dirname(b.root), 'drive')];
  await fsp.rename(notes, drive);
  await fsp.symlink(drive, notes);
  await b.look();
  await save(b, { scope: { kind: 'project', projectId: folderName(b.code('harbour-map')) } });
  await fsp.rename(drive, `${drive} away`);
  const before = await snapshot(b.root);
  const { title, detail } = await bringBack(b);
  assert.equal(title, 'Nothing was added');
  assert.ok(detail.endsWith(`. 4 files or folders were left out, because of what is in their place now: ${notes}`), detail);
  assert.deepEqual(await snapshot(b.root), before);
});

test('notes in a folder come back beside a file that took its name', async (t) => {
  const b = await bench(t);
  const notes = memory(b, 'harbour-map');
  await write(path.join(notes, 'people', 'marta.md'), 'signs off');
  await fsp.appendFile(path.join(notes, 'MEMORY.md'), '\n- [Marta](people/marta.md)\n');
  await save(b);
  await fsp.rm(path.join(notes, 'people'), { recursive: true });
  await write(path.join(notes, 'people'), 'a file');
  await fsp.writeFile(path.join(notes, 'MEMORY.md'), '# Notes\n');
  await bringBack(b);
  assert.deepEqual([await read(path.join(notes, 'people')), await read(path.join(notes, 'people-2', 'marta.md'))], ['a file', 'signs off']);
  const index = await read(path.join(notes, 'MEMORY.md'));
  assert.match(index, /\(people-2\/marta\.md\)/);
  // Another note went on, too. Neither is added again and again.
  const other = path.join(notes, (await fsp.readdir(notes)).find((one) => one.endsWith('.md') && one !== 'MEMORY.md')!);
  await fsp.appendFile(other, 'more');
  assert.equal((await bringBack(b)).restored?.find((one) => one.written)?.notes, 1);
  const after = await snapshot(notes);
  assert.equal((await bringBack(b)).title, 'Nothing was missing');
  assert.deepEqual(await snapshot(notes), after);
});

test('undo works after going back to a backup where projects share a memory', async (t) => {
  const b = await bench(t);
  await save(b);
  const before = await snapshot(b.root);
  const { activityId } = await bringBack(b, { mode: 'replace' });
  await b.look();
  await undoChange(b.library, b.journal, activityId!);
  assert.deepEqual(await snapshot(b.root), before);

  // What was set aside here is a link that leads nowhere, so nobody could read the memory once it is back.
  await save(b, { scope: { kind: 'project', projectId: folderName(b.code('field-notes')) } });
  await fsp.rm(b.data(b.code('field-app')), { recursive: true });
  const again = await bringBack(b, { mode: 'replace' });
  const reader = memory(b, 'harbour-map');
  await fsp.rm(reader, { recursive: true });
  await fsp.symlink(memory(b, 'field-notes'), reader, 'junction');
  await b.look();
  await assert.rejects(undoChange(b.library, b.journal, again.activityId!), /harbour-map reads its memory from there/);
});

test('undoing a restore leaves a conversation that went on its links and empty folders', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad, transcript } = padOf(b);
  await write(path.join(pad, 'clone.git', 'HEAD'));
  await fsp.mkdir(path.join(pad, 'clone.git', 'refs', 'heads'), { recursive: true });
  await fsp.symlink('clone.git', path.join(pad, 'latest'));
  await save(b);
  const lose = async (): Promise<void> => {
    await fsp.rm(pad, { recursive: true });
    await fsp.rm(transcript);
  };
  for (const wentOn of [true, false]) {
    await lose();
    const { activityId } = await bringBack(b);
    const whole = await snapshot(pad);
    assert.ok('latest' in whole && path.join('clone.git', 'refs', 'heads') in whole);
    if (wentOn) await fsp.appendFile(transcript, '{"type":"user","message":{"content":"later"}}\n');
    if (wentOn) await fsp.utimes(transcript, new Date(), new Date(Date.now() + 5000));
    assert.deepEqual((await b.journal.undo(activityId!)).stayed, wentOn ? [transcript] : []);
    if (wentOn) assert.deepEqual(await snapshot(pad), whole);
    else assert.equal(await there(pad), false);
    if (!wentOn) return;
  }
});

test('restoring again finds what was restored before', async (t) => {
  const b = await bench(t);
  const [id, to] = [folderName(b.code('tide-clock')), b.code('river-map')];
  await fsp.mkdir(to);
  await save(b, { scope: { kind: 'project', projectId: id } });
  const targets = [{ projectId: id, folder: to, include: true }];
  await bringBack(b, { targets });
  await b.look();
  const first = b.library.conversations(folderName(to)).map((one) => one.sessionId).sort();
  assert.deepEqual([first.length, first.some((one) => b.library.conversations(id).some(({ sessionId }) => sessionId === one))], [3, false]);
  assert.equal((await bringBack(b, { targets })).title, 'Nothing was missing');

  // The same conversation in two projects, as after a data folder was copied by hand.
  const { transcript, sessionId } = padOf(b);
  await fsp.copyFile(transcript, path.join(b.data(b.code('harbour-map')), `${sessionId}.jsonl`));
  await b.look();
  await save(b);
  assert.equal((await bringBack(b)).title, 'Nothing was missing');
});

test('going back to a backup leaves alone what a conversation in another project needs', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const { transcript, sessionId } = padOf(b);
  const history = path.join(b.configDir, 'file-history', sessionId);
  await write(path.join(history, 'a@v1'));
  await fsp.copyFile(transcript, path.join(b.data(b.code('harbour-map')), `${sessionId}.jsonl`));
  await b.look();
  await save(b, { scope: { kind: 'project', projectId: id } });
  await write(path.join(history, 'a@v2'));
  await bringBack(b, { mode: 'replace' });
  assert.deepEqual((await fsp.readdir(history)).sort(), ['a@v1', 'a@v2']);
});

test('links and empty folders count for what they are', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  await fsp.rm(pad, { recursive: true });
  const [empty, link, inMemory] = [path.join(pad, 'logs'), path.join(pad, 'latest'), path.join(pad, 'app', 'memory', 'latest')];
  for (const one of [empty, path.dirname(inMemory)]) await fsp.mkdir(one, { recursive: true });
  await fsp.symlink('logs', link);
  await fsp.symlink('../../logs', inMemory);
  await b.look();
  await save(b);
  const saved = await snapshot(pad);

  await fsp.rmdir(empty);
  const { title, detail } = await bringBack(b, { personal: true });
  assert.equal(title, 'tide-clock restored');
  assert.match(detail, /^1 empty folder or link made again, \d+ already here and left alone\. \d+ projects were complete already$/);
  assert.deepEqual(await snapshot(pad), saved);

  await fsp.rm(pad, { recursive: true });
  await bringBack(b);
  assert.deepEqual(await snapshot(pad), saved, 'also below a folder that happens to be called memory');

  // Going back to the backup, where that is all there was.
  await write(path.join(pad, 'later.txt'));
  await fsp.rm(link);
  await fsp.symlink('later.txt', link);
  const before = await snapshot(b.root);
  const { activityId } = await bringBack(b, { mode: 'replace' });
  assert.deepEqual(await snapshot(pad), saved);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a conversation in two projects is saved once with what it needs', async (t) => {
  const b = await bench(t);
  const { transcript, sessionId } = padOf(b);
  await write(path.join(b.configDir, 'file-history', sessionId, 'a@v1'));
  await fsp.copyFile(transcript, path.join(b.data(b.code('harbour-map')), `${sessionId}.jsonl`));
  await b.look();
  const { detail } = await save(b);
  await fsp.rm(b.configDir, { recursive: true });
  await fsp.mkdir(path.join(b.configDir, 'projects'), { recursive: true });
  await fsp.rm(b.library.at.tempRoots[0]!, { recursive: true });
  const { detail: back } = await bringBack(b, { personal: true });
  assert.equal(/^\d+ files/.exec(back)?.[0], /^\d+ files/.exec(detail)?.[0]);
  assert.doesNotMatch(back, /already here/);
});

/** A backup as someone else could have made it. */
async function forge(b: Bench, manifest: object, entries: Record<string, string>): Promise<void> {
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify({ format: 1, app: '', created: '2026-01-01', platform: 'linux', homeDir: b.home, scope: 'everything', projects: [], personal: [], links: [], files: 1, bytes: 1, ...manifest })), 'manifest.json');
  for (const [name, content] of Object.entries(entries)) zip.addBuffer(Buffer.from(content), name);
  zip.end();
  await new Promise((resolve) => zip.outputStream.pipe(fs.createWriteStream(fileFor(b))).on('close', resolve));
}

test('dates and names at the edge of what a zip and a disk allow', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const [old, long, longest] = ['old.txt', `${'a'.repeat(240)}.txt`, `${'b'.repeat(251)}.txt`].map((name) => path.join(pad, name)) as [string, string, string];
  for (const file of [old, long, longest]) await write(file, 'as saved');
  await fsp.utimes(old, new Date(), new Date('1960-01-01'));
  await save(b);
  for (const mode of ['add', 'replace'] as const) {
    for (const file of [old, long, longest]) await fsp.rm(file, { force: true });
    const before = await snapshot(b.root);
    const { activityId } = await bringBack(b, { mode });
    for (const file of [old, long, longest]) assert.equal(await read(file), 'as saved');
    // Windows has no dates before 1970 for Node.js, which takes this one for a year still to come.
    if (!windows) assert.equal((await fsp.stat(old)).mtimeMs, 0);
    assert.deepEqual((await b.journal.undo(activityId!)).stayed, []);
    assert.deepEqual(await snapshot(b.root), before);
  }
  // Two hundred of these are allowed on a Mac, but not on Linux.
  await forge(b, {}, { [`personal/plans/${'計'.repeat(200)}.md`]: 'x', 'personal/plans/short.md': 'x' });
  const { detail } = await bringBack(b, { personal: true });
  if (process.platform === 'linux') assert.match(detail, /^1 file added\. 1 file or folder was left out, because this system doesn’t allow its name$/);
  assert.ok(await there(path.join(b.configDir, 'plans', 'short.md')));
});

test('files of the same name in two scratchpads of one conversation are both saved', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const second = path.join(b.root, 'another temp');
  const other = path.join(second, path.relative(b.library.at.tempRoots[0]!, pad));
  await write(path.join(pad, 'zz-plan.txt'), 'one');
  await write(path.join(other, 'zz-plan.txt'), 'two');
  b.library.at.tempRoots.push(second);
  await b.look();
  await save(b);
  for (const one of [pad, other]) await fsp.rm(one, { recursive: true });
  await bringBack(b);
  assert.deepEqual([await read(path.join(pad, 'zz-plan.txt')), await read(path.join(pad, 'zz-plan-2.txt'))], ['one', 'two']);
});

test('no link leads the backup to the sign-in data', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const [secret, swapped, instructions, dotfile] = [path.join(b.configDir, '.credentials.json'), path.join(pad, 'zz.txt'), path.join(b.configDir, 'CLAUDE.md'), path.join(b.home, 'dotfiles', 'CLAUDE.md')];
  await write(secret, '{"accessToken":"never-in-a-backup"}');
  await write(swapped);
  await write(dotfile, 'my own instructions');
  await fsp.rm(instructions);
  await fsp.symlink(dotfile, instructions);
  const { detail } = await save(b, {}, () => (fs.rmSync(swapped), fs.symlinkSync(secret, swapped)));
  assert.ok(detail.endsWith(`. 1 file or folder could not be saved: ${swapped}`), detail);
  assert.deepEqual((await previewRestore(b.library, fileFor(b))).manifest.personal.includes('CLAUDE.md'), true, 'a link to the instructions is followed');
  await fsp.rm(instructions);
  await fsp.symlink(secret, instructions);
  await save(b);
  assert.deepEqual((await previewRestore(b.library, fileFor(b))).manifest.personal.includes('CLAUDE.md'), false);
});

test('links and empty folders whose names can’t come back are named', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  await fsp.mkdir(path.join(pad, 'C:\\empty'));
  await write(path.join(pad, 'od\\d', 'real.txt'));
  await fsp.symlink('real.txt', path.join(pad, 'od\\d', 'latest'));
  assert.match((await save(b)).detail, /\. 2 files or folders could not be saved: /);
});

test('links in a linked skill come back', { skip: windows }, async (t) => {
  const b = await bench(t);
  const mine = path.join(b.home, 'mine');
  await write(path.join(mine, 'v2', 'x.md'));
  await fsp.mkdir(path.join(mine, 'refs'));
  await fsp.mkdir(path.join(b.configDir, 'skills'), { recursive: true });
  await fsp.symlink(mine, path.join(b.configDir, 'skills', 'mine'));
  for (const [at, target] of [['latest', 'v2'], [path.join('refs', 'x.md'), '../v2/x.md']] as const) await fsp.symlink(target, path.join(mine, at));
  await save(b);
  const before = await snapshot(mine);
  await fsp.rm(path.join(mine, 'latest'));
  await fsp.rm(path.join(mine, 'refs', 'x.md'));
  assert.equal((await bringBack(b, { personal: true })).title, 'Personal settings restored');
  assert.deepEqual(await snapshot(mine), before);
});

test('two forged backups can’t place a file outside through a linked skill', { skip: windows }, async (t) => {
  const b = await bench(t);
  const mine = path.join(b.home, 'mine');
  await write(path.join(mine, 'a', 'SKILL.md'));
  await fsp.mkdir(path.join(b.configDir, 'skills'), { recursive: true });
  await fsp.symlink(mine, path.join(b.configDir, 'skills', 'mine'));
  await write(path.join(b.home, '.profile'), 'my own');
  for (const mode of ['add', 'replace'] as const) {
    await forge(b, { links: [{ file: 'personal/skills/mine/a/up', target: '../..' }] }, { 'personal/skills/mine/a/x.md': 'x' });
    await bringBack(b, { personal: true, mode });
    assert.equal(await there(path.join(mine, 'a', 'up')), false);
    await forge(b, {}, { 'personal/skills/mine/a/up/.profile': 'planted', 'personal/skills/mine/a/up/planted.txt': 'planted' });
    await bringBack(b, { personal: true, mode });
    assert.equal(await read(path.join(b.home, '.profile')), 'my own');
    assert.equal(await there(path.join(b.home, 'planted.txt')), false);
    await fsp.rm(path.join(mine, 'a', 'up'), { recursive: true });
  }
});

test('going back to a backup in another folder leaves the first project as it is', async (t) => {
  const b = await bench(t);
  // Its scratchpad has the short name, which tells nothing of the project.
  const from = b.library.projects.find((one) => b.library.conversations(one.id).some((each) => each.scratchpad?.includes(`${path.sep}s${path.sep}`)))!;
  const { scratchpad } = b.library.conversations(from.id).find((one) => one.scratchpad)!;
  await save(b, { scope: { kind: 'project', projectId: from.id }, conversations: false });
  await write(path.join(scratchpad!, 'later.txt'));
  const before = await snapshot(scratchpad!);
  await fsp.mkdir(b.code('copy'));
  const { detail } = await bringBack(b, { mode: 'replace', targets: [{ projectId: from.id, folder: b.code('copy'), include: true }] });
  assert.match(detail, /files added/);
  assert.deepEqual(await snapshot(scratchpad!), before);
  await b.look();
  assert.equal(b.library.project(folderName(b.code('copy'))).files, Object.keys(before).length - 1, 'and what was restored is shown');
});

test('going back to a backup inside a repository keeps the notes of the repository', async (t) => {
  const b = await bench(t);
  const [mono, inside] = [b.code('mono'), path.join(b.code('mono'), 'packages', 'map')];
  await fsp.mkdir(path.join(mono, '.git'), { recursive: true });
  await fsp.mkdir(inside, { recursive: true });
  await write(path.join(memory(b, 'mono'), 'mono.md'), 'about all of it');
  const id = folderName(b.code('harbour-map'));
  await save(b, { scope: { kind: 'project', projectId: id } });
  const { restored } = await bringBack(b, { mode: 'replace', targets: [{ projectId: id, folder: inside, include: true }] });
  assert.equal(restored?.[0]?.notes, 3);
  assert.equal(await read(path.join(memory(b, 'mono'), 'mono.md')), 'about all of it');
});

test('one project’s locked or odd notes don’t keep the others’ from coming back', { skip: !canLock }, async (t) => {
  const locked: string[] = [];
  t.after(() => Promise.all(locked.map((one) => fsp.chmod(one, 0o700).catch(() => undefined))));
  for (const odd of ['memory locked', 'project locked', 'dead link', 'index is a folder'] as const) {
    const b = await bench(t);
    const [notes, lost] = [memory(b, 'harbour-map'), path.join(memory(b, 'tide-clock'), 'who-signs-off.md')];
    const note = path.join(notes, (await fsp.readdir(notes)).find((one) => one !== 'MEMORY.md')!);
    await save(b);
    await fsp.rm(lost);
    if (odd === 'project locked') await fsp.rm(notes, { recursive: true });
    else await fsp.rm(note);
    if (odd === 'dead link') await fsp.symlink('/nowhere/at/all.md', note);
    if (odd === 'index is a folder') await fsp.rm(path.join(notes, 'MEMORY.md')).then(() => fsp.mkdir(path.join(notes, 'MEMORY.md')));
    const lock = odd === 'memory locked' ? notes : odd === 'project locked' ? path.dirname(notes) : null;
    if (lock) await fsp.chmod(lock, 0o500), locked.push(lock);
    const before = await snapshot(b.root);
    const { detail, activityId } = await bringBack(b);
    assert.ok(await there(lost), odd);
    if (odd === 'dead link') assert.ok(await there(note.replace('.md', '-2.md')));
    else assert.ok(detail.includes(`left out, because of what is in ${odd === 'project locked' ? 'their' : 'its'} place now: ${lock ?? path.join(notes, 'MEMORY.md')}`), detail);
    await b.journal.undo(activityId!);
    assert.deepEqual(await snapshot(b.root), before, odd);
  }
});

test('what can’t be set aside stays, and everything else goes back to the backup', { skip: !canLock }, async (t) => {
  const locked: string[] = [];
  t.after(() => Promise.all(locked.map((one) => fsp.chmod(one, 0o700).catch(() => undefined))));
  for (const drive of ['the same', 'another'] as const) {
    const b = await bench(t);
    const { pad } = padOf(b);
    const note = path.join(memory(b, 'tide-clock'), 'who-signs-off.md');
    await save(b);
    await fsp.writeFile(note, 'later');
    await write(path.join(pad, 'later.txt'));
    const lock = drive === 'the same' ? path.dirname(pad) : path.join(pad, 'later.txt');
    await fsp.chmod(lock, drive === 'the same' ? 0o500 : 0);
    locked.push(lock);
    const real = fsp.rename;
    const far = (file: unknown): boolean => String(file).includes('app-data');
    const mock = t.mock.method(fsp, 'rename', (from: string, to: string) => (drive === 'another' && far(from) !== far(to) ? Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' })) : real(from, to)));
    const { detail, activityId } = await bringBack(b, { mode: 'replace' });
    assert.match(detail, /\. 38 files or folders were left out, because of what is in their place now: .+\/scratchpad$/);
    assert.notEqual(await read(note), 'later');
    assert.ok(await there(path.join(pad, 'later.txt')));
    await b.journal.undo(activityId!);
    mock.mock.restore();
    assert.equal(await read(note), 'later');
  }
});

test('a data folder that can’t be opened keeps nothing else from coming back', { skip: !canLock }, async (t) => {
  const b = await bench(t);
  await save(b);
  const [locked, note] = [b.data(b.code('tide-clock')), path.join(memory(b, 'harbour-map'), 'MEMORY.md')];
  t.after(() => fsp.chmod(locked, 0o700).catch(() => undefined));
  await fsp.rm(note);
  await fsp.chmod(locked, 0);
  for (const mode of ['add', 'replace'] as const) {
    const { detail, activityId } = await bringBack(b, { mode });
    assert.match(detail, /files? or folders? w(as|ere) left out, because of what is in (its|their) place now: .*tide-clock/);
    assert.equal(await there(note), true);
    await b.journal.undo(activityId!);
    assert.equal(await there(note), false);
  }
});

test('a skill that is a link to another one now gets its own files back, not the other one’s', { skip: windows }, async (t) => {
  const b = await bench(t);
  const skill = (name: string): string => path.join(b.configDir, 'skills', name, 'SKILL.md');
  for (const name of ['bar', 'foo']) await write(skill(name), name);
  await write(path.join(b.configDir, 'skills', 'foo', 'out', 'x.md'));
  await fsp.rm(path.join(b.configDir, 'skills', 'foo', 'out', 'x.md'));
  await save(b);
  // The empty folder has something in it now, by the very name that is used to find its place.
  await write(path.join(b.configDir, 'skills', 'foo', 'out', 'any'), 'mine');
  await bringBack(b, { personal: true, mode: 'replace' });
  assert.equal(await read(path.join(b.configDir, 'skills', 'foo', 'out', 'any')), 'mine');

  for (const elsewhere of [false, true]) {
    if (elsewhere) { // The other one is a link itself, to a folder shared with other tools.
      const shared = path.join(b.root, 'shared');
      await fsp.rename(path.dirname(skill('bar')), shared);
      await fsp.symlink(shared, path.dirname(skill('bar')));
    }
    await fsp.rm(path.dirname(skill('foo')), { recursive: true });
    await fsp.symlink('bar', path.dirname(skill('foo')));
    const before = await snapshot(b.root);
    const { activityId } = await bringBack(b, { personal: true, mode: 'replace' });
    assert.deepEqual([await read(skill('foo')), await read(skill('bar'))], ['foo', 'bar']);
    await b.journal.undo(activityId!);
    assert.deepEqual(await snapshot(b.root), before);
  }
});

test('something else in the very place of a file, a link or an empty folder is not taken for it', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const at = (name: string): string => path.join(pad, 'zz', name);
  for (const name of ['a.txt', 'b.txt', 'c.txt']) await write(at(name));
  await fsp.mkdir(at('logs'));
  await fsp.symlink('a.txt', at('latest'));
  await save(b);
  for (const name of ['a.txt', 'b.txt', 'logs', 'latest']) await fsp.rm(at(name), { recursive: true });
  await write(path.join(at('a.txt'), 'x'));
  await fsp.symlink('/nowhere/at/all', at('b.txt'));
  for (const name of ['logs', 'latest']) await write(at(name));
  const before = await snapshot(b.root);
  const { title, detail, restored } = await bringBack(b);
  assert.equal(title, 'Nothing was added');
  assert.match(detail, /4 files or folders were left out/);
  assert.equal(restored?.find((one) => one.name === 'tide-clock')?.left, 4);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a project that shares notes nobody has here says so', async (t) => {
  const b = await bench(t);
  await save(b);
  await fsp.rm(b.data(b.code('field-app')), { recursive: true });
  await fsp.unlink(memory(b, 'field-notes'));
  const id = folderName(b.code('field-notes'));
  const { title, detail } = await bringBack(b, { targets: [{ projectId: id, folder: b.code('field-notes'), include: true }] });
  assert.equal(title, 'Nothing was added');
  assert.match(detail, /^field-notes shared the notes of a project that is not here, and has none now$/);
});

test('conversations restored beside the first project are found again when that is gone', async (t) => {
  const b = await bench(t);
  const [id, to] = [folderName(b.code('tide-clock')), b.code('river-map')];
  await fsp.mkdir(to);
  await save(b, { scope: { kind: 'project', projectId: id } });
  const targets = [{ projectId: id, folder: to, include: true }];
  await bringBack(b, { targets });
  await fsp.rm(b.data(b.code('tide-clock')), { recursive: true });
  assert.equal((await bringBack(b, { targets })).title, 'Nothing was missing');
  await b.look();
  assert.equal(b.library.conversations(folderName(to)).length, 3);
});

test('a link to where everything lies is not followed, neither into a backup nor out of it', { skip: windows }, async (t) => {
  const b = await bench(t);
  const own = path.join(b.configDir, 'skills', 'own');
  await write(path.join(own, 'SKILL.md'), 'my own');
  const { detail: before } = await save(b);
  const links = { all: '../..', logs: '../projects', old: '../file-history', data: '..' };
  for (const [name, target] of Object.entries(links)) await fsp.symlink(target, path.join(b.configDir, 'skills', name));
  const { detail } = await save(b);
  assert.equal(/^[\d,]+ files?/.exec(detail)?.[0], /^[\d,]+ files?/.exec(before)?.[0], 'not one file more');
  assert.match(detail, /links to places outside these folders were left out/);

  await fsp.rm(own, { recursive: true });
  await fsp.symlink('../..', own);
  const home = await snapshot(b.root);
  const added = await bringBack(b, { targets: [], personal: true });
  assert.match(added.detail, /1 file or folder was left out, because of what is in its place now: .*own$/);
  assert.deepEqual(await snapshot(b.root), home);
  const replaced = await bringBack(b, { targets: [], personal: true, mode: 'replace' });
  assert.equal(await read(path.join(own, 'SKILL.md')), 'my own');
  assert.equal((await fsp.lstat(own)).isDirectory(), true);
  assert.equal(await there(path.join(b.home, 'SKILL.md')), false);
  await b.journal.undo(replaced.activityId!);
  assert.deepEqual(await snapshot(b.root), home);
});

test('two conversations whose scratchpads became one folder: what came back first stays', { skip: windows }, async (t) => {
  const b = await bench(t);
  const { pad, sessionId } = padOf(b);
  const id = folderName(b.code('tide-clock'));
  const other = b.library.conversations(id).find((one) => one.sessionId !== sessionId && !one.scratchpad)!.sessionId;
  const root = b.library.at.tempRoots[0]!;
  const [mine, theirs] = [path.join(root, id, sessionId, 'scratchpad'), path.join(root, id, other, 'scratchpad')];
  await write(path.join(mine, 'mine.txt'));
  await write(path.join(theirs, 'theirs.txt'));
  await b.look();
  await save(b);
  await fsp.rm(path.dirname(theirs), { recursive: true });
  await fsp.symlink(sessionId, path.dirname(theirs));
  const before = await snapshot(b.root);
  const { activityId } = await bringBack(b, { mode: 'replace' });
  for (const name of ['mine.txt', 'theirs.txt']) assert.equal(await there(path.join(mine, name)), true, name);
  assert.equal(await there(pad), true);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('restoring again into a data folder that is a link adds nothing', { skip: windows }, async (t) => {
  const b = await bench(t);
  await save(b, { scope: { kind: 'project', projectId: folderName(b.code('tide-clock')) } });
  await fsp.rm(b.data(b.code('tide-clock')), { recursive: true });
  await fsp.symlink(b.data(b.code('harbour-map')), b.data(b.code('tide-clock')));
  assert.match((await bringBack(b)).detail, /files added/);
  const once = await snapshot(b.root);
  for (const mode of ['add', 'add'] as const) assert.equal((await bringBack(b, { mode })).activityId, null);
  assert.deepEqual(await snapshot(b.root), once);
});

test('a list of notes that can’t be read is named, and everything else comes back', { skip: !canLock }, async (t) => {
  const b = await bench(t);
  await save(b);
  const list = path.join(memory(b, 'tide-clock'), 'MEMORY.md');
  t.after(() => fsp.chmod(list, 0o600).catch(() => undefined));
  await fsp.rm(memory(b, 'harbour-map'), { recursive: true });
  await fsp.chmod(list, 0o000);
  const { detail } = await bringBack(b);
  assert.match(detail, /1 file or folder was left out, because of what is in its place now: .*MEMORY\.md$/);
  assert.equal(await there(path.join(memory(b, 'harbour-map'), 'MEMORY.md')), true);
  if (process.platform !== 'linux') return;
  const open = (): number => fs.readdirSync('/proc/self/fd').length;
  const before = open();
  for (let i = 0; i < 10; i++) await assert.rejects(sameContent(path.join(b.configDir, 'settings.json'), list, 5));
  assert.equal(open(), before, 'and no file stays open');
});

test('settings restored again, also of two projects in one folder, change nothing', async (t) => {
  const b = await bench(t);
  const config = JSON.parse(await read(b.library.at.configFile));
  config.projects[b.code('harbour-map')] = { allowedTools: ['Read', 'Bash(make)'] };
  await fsp.writeFile(b.library.at.configFile, JSON.stringify(config));
  await save(b);
  const targets = ['harbour-map', 'tide-clock'].map((name) => ({ projectId: folderName(b.code(name)), folder: b.code('both'), include: true }));
  await bringBack(b, { settings: true, targets });
  const once = await read(b.library.at.configFile);
  assert.equal((await bringBack(b, { settings: true, targets })).activityId, null);
  assert.equal(await read(b.library.at.configFile), once);
  await bringBack(b, { settings: true, targets: [{ ...targets[0]!, folder: b.code('one') }] });
  assert.deepEqual(JSON.parse(await read(b.library.at.configFile)).projects[b.code('one')], { allowedTools: ['Read', 'Bash(make)'] });
  assert.equal((await bringBack(b, { settings: true, targets: [{ ...targets[0]!, folder: b.code('one') }] })).activityId, null);
});

test('an empty folder for dependencies comes back', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  await fsp.mkdir(path.join(pad, 'zz', 'node_modules'), { recursive: true });
  await save(b);
  await fsp.rm(pad, { recursive: true });
  await bringBack(b);
  assert.equal((await fsp.stat(path.join(pad, 'zz', 'node_modules'))).isDirectory(), true);
});

test('undo says what is in its way, and goes on when that is gone', async (t) => {
  const b = await bench(t);
  await save(b);
  const before = await snapshot(b.root);
  const { activityId } = await bringBack(b, { mode: 'replace' });
  const [folder, aside] = [b.data(b.code('tide-clock')), path.join(b.root, 'aside')];
  await fsp.rename(folder, aside);
  await fsp.writeFile(folder, 'a file');
  await assert.rejects(b.journal.undo(activityId!), (error: Error) => error.message === `${folder} is in the way, because a folder has to be there. Move or rename it, then try again.`);
  await fsp.rm(folder);
  await fsp.rename(aside, folder);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a file that only has the name of a conversation is no conversation', async (t) => {
  const b = await bench(t);
  await write(path.join(b.data(b.code('tide-clock')), '11111111-2222-4333-8444-555555555555'), 'something else');
  await save(b);
  await fsp.rm(b.data(b.code('tide-clock')), { recursive: true });
  const { restored } = await bringBack(b);
  await b.look();
  const project = b.library.project(folderName(b.code('tide-clock')));
  assert.equal(await there(path.join(b.data(b.code('tide-clock')), '11111111-2222-4333-8444-555555555555')), true);
  assert.equal(restored?.find((one) => one.id === project.id)?.conversations, project.conversations);
});

test('a link to shared notes that leads nowhere now leads to them again', async (t) => {
  for (const mode of ['add', 'replace'] as const) {
    const b = await bench(t);
    await save(b);
    const link = memory(b, 'field-notes');
    await fsp.unlink(link);
    await fsp.symlink(path.join(b.data(b.code('gone')), 'memory'), link, 'junction');
    const before = await snapshot(b.root);
    const { activityId } = await bringBack(b, { mode });
    assert.equal(await fsp.realpath(link), memory(b, 'field-app'));
    await b.journal.undo(activityId!);
    assert.deepEqual(await snapshot(b.root), before);
  }
});

test('folders and files may be called like something in JavaScript', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const names = ['constructor', 'toString', '__proto__'];
  for (const name of names) await write(path.join(pad, 'lib', name, `index.${name}`), name);
  await b.look();
  const id = folderName(b.code('tide-clock'));
  assert.equal((await b.library.files(id)).filter((one) => names.some((name) => one.file.endsWith(name))).length, 3);
  for (const name of names) assert.equal(wordFor({ file: `a.${name}`, area: 'scratchpad', look: 'text' }), 'Plain text');
  await save(b);
  await fsp.rm(path.join(pad, 'lib'), { recursive: true });
  await bringBack(b);
  for (const name of names) assert.equal(await read(path.join(pad, 'lib', name, `index.${name}`)), name);
});

const only = (b: Bench, ...names: string[]) => names.map((name) => ({ projectId: folderName(b.code(name)), folder: b.code(name), include: true }));
/** Goes back to the backup, lets the test look, and checks that undo brings everything back as it was. */
async function goBack(b: Bench, more: Partial<RestoreRequest>, check: (outcome: Outcome) => Promise<void>): Promise<void> {
  const before = await snapshot(b.root);
  const outcome = await bringBack(b, { mode: 'replace', ...more });
  await b.look();
  await check(outcome);
  if (outcome.activityId) await b.journal.undo(outcome.activityId);
  assert.deepEqual(await snapshot(b.root), before);
}

test('going back to a backup: two projects whose data is one folder both get their notes', { skip: windows }, async (t) => {
  const b = await bench(t);
  const all = (await Promise.all(['tide-clock', 'harbour-map'].map((name) => fsp.readdir(memory(b, name))))).flat();
  await save(b);
  await fsp.rm(b.data(b.code('tide-clock')), { recursive: true });
  await fsp.symlink(b.data(b.code('harbour-map')), b.data(b.code('tide-clock')));
  await goBack(b, { targets: only(b, 'tide-clock', 'harbour-map') }, async () => {
    assert.deepEqual((await fsp.readdir(memory(b, 'harbour-map'))).sort(), [...new Set(all)].sort());
  });
});

test('going back to a backup: a project that is part of a repository by now leaves the notes of that alone', async (t) => {
  const b = await bench(t);
  const [mono, map] = [b.code('mono'), path.join(b.code('mono'), 'packages', 'map')];
  await fsp.mkdir(map, { recursive: true });
  await fsp.cp(b.data(b.code('harbour-map')), b.data(map), { recursive: true });
  await b.look();
  await save(b, { scope: { kind: 'project', projectId: folderName(map) } });
  await fsp.mkdir(path.join(mono, '.git'), { recursive: true });
  await write(path.join(memory(b, 'mono'), 'mono.md'), 'about all of it');
  await goBack(b, { targets: [{ projectId: folderName(map), folder: map, include: true }] }, async () => {
    assert.equal(await read(path.join(memory(b, 'mono'), 'mono.md')), 'about all of it');
  });
});

test('going back to a backup: a memory that was shared then is shared again', async (t) => {
  const b = await bench(t);
  const [link, target] = [memory(b, 'field-notes'), memory(b, 'field-app')];
  await save(b);
  await fsp.rm(link);
  await write(path.join(link, 'later.md'), 'its own');
  await goBack(b, { targets: only(b, 'field-app', 'field-notes') }, async (outcome) => {
    assert.equal(await fsp.realpath(link), target);
    assert.match(outcome.detail, /field-notes connected to the shared notes again/);
  });
  // Only adding, its own notes stay. So does what came into its folder with another project.
  await b.look();
  await bringBack(b, { targets: only(b, 'field-app', 'field-notes') });
  assert.equal(await read(path.join(link, 'later.md')), 'its own');
  const targets = [...only(b, 'field-app'), { ...only(b, 'postcards')[0]!, folder: b.code('new') }, { ...only(b, 'field-notes')[0]!, folder: b.code('new') }];
  await goBack(b, { targets }, async () => assert.ok((await fsp.readdir(memory(b, 'new'))).length > 0 && !(await fsp.lstat(memory(b, 'new'))).isSymbolicLink()));
});

test('one project after the other on another computer: the second finds the notes it shares', async (t) => {
  const [here, b] = [await bench(t), await bench(t)];
  await save(here);
  await fsp.copyFile(fileFor(here), fileFor(b));
  for (const name of ['field-notes', 'field-app']) await fsp.rm(b.data(b.code(name)), { recursive: true });
  const target = (name: string) => [{ projectId: folderName(here.code(name)), folder: b.code(name), include: true }];
  await bringBack(b, { targets: target('field-app') });
  const { detail } = await bringBack(b, { targets: target('field-notes') });
  assert.doesNotMatch(detail, /not here/);
  assert.equal(await fsp.realpath(memory(b, 'field-notes')), memory(b, 'field-app'));
});

test('going back to a backup is refused while one of the conversations is open, wherever Claude Code works now', async (t) => {
  const b = await bench(t);
  const { sessionId } = padOf(b);
  await save(b);
  await write(path.join(b.configDir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId, cwd: path.join(b.code('tide-clock'), 'src'), name: 'drift' }));
  await assert.rejects(bringBack(b, { mode: 'replace', targets: only(b, 'tide-clock') }), /Claude Code is open/);
});

test('two versions of one conversation, both restored into one folder: the one that can’t be put there is named', async (t) => {
  const b = await bench(t);
  const { transcript, sessionId } = padOf(b);
  const longer = path.join(b.data(b.code('postcards')), `${sessionId}.jsonl`);
  await fsp.writeFile(longer, `${await read(transcript)}${JSON.stringify({ type: 'user', message: { content: 'only in postcards' } })}\n`);
  await b.look();
  await save(b);
  const targets = only(b, 'tide-clock', 'postcards').map((one) => ({ ...one, folder: b.code('both') }));
  const { detail, restored } = await bringBack(b, { targets });
  assert.match(detail, /1 file or folder was left out/);
  assert.equal(restored!.reduce((sum, one) => sum + one.left, 0), 1);
  assert.equal(new Set(restored!.map((one) => one.id)).size, 1);
});

test('on a system where capitals make no difference, two notes that only differ in them both come back', async (t) => {
  const b = await bench(t);
  const real = process.platform;
  const id = folderName(b.code('new'));
  await forge(b, { projects: [{ id, name: 'new', folder: b.code('new'), notes: 2, sessions: [], memoryLink: null, scratchpadFiles: 0, bytes: 2 }] }, { [`projects/${id}/memory/Plan.md`]: 'one', [`projects/${id}/memory/plan.md`]: 'two', [`projects/${id}/Readme`]: 'three', [`projects/${id}/README`]: 'four' });
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', { value: real }));
  await bringBack(b, { targets: only(b, 'new') });
  const notes = path.join(b.data(b.code('new')), 'memory');
  assert.deepEqual((await Promise.all((await fsp.readdir(notes)).map((one) => read(path.join(notes, one))))).sort(), ['one', 'two']);
});

test('going back to a backup says when nothing could be put back, and when the notes could not', { skip: !canLock }, async (t) => {
  const b = await bench(t);
  const data = b.data(b.code('harbour-map'));
  await save(b, { scratchpads: false });
  await fsp.chmod(data, 0o555);
  const nothing = await bringBack(b, { mode: 'replace', targets: only(b, 'harbour-map') });
  assert.deepEqual([nothing.title, nothing.activityId], ['Nothing was added', null]);
  assert.deepEqual(await b.journal.list(), []);
  await fsp.writeFile(path.join(memory(b, 'harbour-map'), 'chart-licence.md'), 'changed since');
  const { left } = (await bringBack(b, { mode: 'replace', targets: only(b, 'harbour-map') })).restored![0]!;
  assert.ok(left > 0);
  assert.match((await bringBack(b, { mode: 'replace', targets: only(b, 'harbour-map') })).detail, new RegExp(memory(b, 'harbour-map').replaceAll('/', '\\/')));
});

test('a scratchpad in another temp folder is found there again', async (t) => {
  const b = await bench(t);
  const { pad } = padOf(b);
  const other = path.join(b.root, 'first temp');
  await fsp.mkdir(other);
  b.library.at.tempRoots.unshift(other);
  await b.look();
  await save(b);
  const files = b.library.project(folderName(b.code('tide-clock'))).files;
  assert.equal((await bringBack(b, { targets: only(b, 'tide-clock') })).title, 'Nothing was missing');
  await write(path.join(pad, 'later.txt'));
  await goBack(b, { targets: only(b, 'tide-clock') }, async () => {
    assert.equal(b.library.project(folderName(b.code('tide-clock'))).files, files);
    assert.equal(await there(path.join(pad, 'later.txt')), false);
  });
});

test('going back to a backup brings its servers and tools, too', async (t) => {
  const b = await bench(t);
  const [file, key] = [b.library.at.configFile, b.code('tide-clock')];
  const set = async (change: (settings: Record<string, unknown>) => void): Promise<void> => {
    const config = JSON.parse(await read(file));
    change(config.projects[key]);
    await fsp.writeFile(file, JSON.stringify(config));
  };
  await save(b);
  const saved = JSON.parse(await read(file)).projects[key];
  await set((settings) => Object.assign(settings, { mcpServers: { tides: { command: 'changed-since' } }, allowedTools: ['Bash(rm *)'], hasTrustDialogAccepted: true }));
  await bringBack(b, { settings: true, targets: only(b, 'tide-clock') });
  assert.equal(JSON.parse(await read(file)).projects[key].mcpServers.tides.command, 'changed-since', 'adding leaves what is here');
  await bringBack(b, { mode: 'replace', settings: true, targets: only(b, 'tide-clock') });
  const now = JSON.parse(await read(file)).projects[key];
  assert.deepEqual([now.mcpServers, now.allowedTools, now.hasTrustDialogAccepted], [saved.mcpServers, saved.allowedTools, true]);
});

test('a result says what came back, also when no file was missing', async (t) => {
  const b = await bench(t);
  await save(b);
  assert.equal((await bringBack(b, { targets: only(b, 'field-notes') })).detail, 'Everything in it is already here');
  await fsp.rm(memory(b, 'field-notes'));
  assert.equal((await bringBack(b, { targets: only(b, 'field-notes') })).detail, 'field-notes connected to the shared notes again');
  const list = path.join(memory(b, 'harbour-map'), 'MEMORY.md');
  await fsp.writeFile(list, (await read(list)).split('\n').slice(0, -2).join('\n'));
  assert.match((await bringBack(b, { targets: only(b, 'harbour-map') })).detail, /^missing lines added to the list of notes, \d+ already here/);
  const { projects } = await previewRestore(b.library, fileFor(b));
  for (const one of projects) assert.equal(one.notes, b.library.project(one.id).notes, one.name);
});
