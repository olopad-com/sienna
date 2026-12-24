/** What Windows and macOS do differently. Most of it can be tried anywhere, by saying that this is one of them. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import yazl from 'yazl';
import { bench, there } from './help.ts';
import { backup, previewRestore, restore } from '../src/core/backup.ts';
import { carry, planCarry } from '../src/core/carry.ts';
import { keyFor, keyLike, settingsOf } from '../src/core/config-file.ts';
import { copy } from '../src/core/files.ts';
import { pickFolder, suggestFolders } from '../src/core/find-folder.ts';
import { folderName, replaceFolder } from '../src/core/paths.ts';
import { undoChange } from '../src/core/undo.ts';
import type { CarryRequest, RestoreRequest } from '../src/core/types.ts';
import { openCommand, shorter } from '../src/ui/words.ts';

function on(t: TestContext, system: NodeJS.Platform): void {
  const real = process.platform;
  Object.defineProperty(process, 'platform', { value: system });
  t.after(() => Object.defineProperty(process, 'platform', { value: real }));
}
/** Where capitals make no difference. Windows stays what it is: its disk refuses what a Mac's allows. */
const anyCapitals: NodeJS.Platform = process.platform === 'win32' ? 'win32' : 'darwin';
const move = (from: string, to: string): CarryRequest => ({ projectId: folderName(from), to, mode: 'move', conversations: true, scratchpads: true, settings: true, updatePaths: true });
const back = (file: string, projectId: string, folder: string, more: Partial<RestoreRequest> = {}): RestoreRequest => ({ file, targets: [{ projectId, folder, include: true }], personal: false, settings: false, mode: 'add', ...more });
const everything = { scope: { kind: 'everything' as const }, conversations: true, scratchpads: true, dependencies: false, personal: false };

test('a folder that is chosen through a link is filed by its real path, as Claude Code does', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const [from, to, link] = [b.code('tide-clock'), b.code('harbour-clock'), path.join(b.root, 'link')];
  await fsp.symlink(b.code(''), link);
  const chosen = path.join(link, 'harbour-clock');
  assert.equal((await planCarry(b.library, move(from, chosen))).to, to);
  const file = path.join(b.root, 'all.sienna');
  await backup(b.library, everything, file, 'test');
  const { projectId, activityId } = await carry(b.library, b.journal, move(from, chosen));
  assert.deepEqual([projectId, await there(b.data(to)), await there(b.data(chosen))], [folderName(to), true, false]);
  await undoChange(b.library, b.journal, activityId!);
  await b.look();
  assert.equal((await restore(b.library, b.journal, back(file, folderName(from), path.join(link, 'new', 'clock')))).projectId, folderName(b.code('new/clock')), 'also when it is not there yet');
  await fsp.symlink(b.home, path.join(b.root, 'other'));
  b.library.at.homeDir = path.join(b.root, 'other');
  await b.look();
  const { projects } = await previewRestore(b.library, file);
  assert.ok(projects.find((one) => one.id === folderName(from))!.here.notes > 0, 'what is there already is found through a link too');
});

test('capitals make no other project on macOS and Windows', async (t) => {
  const b = await bench(t);
  const [here, id] = [b.code('harbour-map'), folderName(b.code('harbour-map'))];
  const file = path.join(b.root, 'all.sienna');
  await backup(b.library, everything, file, 'test');
  const { activityId } = await restore(b.library, b.journal, back(file, id, here, { mode: 'replace' }));
  await fsp.mkdir(path.join(b.configDir, 'sessions'), { recursive: true });
  await fsp.writeFile(path.join(b.configDir, 'sessions', '1.json'), JSON.stringify({ pid: process.pid, sessionId: crypto.randomUUID(), cwd: b.code('Harbour-Map') }));
  on(t, anyCapitals);
  await b.look();
  assert.equal(b.library.idOf(b.code('Harbour-Map')), id);
  assert.equal(b.library.project(id).running.length, 1);
  const again = b.code('Harbour-map');
  const { title, projectId } = await restore(b.library, b.journal, back(file, id, again));
  assert.deepEqual([title, projectId], ['Nothing was missing', id], 'no conversation is there twice');
  await assert.rejects(restore(b.library, b.journal, back(file, id, again, { mode: 'replace' })), /Claude Code is open/);
  await assert.rejects(undoChange(b.library, b.journal, activityId!), /Claude Code is open/);
  assert.match((await planCarry(b.library, move(here, b.code('field-app')))).problems.map((one) => one.text).join(), /Claude Code is open/);
  await fsp.mkdir(b.code('Harbour-Map'), { recursive: true });
  assert.equal((await carry(b.library, b.journal, { ...move(b.code('postcards'), b.code('Harbour-Map')), mode: 'copy' })).projectId, id);
  assert.equal(await pickFolder('-x-App', ['/x/app', '/x/App']), '/x/App', 'its own spelling goes first');
});

test('capitals hide nothing that was built on a change later', async (t) => {
  const b = await bench(t);
  on(t, anyCapitals);
  // On this disk they may be two folders. What counts is that Sienna takes them for one.
  const [to, same] = [b.code('New-Place'), b.data(b.code('new-place'))];
  await fsp.mkdir(to);
  const { activityId } = await carry(b.library, b.journal, { ...move(b.code('postcards'), to), mode: 'copy' });
  const link = path.join(b.data(b.code('reader')), 'memory');
  await fsp.mkdir(path.dirname(link));
  await fsp.symlink(path.join(same, 'memory'), link, 'junction');
  await assert.rejects(undoChange(b.library, b.journal, activityId!), /reads its memory from there/);
  await fsp.unlink(link);
  await fsp.mkdir(same, { recursive: true });
  await b.journal.run('Later', '', (change) => change.setAside(same));
  await assert.rejects(undoChange(b.library, b.journal, activityId!), /Undo “Later” first/);
});

test('VS Code’s c: and a terminal’s C: are one drive', async (t) => {
  const b = await bench(t);
  const id = 'c--code-app';
  await fsp.mkdir(path.join(b.library.at.projectsDir, id));
  await fsp.writeFile(path.join(b.library.at.projectsDir, id, '11111111-2222-4333-8444-555555555555.jsonl'), `${JSON.stringify({ type: 'user', cwd: 'c:\\code\\app', timestamp: '2026-03-14T10:00:00Z', message: { content: 'Hello' } })}\n`);
  await fsp.mkdir(path.join(b.library.at.projectsDir, 'c--code-bare', 'memory'), { recursive: true });
  await fsp.writeFile(path.join(b.library.at.projectsDir, 'c--code-bare', 'memory', 'one.md'), 'One\n');
  await fsp.writeFile(b.library.at.configFile, JSON.stringify({ projects: { 'c:\\code\\bare': {} } }));
  on(t, 'win32');
  await b.look();
  assert.equal(b.library.project('c--code-bare').folder, 'C:\\code\\bare', 'also when only the settings name it');
  assert.equal(b.library.project(id).folder, 'C:\\code\\app');
  assert.equal(b.library.idOf('C:\\code\\app'), id);
  assert.equal(b.library.conversations(id)[0]!.cwd, 'C:\\code\\app');
  const found = settingsOf({ projects: { 'C:\\code\\app': { allowedTools: ['Bash(ls)'] }, 'c:\\code\\app': { allowedTools: ['Read'] }, 'C:\\code\\apple': { allowedTools: ['Write'] } } }, 'C:\\code\\app');
  assert.deepEqual([found?.key, (found?.settings.allowedTools as string[]).sort()], ['C:\\code\\app', ['Bash(ls)', 'Read']], 'both are its settings');
  assert.equal(keyLike('C:\\code\\new', 'c:/code/app'), 'c:/code/new', 'who wrote it finds it again');
  assert.equal(keyLike('C:\\code\\new', 'C:/code/app'), 'C:/code/new');
  assert.equal(keyFor({ projects: { 'C:\\code\\new': {} } }, 'C:\\code\\new', 'c:/code/app'), 'C:\\code\\new', 'the entry that is there is the one to add to');
});

test('a folder of Windows is found in notes however it is written', () => {
  const to = 'D:\\new\\$&\\app';
  const { text, count } = replaceFolder('C:\\code\\my.app\\x, c:/code/my.app/x, "C:\\\\code\\\\my.app\\\\x", /c/code/my.app/x and C:\\Code\\my.app.', 'C:\\code\\my.app', to);
  assert.equal(text, 'D:\\new\\$&\\app\\x, D:/new/$&/app/x, "D:\\\\new\\\\$&\\\\app\\\\x", /d/new/$&/app/x and D:\\new\\$&\\app.');
  assert.equal(count, 5);
  for (const other of ['C:\\code\\my.app-2', 'C:\\code\\myxapp', 'D:\\code\\my.app', '/srv/c/code/my.app', 'xc:/code/my.app']) assert.equal(replaceFolder(other, 'C:\\code\\my.app', to).count, 0, other);
});

test('files whose names Windows refuses are left out, and it says so', async (t) => {
  const b = await bench(t);
  on(t, 'win32');
  const [session, at] = ['11111111-2222-4333-8444-555555555555', 'projects/-home-x-app'];
  const names = ['a:b.txt', 'what?.md', 'nul', 'Aux.txt', 'dot.', 'line\nbreak', 'console.txt', '.hidden'];
  const zip = new yazl.ZipFile();
  const project = { id: '-home-x-app', name: 'app', folder: '/home/x/app', notes: 0, sessions: [{ id: session, title: 't' }], scratchpadFiles: 0, bytes: 1, memoryLink: null };
  zip.addBuffer(Buffer.from(JSON.stringify({ format: 1, app: '', created: '2026-01-01', platform: 'linux', homeDir: '/home/x', scope: 'project', projects: [project], personal: [], links: [], files: names.length, bytes: 1 })), 'manifest.json');
  for (const name of names) zip.addBuffer(Buffer.from('x'), `${at}/${session}/tool-results/${name}`);
  zip.end();
  const file = path.join(b.root, 'odd.sienna');
  await new Promise((resolve) => zip.outputStream.pipe(fs.createWriteStream(file)).on('close', resolve));
  const to = b.code('river-map');
  const { detail } = await restore(b.library, b.journal, back(file, project.id, to));
  assert.deepEqual((await fsp.readdir(path.join(b.data(to), session, 'tool-results'))).sort(), ['.hidden', 'console.txt']);
  assert.match(detail, /^2 files added\. 6 files or folders were left out, because Windows doesn’t allow their names$/);
});

test('a junction is copied as one, which needs no administrator', async (t) => {
  const { root } = await bench(t);
  const [from, to, target] = ['from', 'to', 'target'].map((name) => path.join(root, name)) as [string, string, string];
  await fsp.mkdir(path.join(from, 'a'), { recursive: true });
  await fsp.mkdir(target);
  await fsp.writeFile(path.join(target, 'x'), 'x');
  await fsp.symlink(target, path.join(from, 'a', 'link'), 'junction');
  on(t, 'win32');
  const made = t.mock.method(fsp, 'symlink');
  await copy(from, to);
  assert.deepEqual(made.mock.calls.map((one) => one.arguments[2]), ['junction']);
  assert.ok((await fsp.lstat(path.join(to, 'a', 'link'))).isSymbolicLink());
  assert.ok(await there(path.join(to, 'a', 'link', 'x')));
});

test('a backup waits while a virus scanner looks at it', async (t) => {
  const b = await bench(t);
  on(t, 'win32');
  const { rename } = fsp;
  let held = 2;
  t.mock.method(fsp, 'rename', (from: string, to: string) => (held-- > 0 ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })) : rename(from, to)));
  const file = path.join(b.root, 'all.sienna');
  await backup(b.library, everything, file, 'test');
  assert.deepEqual([await there(file), await there(`${file}.part`)], [true, false]);
});

test('looking for a lost project makes macOS ask for nothing', async (t) => {
  const { home, code } = await bench(t);
  await fsp.mkdir(path.join(home, 'Documents', 'lost'), { recursive: true });
  await fsp.mkdir(path.join(home, 'work', 'lost'), { recursive: true });
  on(t, 'darwin');
  const folders = async (old: string): Promise<string[]> => (await suggestFolders(old, [], home, () => false)).map((one) => one.folder);
  assert.deepEqual(await folders(code('lost')), [path.join(home, 'work', 'lost')]);
  assert.ok((await folders(path.join(home, 'Documents', 'old', 'lost'))).includes(path.join(home, 'Documents', 'lost')), 'it was in there, so Claude Code has been allowed to look');
  await fsp.writeFile(path.join(home, 'Documents', 'plan.md'), 'x');
  assert.deepEqual(await suggestFolders(path.join(home, 'gone'), [path.join(home, 'gone', 'plan.md')], home, () => false), [], 'nor when it was beside them');
});

test('paths and commands for the terminal', () => {
  assert.equal(shorter('cat C:\\Users\\Anna\\app\\x.md C:\\Users\\Anna\\y', 'C:\\Users\\Anna\\app', 'C:\\Users\\Anna'), 'cat x.md ~\\y');
  assert.equal(shorter('cat /home/anna/app/x.md /home/anna/y', '/home/anna/app', '/home/anna'), 'cat x.md ~/y');
  assert.equal(shorter('ls /tmp', '', ''), 'ls /tmp');
  assert.equal(openCommand('/home/anna/app', false), 'cd /home/anna/app && claude');
  assert.equal(openCommand('/home/anna/it’s $HOME', false), 'cd \'/home/anna/it’s $HOME\' && claude');
  assert.equal(openCommand('/w/it\'s', false), 'cd \'/w/it\'\\\'\'s\' && claude');
  assert.equal(openCommand('C:\\Users\\Anna\\it\'s', true), 'cd \'C:\\Users\\Anna\\it\'\'s\'; claude');
});
