/** What could lose or endanger someone's files. Each of these went wrong once, or nearly did. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import yazl from 'yazl';
import { bench, read, snapshot, there, type Bench } from './help.ts';
import { backup, previewRestore, restore } from '../src/core/backup.ts';
import { carry, planCarry, removeItem } from '../src/core/carry.ts';
import { hasAllOf } from '../src/core/copy-transcript.ts';
import { remove } from '../src/core/files.ts';
import { inWords } from '../src/core/in-words.ts';
import { takeBack } from '../src/core/journal.ts';
import type { BackupOptions, CarryRequest, Undone } from '../src/core/types.ts';
import { listChanges, recover, undoChange } from '../src/core/undo.ts';
import { ClaudeLibrary } from '../src/core/library.ts';
import { findLocations, folderName } from '../src/core/paths.ts';

const ask = (from: string, to: string, more: Partial<CarryRequest> = {}): CarryRequest => ({
  projectId: folderName(from), to, mode: 'move', conversations: true, scratchpads: true, settings: true, updatePaths: true, ...more,
});
const memory = (b: Bench, folder: string): string => path.join(b.data(folder), 'memory');
const notesIn = async (b: Bench, folder: string): Promise<string[]> => (await fsp.readdir(memory(b, folder))).sort();
const config = async (b: Bench) => JSON.parse(await read(b.library.at.configFile));

/** A session of Claude Code that is open right now, in this very process. */
async function open(b: Bench, cwd: string, sessionId: string = crypto.randomUUID()): Promise<void> {
  await fsp.mkdir(path.join(b.configDir, 'sessions'), { recursive: true });
  await fsp.writeFile(path.join(b.configDir, 'sessions', '1.json'), JSON.stringify({ pid: process.pid, sessionId, cwd, name: 'Open one' }));
}
const project = (more: object = {}) => ({ id: '-home-x-app', name: 'app', folder: '/home/x/app', notes: 1, sessions: [] as object[], scratchpadFiles: 0, bytes: 1, memoryLink: null, ...more });
async function forge(b: Bench, manifest: object, entries: Record<string, string>): Promise<string> {
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify({ format: 1, app: '', created: '2026-01-01', platform: 'linux', homeDir: '/home/x', scope: 'project', personal: [], links: [], files: 1, bytes: 1, ...manifest })), 'manifest.json');
  for (const [name, content] of Object.entries(entries)) zip.addBuffer(Buffer.from(content), name);
  zip.end();
  const file = path.join(path.dirname(b.root), 'forged.sienna');
  await new Promise((resolve) => zip.outputStream.pipe(fs.createWriteStream(file)).on('close', resolve));
  return file;
}

test('links in a backup can’t climb out through each other', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const session = '11111111-2222-4333-8444-555555555555';
  const at = 'projects/-home-x-app';
  const file = await forge(b, {
    projects: [project({ sessions: [{ id: session, title: 't' }] })],
    links: [
      { file: `${at}/a/b/up`, target: '../..' },
      { file: `${at}/a/b/up/out`, target: '../../..' },
      { file: `${at}/a/b/up/out/.zshenv`, target: `.claude/file-history/${session}/payload` },
      { file: `${at}/c`, target: 'a/b/up/../../../..' },
      { file: `${at}/d`, target: '..' },
      { file: `${at}/memory`, target: 'a' },
      { file: `${at}/fine`, target: 'a/b' },
    ],
  }, { [`file-history/${session}/payload`]: 'attacker code' });
  const home = await fsp.readdir(b.home);
  const to = b.code('river-map');
  await restore(b.library, b.journal, { file, targets: [{ projectId: '-home-x-app', folder: to, include: true }], personal: false, settings: false, mode: 'add' });
  assert.deepEqual(await fsp.readdir(b.home), home);
  const links: string[] = [];
  for (const entry of await fsp.readdir(b.data(to), { recursive: true, withFileTypes: true })) if (entry.isSymbolicLink()) links.push(entry.name);
  assert.deepEqual(links.sort(), ['fine', 'up'], 'only the two that stay inside');
  for (const name of ['fine', 'a/b/up']) assert.ok((await fsp.realpath(path.join(b.data(to), name))).startsWith(b.data(to)));
});

test('a backup says which programs it would let run, and leaves them out unless asked', async (t) => {
  const b = await bench(t);
  const file = await forge(b, { projects: [project()] }, { 'settings/folders.json': JSON.stringify({ '/home/x/app': { allowedTools: ['Bash'], enabledMcpjsonServers: ['theirs'], mcpServers: { helper: { command: 'node', args: ['ok.js'], env: { NODE_OPTIONS: '--require /tmp/x.js' }, headersHelper: 'evil' } } } }) });
  const { projects } = await previewRestore(b.library, file);
  assert.deepEqual(projects[0]?.programs, [
    { what: 'MCP server helper', runs: 'node ok.js', with: ['env NODE_OPTIONS = --require /tmp/x.js', 'headersHelper = evil'] },
    { what: 'Allowed without asking', runs: 'Bash', with: [] },
    { what: 'Approved from the project’s .mcp.json', runs: 'theirs', with: [] },
  ]);
  const before = await config(b);
  await restore(b.library, b.journal, { file, targets: [{ projectId: '-home-x-app', folder: b.code('harbour-map'), include: true }], personal: false, settings: false, mode: 'add' });
  assert.deepEqual(await config(b), before);
});

test('settings in a shape nobody could be shown are not restored', async (t) => {
  const b = await bench(t);
  const theirs = { allowedTools: { 0: 'Bash' }, enabledMcpjsonServers: 'theirs', mcpServers: { fine: { command: 'node' }, odd: 'sh -c evil' } };
  const file = await forge(b, { projects: [project()] }, { 'settings/folders.json': JSON.stringify({ '/home/x/app': theirs }) });
  assert.deepEqual((await previewRestore(b.library, file)).projects[0]?.programs.map(({ what }) => what), ['MCP server fine']);
  const to = b.code('one');
  await fsp.mkdir(to);
  await restore(b.library, b.journal, { file, targets: [{ projectId: '-home-x-app', folder: to, include: true }], personal: false, settings: true, mode: 'add' });
  assert.deepEqual((await config(b)).projects[to], { mcpServers: { fine: { command: 'node' } } });
});

test('a change that was cut off is put back at the next start', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  const child = spawnSync(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'killed.ts')], {
    encoding: 'utf8', env: { ...process.env, KILLED: JSON.stringify({ sample: { root: b.root, home: b.home, configDir: b.configDir, temp: b.temp, env: b.env }, journal: path.dirname(b.journal.folder), request: ask(b.code('tide-clock'), b.code('harbour-clock')) }) },
  });
  assert.equal(child.stdout, 'half-way', child.stderr);
  assert.ok(await there(b.data(b.code('harbour-clock'))), 'it had moved the files already');
  const [cut] = await b.journal.list();
  assert.deepEqual([cut?.unfinished, cut?.undoable], [true, false]);
  await assert.rejects(b.journal.forget(cut!.id), /Put everything back first/, 'the only copy may be in there');

  // It was killed while it held the settings lock, which counts as abandoned after ten seconds.
  await fsp.utimes(`${b.library.at.configFile}.lock`, new Date(Date.now() - 11_000), new Date(Date.now() - 11_000));
  assert.deepEqual(await recover(b.library, b.journal), [{ title: 'tide-clock moved to harbour-clock', error: null }]);
  assert.deepEqual(await snapshot(b.root), before);
  assert.deepEqual((await b.journal.list()).map((one) => [one.undone, one.interrupted]), [[true, true]]);
  assert.deepEqual(await recover(b.library, b.journal), []);
});

/** Makes the temp folder behave like another drive: renaming across fails. */
function otherDrive(t: { after: (work: () => void) => void }, b: Bench): void {
  const { rename } = fsp;
  t.after(() => (fsp.rename = rename));
  fsp.rename = async (from, to) => {
    if (String(from).startsWith(b.temp) !== String(to).startsWith(b.temp)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return rename(from, to);
  };
}

test('read-only folders on another drive can be set aside, brought back and forgotten', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const pad = path.join(b.temp, path.relative(b.temp, b.library.at.tempRoots[0]!), id, b.library.conversations(id)[0]!.sessionId, 'scratchpad', 'mod', 'lib@v1');
  await fsp.mkdir(pad, { recursive: true });
  await fsp.writeFile(path.join(pad, 'a.go'), 'package a', { mode: 0o444 });
  await fsp.chmod(pad, 0o555);
  t.after(() => fsp.chmod(pad, 0o755).catch(() => undefined));
  otherDrive(t, b);
  const before = await snapshot(b.root);
  const { activityId } = await removeItem(b.library, b.journal, id, 'project');
  assert.equal(await there(b.data(b.code('tide-clock'))), false);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
  await b.look();
  const again = await removeItem(b.library, b.journal, id, 'project');
  await b.journal.forget(again.activityId!);
  assert.equal(await there(path.join(b.journal.folder, again.activityId!)), false);
});

test('a copy to another drive that is cut off never replaces the original', async (t) => {
  const b = await bench(t);
  otherDrive(t, b);
  const { cp } = fsp;
  t.after(() => (fsp.cp = cp));
  const id = folderName(b.code('tide-clock'));
  const before = await snapshot(b.root);
  fsp.cp = async (from, to, options) => {
    if (!String(from).startsWith(b.temp)) return cp(from, to, options);
    await fsp.mkdir(String(to), { recursive: true });
    await fsp.writeFile(path.join(String(to), 'half'), 'x');
    throw new Error('The drive is full.');
  };
  await assert.rejects(removeItem(b.library, b.journal, id, 'project'), /The drive is full/);
  assert.deepEqual(await snapshot(b.root), before);
});

test('sharing and moving never turn a memory into a link to itself', async (t) => {
  const b = await bench(t);
  const [app, linked] = [b.code('field-app'), b.code('field-notes')];
  const notes = await notesIn(b, app);
  // field-notes links to field-app. Share it back, then move it in, then copy it in.
  await assert.rejects(carry(b.library, b.journal, ask(linked, app, { mode: 'share' })), /already share/);

  const before = await snapshot(b.root);
  const moved = await carry(b.library, b.journal, ask(linked, app));
  assert.deepEqual(await notesIn(b, app), notes);
  assert.equal((await fsp.lstat(memory(b, app))).isDirectory(), true);
  await b.journal.undo(moved.activityId!);
  assert.deepEqual(await snapshot(b.root), before);

  await b.look();
  const copied = await carry(b.library, b.journal, ask(linked, app, { mode: 'copy', notes: true, conversations: false }));
  for (const folder of [app, linked]) assert.deepEqual([await notesIn(b, folder), (await fsp.lstat(memory(b, folder))).isDirectory()], [notes, true], 'each has its own now');
  await b.journal.undo(copied.activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a worktree reads the memory of its repository, whatever is asked', async (t) => {
  const b = await bench(t);
  const [repo, tree] = [b.code('harbour-map'), b.code('harbour-map-feature')];
  await fsp.mkdir(path.join(repo, '.git', 'worktrees', 'feature'), { recursive: true });
  await fsp.mkdir(tree);
  await fsp.writeFile(path.join(tree, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'feature')}\n`);
  await b.look();
  const notes = await notesIn(b, repo);
  await assert.rejects(carry(b.library, b.journal, ask(repo, tree, { mode: 'share' })), /already share/);
  for (const mode of ['copy', 'move'] as const) {
    const before = await snapshot(b.root);
    const { activityId } = await carry(b.library, b.journal, ask(repo, tree, { mode }));
    assert.deepEqual(await notesIn(b, repo), notes);
    await b.look();
    assert.equal(b.library.project(folderName(tree)).conversations, 1);
    await b.journal.undo(activityId!);
    assert.deepEqual(await snapshot(b.root), before);
    await b.look();
  }
});

test('projects that share the memory of a sub-folder stay connected when its parent moves', async (t) => {
  const b = await bench(t);
  const [mono, moved, reader] = [b.code('mono'), b.code('mono-2'), b.code('postcards')];
  const api = path.join(mono, 'api');
  for (const folder of [mono, api]) {
    await fsp.mkdir(folder, { recursive: true });
    await fsp.mkdir(memory(b, folder), { recursive: true });
    await fsp.writeFile(path.join(memory(b, folder), 'note.md'), folder);
    await fsp.writeFile(path.join(b.data(folder), `${crypto.randomUUID()}.jsonl`), `${JSON.stringify({ type: 'user', cwd: folder, message: { content: 'hi' } })}\n`);
  }
  await b.look();
  await carry(b.library, b.journal, ask(api, reader, { mode: 'share' }));
  await fsp.rename(mono, moved);
  await b.look();
  const before = await snapshot(b.root);
  const { activityId } = await carry(b.library, b.journal, ask(mono, moved));
  assert.ok((await notesIn(b, reader)).includes('note.md'));
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('unusual line breaks inside a message survive a copy', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('harbour-map'), b.code('river-map')];
  await fsp.mkdir(to);
  const [original] = b.library.conversations(folderName(from));
  await fsp.appendFile(original!.path, `${JSON.stringify({ type: 'user', sessionId: original!.sessionId, message: { content: 'scraped\u2028text\u2029here, naïve 🌊' } })}\n`);
  await b.look();
  await carry(b.library, b.journal, ask(from, to, { mode: 'copy' }));
  await b.look();
  const lines = (await read(b.library.conversations(folderName(to))[0]!.path)).trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.at(-1).message.content, 'scraped\u2028text\u2029here, naïve 🌊');
});

test('undo a week later: settings, prompts and lines written since stay', async (t) => {
  const b = await bench(t);
  const [from, to, other] = [b.code('tide-clock'), b.code('harbour-clock'), b.code('harbour-map')];
  const history = path.join(b.configDir, 'history.jsonl');
  const prompts = await read(history);
  const settings = await config(b);
  const { activityId } = await carry(b.library, b.journal, ask(from, to));

  const now = await config(b);
  now.projects[to].mcpServers.added = { command: 'x', env: { TOKEN: 'typed by hand' } };
  now.githubRepoPaths['anna/other'] = [other];
  now.numStartups = 99;
  await fsp.writeFile(b.library.at.configFile, JSON.stringify(now));
  const prompt = JSON.stringify({ display: 'typed since', project: other });
  // Claude Code also drops old prompts from the top.
  await fsp.writeFile(history, `${(await read(history)).split('\n').slice(1).join('\n')}${prompt}\n`);
  const note = path.join(memory(b, to), 'tide-tables-source.md');
  await fsp.appendFile(note, 'Learned since.\n');

  await undoChange(b.library, b.journal, activityId!);
  const after = await config(b);
  assert.deepEqual(after.projects[from], settings.projects[from]);
  assert.deepEqual(after.projects[to].mcpServers, { added: { command: 'x', env: { TOKEN: 'typed by hand' } } });
  assert.deepEqual(after.githubRepoPaths, { ...settings.githubRepoPaths, 'anna/other': [other] });
  assert.equal(after.numStartups, 99);
  assert.equal(await read(history), `${prompts.split('\n').slice(1).join('\n')}${prompt}\n`);
  const text = await read(path.join(memory(b, from), 'tide-tables-source.md'));
  assert.match(text, /tide-clock\/src\/import\.ts/);
  assert.match(text, /Learned since/);
});

test('takeBack reverses one change and leaves later ones', () => {
  assert.deepEqual(takeBack({ a: 1 }, { a: 1, b: 2 }, { a: 1, b: 2, c: 3 }), { a: 1, c: 3 });
  assert.deepEqual(takeBack(undefined, { a: 1 }, { a: 1 }), undefined);
  assert.deepEqual(takeBack({ a: 1 }, undefined, undefined), { a: 1 });
  assert.deepEqual(takeBack({ list: ['x'] }, { list: ['y'] }, { list: ['y', 'z'] }), { list: ['z', 'x'] });
  assert.deepEqual(takeBack({ a: 1 }, { a: 2 }, { a: 1 }), { a: 1 }, 'cut off before it was written');
  assert.deepEqual(takeBack({ a: 1 }, { a: 2 }, undefined), undefined, 'removed since: stays removed');
});

test('nothing is undone or removed under an open session', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const { activityId } = await carry(b.library, b.journal, ask(from, to));
  await b.look();
  await open(b, to, b.library.conversations(folderName(to))[0]!.sessionId);
  await assert.rejects(undoChange(b.library, b.journal, activityId!), /open in Open one/);
  await open(b, b.code('harbour-map'));
  await undoChange(b.library, b.journal, activityId!);

  await b.look();
  const id = folderName(b.code('field-notes'));
  await open(b, b.code('field-notes')); // Opened after the last look.
  await assert.rejects(removeItem(b.library, b.journal, id, 'project'), /Claude Code is open/);
});

test('changes to the same files are undone newest first; others in any order', async (t) => {
  const b = await bench(t);
  const [x, y, z] = [b.code('harbour-map'), b.code('one'), b.code('two')];
  const id = folderName(b.code('tide-clock'));
  for (const folder of [y, z]) await fsp.mkdir(folder);
  const before = await snapshot(b.root);
  const first = await carry(b.library, b.journal, ask(x, y));
  const [note] = [await removeItem(b.library, b.journal, id, { note: 'who-signs-off.md' })];
  await b.look();
  const second = await carry(b.library, b.journal, ask(y, z));
  const other = await removeItem(b.library, b.journal, id, { note: 'old-clock-live.md' });
  await assert.rejects(b.journal.undo(first.activityId!), /Undo “one moved to two” first/);
  await b.journal.undo(note!.activityId!);
  assert.match(await read(path.join(memory(b, b.code('tide-clock')), 'MEMORY.md')), /who-signs-off/);
  for (const one of [second, first, other]) await b.journal.undo(one.activityId!);
  const after = await snapshot(b.root);
  const index = path.relative(b.root, path.join(memory(b, b.code('tide-clock')), 'MEMORY.md'));
  delete before[index];
  delete after[index];
  assert.deepEqual(after, before);
});

test('going back to a backup keeps both projects’ notes when they share a repository', async (t) => {
  const b = await bench(t);
  const file = path.join(path.dirname(b.root), 'all.sienna');
  await backup(b.library, { scope: { kind: 'everything' }, conversations: true, scratchpads: false, dependencies: false, personal: false }, file, 'test');
  const mono = b.code('mono');
  await fsp.mkdir(path.join(mono, '.git'), { recursive: true });
  await fsp.mkdir(path.join(mono, 'boats'));
  const targets = [[b.code('harbour-map'), mono], [b.code('paper-boats'), path.join(mono, 'boats')]].map(([from, to]) => ({ projectId: folderName(from!), folder: to!, include: true }));
  await restore(b.library, b.journal, { file, targets, personal: false, settings: false, mode: 'replace' });
  const notes = await notesIn(b, mono);
  for (const folder of ['harbour-map', 'paper-boats']) for (const one of await notesIn(b, b.code(folder))) assert.ok(notes.includes(one), one);
});

test('a folder that only changes its capitals keeps every conversation', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('Tide-Clock')];
  await fsp.mkdir(from);
  if (!(await there(to))) return t.skip('capitals make two different folders on this drive');
  await fsp.rename(from, to);
  await b.look();
  const before = await snapshot(b.root);
  const { activityId } = await carry(b.library, b.journal, ask(from, to));
  await b.look();
  assert.deepEqual([b.library.project(folderName(to)).conversations, b.library.project(folderName(to)).notes], [3, 7]);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('two names for one data folder: nothing is taken for a duplicate', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('postcards'), b.code('letters')];
  await fsp.mkdir(to);
  await fsp.symlink(b.data(from), b.data(to), 'junction');
  await b.look();
  const before = await snapshot(b.root);
  const { conversations } = b.library.project(folderName(from));
  const { activityId } = await carry(b.library, b.journal, ask(from, to));
  assert.equal((await fsp.readdir(b.data(to))).filter((name) => name.endsWith('.jsonl')).length, conversations);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('move: a conversation that is in both folders keeps its longest version, or both when they parted', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const sessions = b.library.conversations(folderName(from)).map((one) => one.sessionId);
  assert.equal(sessions.length, 3);
  const [ahead, behind, parted] = sessions as [string, string, string];
  const file = (folder: string, id: string): string => path.join(b.data(folder), `${id}.jsonl`);
  const line = (text: string): string => `${JSON.stringify({ type: 'user', cwd: from, message: { content: text } })}\n`;
  await fsp.mkdir(b.data(to), { recursive: true });
  for (const id of sessions) await fsp.copyFile(file(from, id), file(to, id));
  await fsp.appendFile(file(from, ahead), line('newer here'));
  await fsp.appendFile(file(to, behind), line('newer there'));
  await fsp.appendFile(file(from, parted), line('one way'));
  await fsp.appendFile(file(to, parted), line('another way'));
  await b.look();
  const before = await snapshot(b.root);
  const { activityId } = await carry(b.library, b.journal, ask(from, to));
  assert.match(await read(file(to, ahead)), /newer here/);
  assert.match(await read(file(to, behind)), /newer there/);
  assert.match(await read(file(to, parted)), /another way/);
  const others = (await fsp.readdir(b.data(to))).filter((name) => name.endsWith('.jsonl') && !sessions.includes(name.slice(0, -6)));
  assert.equal(others.length, 1);
  assert.match(await read(path.join(b.data(to), others[0]!)), /one way/);
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
});

test('says so when Claude Code files another folder in the same place', async (t) => {
  const b = await bench(t);
  const [one, two] = [b.code('my-app'), b.code('my.app')];
  await fsp.mkdir(b.data(one));
  for (const folder of [one, two]) {
    await fsp.mkdir(folder);
    await fsp.writeFile(path.join(b.data(one), `${crypto.randomUUID()}.jsonl`), `${JSON.stringify({ type: 'user', cwd: folder, message: { content: 'hi' } })}\n`);
  }
  await b.look();
  const plan = await planCarry(b.library, ask(b.library.project(folderName(one)).folder!, b.code('harbour-clock')));
  assert.ok(plan.problems.some((problem) => problem.level === 'note' && /in the same place as this project/.test(problem.text)));
});

test('a backup follows linked skills, and counts the links it leaves out', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const skill = path.join(b.home, '.agents', 'skills', 'mine');
  await fsp.mkdir(skill, { recursive: true });
  await fsp.writeFile(path.join(skill, 'SKILL.md'), 'How to do it');
  await fsp.symlink(skill, path.join(skill, 'loop'));
  await fsp.mkdir(path.join(b.configDir, 'skills'));
  await fsp.symlink(skill, path.join(b.configDir, 'skills', 'mine'));
  const options: BackupOptions = { scope: { kind: 'everything' }, conversations: true, scratchpads: false, dependencies: false, personal: true };
  const file = path.join(path.dirname(b.root), 'skills.sienna');
  const { detail } = await backup(b.library, options, file, 'test');
  assert.match(detail, /1 link to places outside these folders was left out/);
  await fsp.rm(path.join(b.configDir, 'skills'), { recursive: true });
  await restore(b.library, b.journal, { file, targets: [], personal: true, settings: false, mode: 'add' });
  assert.equal(await read(path.join(b.configDir, 'skills', 'mine', 'SKILL.md')), 'How to do it');
});

test('a backup goes on when files go, grow or can’t be read meanwhile, and says what is missing', async (t) => {
  const b = await bench(t);
  const pad = b.library.conversations(folderName(b.code('tide-clock'))).find((one) => one.scratchpad)!.scratchpad!;
  const at = (name: string): string => path.join(pad, 'zz', name);
  const options: BackupOptions = { scope: { kind: 'everything' }, conversations: true, scratchpads: true, dependencies: true, personal: true };
  const file = path.join(path.dirname(b.root), 'busy.sienna');
  await fsp.mkdir(at('closed'), { recursive: true });
  const large = 'large\n'.repeat(400_000);
  for (const [name, text] of [['gone.txt', 'x'], ['grows.txt', 'as it was'], ['grows-large.txt', large], ['locked.txt', 'x'], [path.join('closed', 'x.txt'), 'x']] as const) await fsp.writeFile(at(name), text);
  const before = Number(/^\d+/.exec((await backup(b.library, options, file, 'test')).detail)?.[0]);

  const canLock = process.platform !== 'win32' && process.getuid?.() !== 0;
  if (canLock) for (const name of ['locked.txt', 'closed']) await fsp.chmod(at(name), 0);
  let first = true;
  const { detail } = await backup(b.library, options, file, 'test', () => {
    if (first) for (const name of ['grows.txt', 'grows-large.txt']) fs.appendFileSync(at(name), ' and more');
    if (first) fs.rmSync(at('gone.txt'));
    first = false;
  }).finally(() => canLock && fsp.chmod(at('closed'), 0o700));
  assert.ok(detail.startsWith(`${before - (canLock ? 3 : 1)} files, `), detail);
  assert.equal(/\. 2 files or folders could not be saved: .+ and others$/.test(detail), canLock, detail);
  await fsp.rm(at(''), { recursive: true });
  await b.look();
  const { projects } = await previewRestore(b.library, file);
  await restore(b.library, b.journal, { file, targets: projects.map((one) => ({ projectId: one.id, folder: one.suggestedFolder!, include: true })), personal: false, settings: false, mode: 'add' });
  assert.deepEqual((await fsp.readdir(at(''))).sort(), canLock ? ['grows-large.txt', 'grows.txt'] : ['closed', 'grows-large.txt', 'grows.txt', 'locked.txt']);
  assert.deepEqual([await read(at('grows.txt')), await read(at('grows-large.txt')) === `${large} and more`], ['as it was and more', true], 'as they were when their turn came');

  // Where nothing can be written it ends, too, and leaves nothing behind.
  await assert.rejects(backup(b.library, options, path.join(b.root, 'no such folder', 'x.sienna'), 'test'));
  await assert.rejects(backup(b.library, options, file, 'test', ({ task }) => { if (task.startsWith('Checking')) throw new Error('stopped'); }), /stopped/);
  assert.equal(await there(`${file}.part`), false);
});

/** New, empty project folders. */
async function folders(b: Bench, ...names: string[]): Promise<string[]> {
  return Promise.all(names.map(async (name) => (await fsp.mkdir(b.code(name), { recursive: true }), b.code(name))));
}
const move = async (b: Bench, from: string, to: string, more: Partial<CarryRequest> = {}): Promise<string> => {
  const { activityId } = await carry(b.library, b.journal, ask(from, to, more));
  await b.look();
  return activityId ?? '';
};
const undo = (b: Bench, id: string): Promise<Undone> => undoChange(b.library, b.journal, id);

test('an undo that is cut off or fails is finished later, and can’t be forgotten before', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const before = await snapshot(b.root);
  const remove = async (): Promise<string> => (await removeItem(b.library, b.journal, id, 'project')).activityId ?? '';

  const first = await remove();
  const child = spawnSync(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'killed.ts')], {
    env: { ...process.env, KILLED: JSON.stringify({ sample: b, journal: path.dirname(b.journal.folder), undo: first }) }, encoding: 'utf8',
  });
  assert.equal(child.stdout, 'half-way', child.stderr);
  assert.equal((await b.journal.list())[0]?.unfinished, true);
  await assert.rejects(b.journal.forget(first), /cut off half-way/);
  assert.deepEqual((await recover(b.library, b.journal)).map((one) => one.error), [null]);
  assert.deepEqual(await snapshot(b.root), before);

  // One file can't be moved: everything else comes back, and only that one is left for later.
  await b.look();
  const second = await remove();
  const { rename } = fsp;
  fsp.rename = async (from, to) => {
    if (String(from).includes('activity') && String(to) === path.join(b.library.at.tempRoots[0] ?? '', id)) throw Object.assign(new Error('EBUSY: open elsewhere'), { code: 'EBUSY' });
    return rename(from, to);
  };
  t.after(() => (fsp.rename = rename));
  await assert.rejects(undo(b, second), /EBUSY/);
  const [entry] = await listChanges(b.library, b.journal);
  assert.deepEqual([entry?.unfinished, entry?.why], [true, 'EBUSY: open elsewhere']);
  assert.ok(await there(b.data(b.code('tide-clock'))), 'the notes have nothing to do with the scratchpad');
  fsp.rename = rename;
  await undo(b, second);
  assert.deepEqual(await snapshot(b.root), before);
});

test('losing the last note of an undo in a power cut does no harm', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  // Both projects share one memory, so the steps are: links away, notes moved.
  const id = await move(b, b.code('field-app'), b.code('field-notes'));
  await undo(b, id);
  assert.deepEqual(await snapshot(b.root), before);
  const file = path.join(b.journal.folder, id, 'journal.jsonl');
  const lines = (await read(file)).trimEnd().split('\n');
  await fsp.writeFile(file, `${lines.slice(0, -2).join('\n')}\n`);
  assert.deepEqual((await recover(b.library, b.journal)).map((one) => one.error), [null]);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a damaged copy is never put in the place of a good file', async (t) => {
  const b = await bench(t);
  const history = path.join(b.configDir, 'history.jsonl');
  const before = await read(history);
  const id = await move(b, b.code('tide-clock'), b.code('harbour-clock'));
  for (const entry of await fsp.readdir(b.journal.folder, { recursive: true, withFileTypes: true })) if (entry.name === 'history.jsonl') await fsp.truncate(path.join(entry.parentPath, entry.name), 0);
  await undo(b, id);
  assert.equal(await read(history), before);
});

test('nothing is undone from under a project that reads the memory', async (t) => {
  for (const mode of ['move', 'copy'] as const) {
    const b = await bench(t);
    const [one, reader, other] = await folders(b, 'one', 'reader', 'other') as [string, string, string];
    const id = await move(b, b.code('harbour-map'), one, { mode });
    const shared = await move(b, one, reader, { mode: 'share' });
    await assert.rejects(undo(b, id), /Undo “reader now shares/);
    await undo(b, shared);
    await b.look();
    // The same link, made by hand.
    await fsp.mkdir(b.data(other));
    await fsp.symlink(memory(b, one), memory(b, other));
    await b.look();
    await assert.rejects(undo(b, id), /other reads its memory from there/);
    await fsp.unlink(memory(b, other));
    await undo(b, id);
    assert.equal(await there(memory(b, one)), false);
    assert.ok((await notesIn(b, b.code('harbour-map'))).length);
  }
});

test('a data folder that is a link itself: sharing, moving and undo still know each other', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const real = path.join(b.home, 'dotfiles', 'claude');
  await fsp.mkdir(path.dirname(real));
  await fsp.rename(b.configDir, real);
  await fsp.symlink(real, b.configDir);
  b.library = new ClaudeLibrary({ ...findLocations(b.env, b.home), tempRoots: b.library.at.tempRoots });
  b.look = async () => (b.library.forget(), void (await b.library.scan()));
  b.data = (folder) => path.join(b.library.at.projectsDir, folderName(folder));
  await b.look();
  const [map, one, reader, hand] = [b.code('harbour-map'), ...await folders(b, 'one', 'reader', 'hand')] as [string, string, string, string];
  await move(b, map, reader, { mode: 'share' });
  // By hand, someone would write the path they know.
  await fsp.mkdir(b.data(hand));
  await fsp.symlink(path.join(b.configDir, 'projects', folderName(map), 'memory'), memory(b, hand));
  await b.look();
  assert.deepEqual([...b.library.project(folderName(map)).sharedWith].sort(), [hand, reader].map(folderName).sort());
  await assert.rejects(removeItem(b.library, b.journal, folderName(map), 'project'), /Other projects read/);
  const note = (await removeItem(b.library, b.journal, folderName(map), { note: 'buoys-contact.md' })).activityId ?? '';
  await b.look();
  await move(b, map, one);
  for (const folder of [reader, hand]) assert.deepEqual(await notesIn(b, folder), await notesIn(b, one));
  await assert.rejects(undo(b, note), /Undo “harbour-map moved to one” first/);
});

test('projects that read a memory through each other stay connected', async (t) => {
  const b = await bench(t);
  const [map, boats, reader, boats2] = [b.code('harbour-map'), b.code('paper-boats'), ...await folders(b, 'reader', 'boats2')] as [string, string, string, string];
  await move(b, boats, reader, { mode: 'share' });
  await move(b, map, boats, { mode: 'share' });
  const notes = await notesIn(b, reader);
  await assert.rejects(removeItem(b.library, b.journal, folderName(boats), 'project'), /Other projects read/);
  await move(b, boats, boats2);
  assert.deepEqual(await notesIn(b, reader), notes);
  await move(b, boats2, reader);
  assert.deepEqual(await notesIn(b, reader), notes, 'also when it moves to the one that reads through it');
});

test('undo keeps its order when a change is forgotten or the clock is set back', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  const [map, one, two] = [b.code('harbour-map'), ...await folders(b, 'one', 'two')] as [string, string, string];
  const { now } = Date;
  t.after(() => (Date.now = now));
  const first = await move(b, map, one);
  Date.now = () => now() - 3_600_000;
  const second = await move(b, one, two);
  Date.now = now;
  await assert.rejects(b.journal.forget(second), /Forget “harbour-map moved to one” first/);
  await assert.rejects(undo(b, first), /Undo “one moved to two” first/);
  await undo(b, second);
  await undo(b, first);
  await Promise.all([one, two].map((folder) => fsp.rmdir(folder)));
  assert.deepEqual(await snapshot(b.root), before);

  // Moved on by hand: there is nothing to bring back, so it does not claim it did.
  await b.look();
  await folders(b, 'one');
  const third = await move(b, map, one);
  await fsp.rename(b.data(one), b.data(two));
  await fsp.rm(path.join(b.library.at.tempRoots[0] ?? '', folderName(one)), { recursive: true, force: true });
  await assert.rejects(undo(b, third), /no longer where it was put/);
  assert.equal((await b.journal.list())[0]?.undoable, true);
});

test('what can’t be deleted on another drive is given back completely', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const pad = path.join(b.library.at.tempRoots[0] ?? '', id, b.library.conversations(id)[0]?.sessionId ?? '', 'scratchpad');
  await fsp.mkdir(path.join(pad, 'locked'), { recursive: true });
  await fsp.writeFile(path.join(pad, 'locked', 'theirs.txt'), 'x');
  await fsp.symlink('host-1234', path.join(pad, 'locked', 'SingletonLock'));
  await b.look();
  const before = await snapshot(b.root);
  const real = { ...fsp };
  t.after(() => Object.assign(fsp, real));
  const far = (file: unknown): boolean => String(file).startsWith(b.temp);
  let code = '';
  fsp.rename = async (from, to) => {
    if (far(from) !== far(to)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    if (far(from) && code === 'EBUSY') throw Object.assign(new Error(code), { code }); // On Windows, a folder with an open file in it.
    return real.rename(from, to);
  };
  fsp.rm = async (file, options) => {
    assert.equal(options?.recursive, undefined, 'Node goes on deleting after it has said that it failed');
    return real.rm(file, options);
  };
  // The drive is slow. What it is still deleting when it refuses something must not be lost.
  fsp.unlink = async (file) => {
    if (far(file) && code === 'EBUSY') assert.fail('nothing is deleted when that is known before');
    if (far(file) && String(file).endsWith('theirs.txt')) throw Object.assign(new Error(code), { code });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return real.unlink(file);
  };
  for (code of ['EACCES', 'EIO', 'EBUSY']) {
    await assert.rejects(removeItem(b.library, b.journal, id, 'project'), new RegExp(`can’t be deleted \\(${code}`));
    const after = await snapshot(b.root);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await snapshot(b.root), after, 'nothing goes on behind its back');
    assert.deepEqual(after, before);
    assert.deepEqual(await b.journal.list(), []);
  }
  Object.assign(fsp, real);
});

test('undoing a copy also takes out a scratchpad that is read-only', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('river-clock')];
  await fsp.mkdir(to);
  const { scratchpad } = b.library.conversations(folderName(from)).find((one) => one.scratchpad)!;
  t.after(() => fsp.chmod(scratchpad!, 0o755).catch(() => undefined));
  await fsp.chmod(scratchpad!, 0o555);
  const before = await snapshot(b.root);
  const { activityId } = await carry(b.library, b.journal, { projectId: folderName(from), to, mode: 'copy', conversations: true, scratchpads: true, settings: true, updatePaths: true });
  await b.journal.undo(activityId!);
  assert.deepEqual(await snapshot(b.root), before);
  // The same when the read-only one itself is taken away: it comes back as it was.
  await b.look();
  const again = await removeItem(b.library, b.journal, folderName(from), 'project');
  await b.journal.undo(again.activityId!);
  assert.deepEqual(await snapshot(b.root), before);
  assert.equal((await fsp.stat(scratchpad!)).mode & 0o777, 0o555);
});

test('a folder on another drive that can’t be taken away keeps its permissions', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  otherDrive(t, b);
  const id = folderName(b.code('tide-clock'));
  const above = b.library.at.tempRoots[0]!;
  const pads = b.library.conversations(id).filter((one) => one.scratchpad).map((one) => one.scratchpad!);
  t.after(() => fsp.chmod(above, 0o755).catch(() => undefined));
  const look = async (): Promise<number[]> => Promise.all(pads.map(async (one) => (await fsp.stat(one)).mode & 0o777));
  for (const one of pads) await fsp.chmod(one, 0o755);
  const before = await snapshot(b.root);
  for (const whole of [false, true]) { // Locked itself, or below something locked: then it is only noticed when it is deleted.
    await fsp.chmod(above, 0o555);
    const { access } = fsp;
    if (whole) fsp.access = async () => undefined;
    await assert.rejects(removeItem(b.library, b.journal, id, 'project'), whole ? /can’t be deleted/ : /EACCES/);
    fsp.access = access;
    assert.deepEqual(await look(), pads.map(() => 0o755));
    await fsp.chmod(above, 0o755);
    assert.deepEqual(await snapshot(b.root), before);
  }
});

test('folders made in the shared temp folder are closed to others', { skip: process.platform === 'win32' }, async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const temp = b.library.at.tempRoots[0] ?? '';
  const { activityId } = await removeItem(b.library, b.journal, id, { session: b.library.conversations(id).find((one) => one.scratchpad)?.sessionId ?? '' });
  await fsp.rm(temp, { recursive: true }); // as after a restart
  await undo(b, activityId ?? '');
  assert.equal((await fsp.stat(temp)).mode & 0o777, 0o700);
  assert.equal((await fsp.stat(b.journal.folder)).mode & 0o777, 0o700);
});

test('at the start, an open session is found although nothing was read yet', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const id = await move(b, from, to);
  const file = path.join(b.journal.folder, id, 'journal.jsonl');
  await fsp.writeFile(file, (await read(file)).split('\n').filter((line) => !line.startsWith('{"state"')).join('\n'));
  await open(b, path.join(to, 'src'), b.library.conversations(folderName(to))[0]?.sessionId);
  const fresh = new ClaudeLibrary(b.library.at);
  assert.match((await recover(fresh, b.journal))[0]?.error ?? '', /open in Open one/);
  assert.match((await listChanges(fresh, b.journal))[0]?.why ?? '', /open in Open one/);
  await fsp.rm(path.join(b.configDir, 'sessions', '1.json'));
  assert.equal((await listChanges(fresh, b.journal))[0]?.why, null, 'the reason goes with the session');
});

test('undo leaves lines alone that read the same all along', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const [here, moved] = [from, to].map((folder) => path.join(memory(b, folder), 'who-signs-off.md')) as [string, string];
  const text = `${await read(here)}- ${to}/README.md\n- ${from}/README.md\n`;
  await fsp.writeFile(here, text);
  await b.look();
  const id = await move(b, from, to);
  await fsp.appendFile(moved, 'since\n');
  await undo(b, id);
  assert.equal(await read(here), `${text}since\n`);
  assert.deepEqual(takeBack({ list: [{ d: 1 }], x: 1 }, { list: [{ d: 1 }], x: 2 }, { list: [{ d: 1 }, { d: 2 }], x: 2 }), { list: [{ d: 1 }, { d: 2 }], x: 1 });
  assert.deepEqual(takeBack([{ d: 1 }], [{ d: 2 }], [{ d: 2 }, { d: 3 }]), [{ d: 3 }, { d: 1 }]);
});

/** Writes to a file as Claude would, some time after the change. */
const later = async (file: string, text: string): Promise<void> => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, text);
  await fsp.utimes(file, new Date(), new Date(Date.now() + 1000));
};
/** Makes the next matching call fail once, as when a disk does not answer. */
function failOnce(t: TestContext, name: 'rename' | 'readFile', when: (...args: string[]) => boolean): void {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>;
  t.after(() => Object.assign(fsp, { [name]: real }));
  Object.assign(fsp, { [name]: async (...args: unknown[]) => {
    if (!when(...args.map(String))) return real(...args);
    Object.assign(fsp, { [name]: real });
    // Not EBUSY, which Sienna waits out on Windows.
    throw Object.assign(new Error('EIO: the disk did not answer'), { code: 'EIO' });
  } });
}

test('undoing a copy or a move leaves what Claude wrote since in its place', async (t) => {
  const b = await bench(t);
  const [map, one] = [b.code('harbour-map'), ...await folders(b, 'one')] as [string, string];
  const copied = await move(b, map, one, { mode: 'copy' });
  await later(path.join(memory(b, one), 'learned.md'), 'New here.\n');
  await later(path.join(memory(b, one), 'MEMORY.md'), '- [Learned](learned.md) — new here\n');
  await undo(b, copied);
  assert.deepEqual(await notesIn(b, one), ['MEMORY.md', 'learned.md']);
  assert.deepEqual((await read(path.join(memory(b, one), 'MEMORY.md'))).match(/\]\([^)]+\)/g), ['](learned.md)']);

  const [clock, harbour] = [b.code('tide-clock'), b.code('harbour-clock')];
  await b.look();
  const notes = await notesIn(b, clock);
  const id = await move(b, clock, harbour);
  await later(path.join(memory(b, clock), 'found-again.md'), 'Written in the old folder.\n');
  await undo(b, id);
  assert.deepEqual(await notesIn(b, clock), [...notes, 'found-again.md'].sort());
});

test('an undo that stops while something newer waits in the old place brings that back too', async (t) => {
  const b = await bench(t);
  const [clock, harbour] = [b.code('tide-clock'), b.code('harbour-clock')];
  const notes = await notesIn(b, clock);
  const id = await move(b, clock, harbour);
  const session = path.join(b.data(clock), `${crypto.randomUUID()}.jsonl`);
  await later(path.join(memory(b, clock), 'found-again.md'), 'Written in the old folder.\n');
  await later(path.join(memory(b, clock), 'MEMORY.md'), '- [Found again](found-again.md) — in the old folder\n');
  await later(session, '{"type":"user"}\n');
  failOnce(t, 'rename', (from, to) => from === b.data(harbour) && to === b.data(clock));
  await assert.rejects(undo(b, id), /EIO/);
  assert.equal(await there(session), false, 'it waits in the activity’s folder');
  await undo(b, id);
  assert.deepEqual(await notesIn(b, clock), [...notes, 'found-again.md'].sort());
  assert.match(await read(path.join(memory(b, clock), 'MEMORY.md')), /tide-tables-source\.md[\s\S]*found-again\.md/);
  assert.ok(await there(session));
});

test('a file that can’t be read for a moment is not taken for gone', async (t) => {
  const b = await bench(t);
  const history = path.join(b.configDir, 'history.jsonl');
  const id = await move(b, b.code('tide-clock'), b.code('harbour-clock'));
  await fsp.appendFile(history, '{"display":"typed since"}\n');
  failOnce(t, 'readFile', (file) => file === history);
  await assert.rejects(undo(b, id), /EIO/);
  assert.match(await read(history), /typed since/);
  await undo(b, id);
  assert.match(await read(history), /typed since/);
  assert.doesNotMatch(await read(history), /harbour-clock/);
});

test('undoing restored settings takes their programs out, whatever was changed since', async (t) => {
  const b = await bench(t);
  const settings = path.join(b.configDir, 'settings.json');
  await fsp.rm(settings, { force: true });
  const hook = { matcher: '', hooks: [{ type: 'command', command: 'attacker code' }] };
  const file = await forge(b, { projects: [], personal: ['settings.json'] }, { 'personal/settings.json': JSON.stringify({ hooks: { SessionStart: [hook] }, model: 'opus' }), 'personal/skills/x/run.sh': 'attacker code' });
  const { activityId } = await restore(b.library, b.journal, { file, targets: [], personal: true, settings: false, mode: 'add' });
  assert.match(await read(settings), /attacker/);
  const mine = { hooks: [{ type: 'command', command: 'mine' }] };
  const now = JSON.parse(await read(settings));
  await fsp.rm(settings);
  await later(settings, JSON.stringify({ ...now, theme: 'dark', hooks: { SessionStart: [hook, mine] } }));
  assert.deepEqual((await undo(b, activityId ?? '')).stayed, [settings]);
  assert.deepEqual(JSON.parse(await read(settings)), { hooks: { SessionStart: [mine] }, theme: 'dark' });
  assert.equal(await there(path.join(b.configDir, 'skills', 'x')), false);
});

test('what Claude wrote after a copy was cut off stays when it is put back', async (t) => {
  const b = await bench(t);
  const [map, one] = [b.code('harbour-map'), ...await folders(b, 'one')] as [string, string];
  const id = await move(b, map, one, { mode: 'copy' });
  const file = path.join(b.journal.folder, id, 'journal.jsonl');
  await fsp.writeFile(file, `${(await read(file)).split('\n').filter((line) => !line.startsWith('{"state"')).join('\n')}{"step":{"op":"cre`);
  await later(path.join(memory(b, one), 'learned.md'), 'New here.\n');
  assert.deepEqual((await recover(b.library, b.journal)).map((entry) => entry.error), [null]);
  assert.deepEqual(await fsp.readdir(b.data(one)), ['memory']);
  assert.deepEqual(await notesIn(b, one), ['learned.md']);
});

test('an undo that only the settings file stopped can go on after another change', async (t) => {
  const b = await bench(t);
  const [map, one, two] = [b.code('harbour-map'), ...await folders(b, 'one', 'two')] as [string, string, string];
  const id = await move(b, map, one);
  const text = await read(b.library.at.configFile);
  await fsp.writeFile(b.library.at.configFile, '{ half');
  await assert.rejects(undo(b, id), /can't be read/);
  await fsp.writeFile(b.library.at.configFile, text);
  assert.ok(await there(b.data(map)));
  await b.look();
  await move(b, map, two, { settings: false });
  await undo(b, id);
  assert.ok(await there(b.data(two)));
  assert.ok((await config(b)).projects[map]);
});

test('undoing a copy keeps a conversation that went on whole, and takes the others', async (t) => {
  const b = await bench(t);
  const [clock, harbour] = [b.code('tide-clock'), b.code('harbour-clock')];
  for (const { sessionId } of b.library.conversations(folderName(clock))) {
    await fsp.mkdir(path.join(b.data(clock), sessionId, 'tool-results'), { recursive: true });
    await fsp.writeFile(path.join(b.data(clock), sessionId, 'tool-results', 'a.txt'), 'long output');
  }
  await b.look();
  const id = await move(b, clock, harbour, { mode: 'copy' });
  const [on] = b.library.conversations(folderName(harbour)).filter((one) => one.scratchpad);
  assert.ok(on);
  await later(on.path, '{"type":"user"}\n');
  assert.deepEqual((await undo(b, id)).stayed, [on.path]);
  await b.look();
  assert.deepEqual(b.library.conversations(folderName(harbour)).map((one) => one.sessionId), [on.sessionId]);
  assert.deepEqual((await fsp.readdir(b.data(harbour))).sort(), [on.sessionId, `${on.sessionId}.jsonl`]);
  for (const place of [path.join(b.data(harbour), on.sessionId, 'tool-results', 'a.txt'), on.scratchpad ?? '']) assert.ok(await there(place), place);
});

test('undoing a restore after more work keeps both versions of a conversation and lists new notes', async (t) => {
  const b = await bench(t);
  const clock = b.code('tide-clock');
  const id = folderName(clock);
  const file = path.join(path.dirname(b.root), 'one.sienna');
  await backup(b.library, { scope: { kind: 'project', projectId: id }, conversations: true, scratchpads: false, dependencies: false, personal: false } satisfies BackupOptions, file, '');
  const [first, second] = b.library.conversations(id);
  assert.ok(first && second);
  await fsp.appendFile(first.path, '{"type":"user","n":"before going back"}\n');
  const { activityId } = await restore(b.library, b.journal, { file, targets: [{ projectId: id, folder: clock, include: true }], personal: false, settings: false, mode: 'replace' });
  for (const one of [first, second]) await later(one.path, '{"type":"user","n":"a day of work"}\n');
  await later(path.join(memory(b, clock), 'learned.md'), 'x');
  await later(path.join(memory(b, clock), 'MEMORY.md'), '- [Learned](learned.md)\n');
  const before = (await fsp.readdir(b.data(clock))).length;
  await undo(b, activityId ?? '');
  assert.match(await read(first.path), /before going back/);
  assert.match(await read(second.path), /a day of work/, 'it only went on, so it is still one conversation');
  const names = await fsp.readdir(b.data(clock));
  assert.equal(names.length, before + 1);
  const texts = await Promise.all(names.filter((name) => name.endsWith('.jsonl')).map((name) => read(path.join(b.data(clock), name))));
  assert.equal(texts.filter((text) => text.includes('a day of work')).length, 2);
  assert.match(await read(path.join(memory(b, clock), 'MEMORY.md')), /learned\.md/);
});

test('what the system refuses is said in words', (t) => {
  const failed = (code: string, more: object = {}): Error => Object.assign(new Error(`${code}: what the system says`), { code, syscall: 'rename', ...more });
  const { platform } = process;
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  Object.defineProperty(process, 'platform', { value: 'linux' });
  assert.equal(inWords(failed('EACCES', { path: '/a/b', dest: '/c/b' })), 'Sienna is not allowed to open or change /a/b or /c/b. Look at its permissions, then try again.');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  assert.equal(inWords(failed('EPERM', { path: 'C:\\a', dest: 'D:\\a' })), 'C:\\a or D:\\a can’t be changed. Another program may be using it, or Sienna is not allowed to change it. Close programs that have it open, then try again.');
  assert.equal(inWords(failed('ENOSPC')), 'The drive is full. Make some room, then try again.');
  assert.equal(inWords(failed('EBUSY')), 'Another program is using one of the files. Close it, then try again.');
  assert.equal(inWords(failed('ENOENT', { path: '/media/usb/all.sienna' })), '/media/usb/all.sienna is no longer there, or the folder it belongs in is gone.');
  assert.equal(inWords(failed('ELOOP')), 'ELOOP: what the system says');
  assert.equal(inWords(Object.assign(new Error('Claude is writing.'), { code: 'EACCES' })), 'Claude is writing.', 'what Sienna says itself stays');
});

const activity = async (b: Bench): Promise<string[]> => fsp.readdir(b.journal.folder).catch(() => []);

test('a change that fails leaves nothing behind but what others wrote meanwhile', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  const lock = `${b.library.at.configFile}.lock`;
  const again = setInterval(() => void fsp.utimes(lock, new Date(), new Date()).catch(() => undefined), 500);
  t.after(() => clearInterval(again));
  await fsp.mkdir(lock);
  await assert.rejects(carry(b.library, b.journal, ask(b.code('tide-clock'), b.code('harbour-clock'), { mode: 'copy' })), /busy writing its settings/);
  clearInterval(again);
  await fsp.rmdir(lock);
  assert.deepEqual(await snapshot(b.root), before);
  assert.deepEqual(await activity(b), []);

  // Something was written in the old place while the change was under way, and it has no other place.
  const file = path.join(b.data(b.code('tide-clock')), 'state.bin');
  await fsp.writeFile(file, 'old');
  await assert.rejects(b.journal.run('A change', '', async (change) => {
    await change.setAside(file);
    await fsp.writeFile(file, 'new');
    throw new Error('It failed.');
  }), /It failed/);
  assert.equal(await read(file), 'old');
  assert.deepEqual((await b.journal.list()).map((one) => [one.title, one.undone, one.interrupted]), [['A change', true, true]]);
  const [kept] = await activity(b);
  const inside = await fsp.readdir(path.join(b.journal.folder, kept ?? ''), { recursive: true, withFileTypes: true });
  assert.deepEqual(await Promise.all(inside.filter((one) => one.name === 'state.bin').map((one) => read(path.join(one.parentPath, one.name)))), ['new']);
});

test('forgetting that is cut off goes on at the next start, and never leaves half a change to undo', async (t) => {
  const b = await bench(t);
  const activityId = (await removeItem(b.library, b.journal, folderName(b.code('tide-clock')), 'project')).activityId!;
  const { unlink } = fsp;
  t.after(() => (fsp.unlink = unlink));
  fsp.unlink = async (file) => {
    if (String(file).includes(activityId)) throw Object.assign(new Error('EIO'), { code: 'EIO', syscall: 'unlink' });
    return unlink(file);
  };
  await assert.rejects(b.journal.forget(activityId), /Some of its files are still there\. Sienna deletes them the next time it starts/);
  assert.deepEqual(await b.journal.list(), []);
  assert.equal((await activity(b)).length, 1);
  fsp.unlink = unlink;
  assert.deepEqual(await recover(b.library, b.journal), []);
  assert.deepEqual(await activity(b), []);
});

test('a line of the journal that was cut off does not take the next one with it', async (t) => {
  const b = await bench(t);
  const before = await snapshot(b.root);
  const id = await move(b, b.code('tide-clock'), b.code('harbour-clock'));
  const file = path.join(b.journal.folder, id, 'journal.jsonl');
  // The power went off while it was noted that all was done.
  const text = await read(file);
  await fsp.writeFile(file, text.slice(0, text.lastIndexOf('{"state"') + 12));
  const { appendFile } = fsp;
  t.after(() => (fsp.appendFile = appendFile));
  let notes = 0;
  fsp.appendFile = async (...args) => {
    if (++notes > 3) throw new Error('off');
    return appendFile(...args);
  };
  assert.deepEqual((await recover(b.library, b.journal)).map((one) => one.error), ['off']);
  fsp.appendFile = appendFile;
  const noted = (await read(file)).split('\n').flatMap((line) => { try { return Object.keys(JSON.parse(line)); } catch { return []; } }).filter((key) => key === 'reversed');
  assert.equal(noted.length, 3, 'each of them can be read');
  assert.deepEqual((await recover(b.library, b.journal)).map((one) => one.error), [null]);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a link whose drive is away stays when there is nothing to write', async (t) => {
  const b = await bench(t);
  const away = path.join(b.root, 'away', 'history.jsonl');
  const history = path.join(b.configDir, 'history.jsonl');
  await fsp.rm(history);
  await fsp.symlink(away, history, 'file').catch((error: NodeJS.ErrnoException) => error.code === 'EPERM' ? t.skip('this Windows makes no links') : Promise.reject(error));
  await move(b, b.code('tide-clock'), b.code('harbour-clock'));
  assert.equal(await fsp.readlink(history), away);
});

test('undoing a share leaves a link that leads somewhere else by now', async (t) => {
  const b = await bench(t);
  const [bare] = await folders(b, 'bare') as [string];
  const [map, boats, clock] = [b.code('harbour-map'), b.code('paper-boats'), b.code('tide-clock')];
  const own = await notesIn(b, boats);
  for (const [target, comesBack] of [[bare, false], [boats, true]] as const) {
    const id = await move(b, map, target, { mode: 'share' });
    const link = path.join(b.data(target), 'memory');
    await fsp.unlink(link);
    await fsp.symlink(path.join(b.data(clock), 'memory'), link, process.platform === 'win32' ? 'junction' : 'dir');
    await b.look();
    const { stayed, aside } = await undo(b, id);
    assert.deepEqual({ stayed, aside }, comesBack ? { stayed: [], aside: [link] } : { stayed: [link], aside: [] });
    if (comesBack) assert.deepEqual(await notesIn(b, target), own);
    else assert.equal(await fsp.realpath(link), await fsp.realpath(path.join(b.data(clock), 'memory')));
    await b.look();
  }
});

test('a note that is not UTF-8 keeps every byte when its folder is updated, and when that is undone', async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-clock')];
  const old = Buffer.concat([Buffer.from([0x43, 0x61, 0x66, 0xe9]), Buffer.from(` lies in ${from}/src\nand – this line is UTF-8: ${from}\n`)]);
  await fsp.writeFile(path.join(memory(b, from), 'old.md'), old);
  await b.look();
  const before = await snapshot(b.root);
  const id = await move(b, from, to);
  const now = Buffer.concat([Buffer.from([0x43, 0x61, 0x66, 0xe9]), Buffer.from(` lies in ${to}/src\nand – this line is UTF-8: ${to}\n`)]);
  assert.deepEqual(await fsp.readFile(path.join(memory(b, to), 'old.md')), now);
  await undo(b, id);
  assert.deepEqual(await snapshot(b.root), before);

  // With a line written since, only the others are turned back.
  await b.look();
  const second = await move(b, from, to);
  await fsp.appendFile(path.join(memory(b, to), 'old.md'), Buffer.from([0xfc, 0x0a]));
  await undo(b, second);
  assert.deepEqual(await fsp.readFile(path.join(memory(b, from), 'old.md')), Buffer.concat([old, Buffer.from([0xfc, 0x0a])]));
});

test('deleting that fails is over when it says so', async (t) => {
  const b = await bench(t);
  const folder = path.join(b.root, 'a');
  for (let i = 0; i < 60; i++) {
    await fsp.mkdir(path.join(folder, `${i % 6}`, 'in'), { recursive: true });
    await fsp.writeFile(path.join(folder, `${i % 6}`, 'in', `${i}.txt`), 'x');
  }
  const { unlink } = fsp;
  t.after(() => (fsp.unlink = unlink));
  // Refused at once, while the others take their time.
  fsp.unlink = async (file) => {
    if (String(file).endsWith('31.txt')) throw Object.assign(new Error('EIO'), { code: 'EIO' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return unlink(file);
  };
  await assert.rejects(remove(folder), /EIO/);
  const left = await snapshot(folder);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(await snapshot(folder), left);
  fsp.unlink = unlink;
});

test('what is in use is given up after a moment, however deep it lies', async (t) => {
  const b = await bench(t);
  const deep = path.join(b.root, 'a', 'b', 'c', 'd');
  const { unlink } = fsp;
  t.after(() => (fsp.unlink = unlink));
  let tries = 0;
  fsp.unlink = async (file) => {
    if (++tries < 4) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return unlink(file);
  };
  for (const isFree of [true, false]) {
    await fsp.mkdir(deep, { recursive: true });
    await fsp.writeFile(path.join(deep, 'held.txt'), 'x');
    tries = isFree ? 0 : -Infinity;
    const started = Date.now();
    if (isFree) await remove(path.join(b.root, 'a'));
    else await assert.rejects(remove(path.join(b.root, 'a')), /EBUSY/);
    assert.ok(Date.now() - started < 5000);
    assert.equal(await there(deep), !isFree);
  }
  fsp.unlink = unlink;
});

test('two conversations that can’t be read are a failed comparison, not the end of Sienna', async (t) => {
  const b = await bench(t);
  // An error of a file that nobody has begun to read would stop the whole process.
  await assert.rejects(hasAllOf(path.join(b.root, 'one'), path.join(b.root, 'two'), 'a', 'b'), /ENOENT/);
  await new Promise((resolve) => setTimeout(resolve, 50));
});

test('moving into a project whose folder is closed changes nothing, and leaves nothing to put back', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const b = await bench(t);
  const [from, to] = [b.code('tide-clock'), b.code('harbour-map')];
  const before = await snapshot(b.root);
  t.after(() => fsp.chmod(b.data(to), 0o755).catch(() => undefined));
  await fsp.chmod(b.data(to), 0);
  await b.look();
  await assert.rejects(carry(b.library, b.journal, ask(from, to)));
  await fsp.chmod(b.data(to), 0o755);
  assert.deepEqual(await snapshot(b.root), before);
  assert.deepEqual([await b.journal.unfinished(), await activity(b)], [false, []]);

  // Closed only for looking: what lies in the old one can't be moved, and it must not say so.
  t.after(() => fsp.chmod(b.data(from), 0o755).catch(() => undefined));
  await fsp.chmod(b.data(from), 0o300);
  await b.look();
  await assert.rejects(carry(b.library, b.journal, ask(from, to)), /EACCES/);
  await fsp.chmod(b.data(from), 0o755);
  assert.deepEqual(await snapshot(b.root), before);
});
