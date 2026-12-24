import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { bench, openLibrary, read, snapshot, there, type Bench } from './help.ts';
import { keyLike } from '../src/core/config-file.ts';
import { backup, backupSizes, previewRestore, restore, translateFolder } from '../src/core/backup.ts';
import { folderName } from '../src/core/paths.ts';
import { formatBytes } from '../src/shared/format.ts';
import type { BackupOptions } from '../src/core/types.ts';

const everything: BackupOptions = { scope: { kind: 'everything' }, conversations: true, scratchpads: true, dependencies: true, personal: true };
const save = async (b: Bench, options: Partial<BackupOptions> = {}): Promise<string> => {
  const file = path.join(path.dirname(b.root), 'test.sienna');
  await backup(b.library, { ...everything, ...options }, file, 'test');
  return file;
};
const entries = (file: string): Promise<string[]> => new Promise((resolve, reject) => yauzl.open(file, (error, zip) => {
  if (error) return reject(error);
  const names: string[] = [];
  zip.on('entry', (entry: yauzl.Entry) => names.push(entry.fileName));
  zip.on('end', () => resolve(names));
  zip.on('error', reject);
}));

/** Another computer: same tools, nothing stored yet, and a different person. */
async function another(t: TestContext) {
  const b = await bench(t);
  const home = path.join(path.dirname(b.root), 'home', 'bruno');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_CODE_TMPDIR: path.join(path.dirname(b.root), 'bruno-temp') };
  await fsp.mkdir(home, { recursive: true });
  return { home, env, journal: b.journal, library: await openLibrary({ ...b, root: path.dirname(b.root), home, env, configDir: env.CLAUDE_CONFIG_DIR }) };
}

test('a full backup restores on another computer with another home folder', async (t) => {
  const here = await bench(t);
  const file = await save(here);
  assert.ok(!(await fsp.readFile(file)).includes('credentials'), 'credentials are not even mentioned');

  const { home, env, journal, library } = await another(t);
  const preview = await previewRestore(library, file);
  const targets = preview.projects.map((one) => ({ projectId: one.id, folder: one.suggestedFolder!, include: true }));
  assert.ok(targets.every((one) => one.folder.startsWith(home)));
  await restore(library, journal, { file, targets, personal: true, settings: true, mode: 'add' });
  await library.scan();
  for (const project of library.projects) await library.files(project.id);

  const summary = (all: typeof library) => all.projects.map((one) => [one.name, one.notes, one.conversations, one.files, one.memoryLink !== null]).sort();
  assert.deepEqual(summary(library), summary(here.library));
  const tide = path.join(home, 'code', 'tide-clock');
  assert.equal(library.project(folderName(tide)).folder, tide);
  const config = JSON.parse(await read(library.at.configFile));
  const settings = config.projects[keyLike(tide, undefined)];
  assert.deepEqual(settings.mcpServers, { tides: { command: 'tides-mcp' } });
  assert.equal(settings.hasTrustDialogAccepted, undefined, 'the other computer decides on trust itself');
  assert.ok(await there(path.join(env.CLAUDE_CONFIG_DIR, 'CLAUDE.md')));
  const original = here.library.conversations(folderName(here.code('tide-clock')))[0]!;
  const restored = library.conversations(folderName(tide))[0]!;
  assert.equal(await read(restored.path), await read(original.path), 'transcripts arrive byte for byte');
  assert.ok(Math.abs(restored.modified - original.modified) < 2000, 'and keep their dates');
});

test('whatever is in a backup comes back, also links on their own, empty folders and what a conversation needs', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const { sessionId, scratchpad } = b.library.conversations(id).find((one) => one.scratchpad)!;
  const gone = randomUUID();
  const write = async (...parts: string[]): Promise<void> => (await fsp.mkdir(path.join(...parts, '..'), { recursive: true }), fsp.writeFile(path.join(...parts), 'something'));
  await write(scratchpad!, 'clone.git', 'HEAD');
  // Git takes a folder for a repository only when it has these, which can well be empty.
  const empty = [path.join('clone.git', 'refs', 'heads'), path.join('clone.git', 'objects', 'info'), path.join('node_modules', 'tool', 'cache')];
  for (const one of empty) await fsp.mkdir(path.join(scratchpad!, one), { recursive: true });
  await write(scratchpad!, 'node_modules', 'tool', 'cli.js');
  const links = process.platform === 'win32' ? [] : [[path.join('node_modules', '.bin', 'tool'), '../tool/cli.js'], [path.join('only links', 'head'), '../clone.git/HEAD']] as const;
  for (const [at, target] of links) {
    await fsp.mkdir(path.dirname(path.join(scratchpad!, at)), { recursive: true });
    await fsp.symlink(target, path.join(scratchpad!, at));
  }
  await write(b.configDir, 'file-history', sessionId, 'words@v1');
  await write(b.configDir, 'tasks', sessionId, '1.json');
  // Its conversation was deleted, its scratchpad is still here.
  await write(path.dirname(path.dirname(scratchpad!)), gone, 'scratchpad', 'left.txt');
  await write(b.configDir, 'file-history', gone, 'words@v1');
  await b.look();

  for (const scratchpads of [true, false]) {
    const file = path.join(path.dirname(b.root), 'test.sienna');
    const { detail } = await backup(b.library, { ...everything, scratchpads }, file, 'test');
    const { env, journal, library } = await another(t);
    const { projects } = await previewRestore(library, file);
    const targets = projects.map((one) => ({ projectId: one.id, folder: one.suggestedFolder!, include: true }));
    const restored = await restore(library, journal, { file, targets, personal: true, settings: false, mode: 'add' });
    assert.equal(/^[\d,]+ files/.exec(restored.detail)?.[0], /^[\d,]+ files/.exec(detail)?.[0], 'as many files as it has');
    for (const kind of ['file-history', 'tasks']) assert.deepEqual(await fsp.readdir(path.join(env.CLAUDE_CONFIG_DIR, kind)), [sessionId], kind);
    const place = path.join(library.at.tempRoots[0]!, folderName(targets.find((one) => one.projectId === id)!.folder));
    assert.equal(await there(place), scratchpads);
    if (!scratchpads) continue;
    assert.ok(await there(path.join(place, gone, 'scratchpad', 'left.txt')));
    for (const one of empty) assert.deepEqual(await fsp.readdir(path.join(place, sessionId, 'scratchpad', one)), [], one);
    for (const [at, target] of links) assert.equal(await fsp.readlink(path.join(place, sessionId, 'scratchpad', at)), target);
    assert.deepEqual((await journal.undo(restored.activityId!)).stayed, []);
    assert.equal(await there(place), false, 'and all of it goes again');
  }
  const { conversations } = await backupSizes(b.library, everything);
  assert.ok(conversations.files >= 5, 'what a conversation needs is counted with it');
});

test('leaves sign-in data out, wherever it lies', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const pad = b.library.conversations(id).find((one) => one.scratchpad)!.scratchpad!;
  const before = await backupSizes(b.library, everything);
  const skill = path.join(b.configDir, 'skills', 'mine');
  for (const folder of [path.join(pad, 'config'), path.join(pad, 'check', 'node_modules', 'left-pad'), skill]) {
    await fsp.mkdir(folder, { recursive: true });
    for (const name of ['.credentials.json', '.credentials.json.bak', '.claude.json']) await fsp.writeFile(path.join(folder, name), '{"accessToken":"sk-secret"}');
  }
  await b.look();
  assert.deepEqual((await backupSizes(b.library, everything)).scratchpads, before.scratchpads, 'and does not count it');
  const file = await save(b);
  const names = await entries(file);
  assert.ok(names.some((one) => one.endsWith('left-pad/index.js')));
  assert.deepEqual(names.filter((one) => /credentials|\.claude\.json/.test(one)), []);
  const { manifest } = await previewRestore(b.library, file);
  assert.equal(manifest.files, names.length - 2, 'all but the two descriptions');
  assert.equal(manifest.projects.reduce((sum, one) => sum + one.scratchpadFiles, 0), before.scratchpads.files);
});

test('adding leaves what is here alone; replacing sets it aside; both can be undone', async (t) => {
  const b = await bench(t);
  const tide = b.code('tide-clock');
  const id = folderName(tide);
  const file = await save(b, { scope: { kind: 'project', projectId: id } });
  const session = b.library.conversations(id)[0]!;
  await fsp.appendFile(session.path, '{"type":"user","message":{"content":"later"}}\n');
  await fsp.writeFile(path.join(b.data(tide), 'memory', 'who-signs-off.md'), 'Paolo now.\n');
  await fsp.rm(path.join(b.data(tide), 'memory', 'old-clock-live.md'));
  await b.look();
  const changed = await snapshot(b.root);
  const targets = [{ projectId: id, folder: tide, include: true }];

  const added = await restore(b.library, b.journal, { file, targets, personal: false, settings: true, mode: 'add' });
  assert.match(await read(session.path), /later/);
  assert.match(await read(path.join(b.data(tide), 'memory', 'who-signs-off.md')), /Paolo/);
  assert.match(await read(path.join(b.data(tide), 'memory', 'who-signs-off-2.md')), /Marta/);
  assert.ok(await there(path.join(b.data(tide), 'memory', 'old-clock-live.md')), 'the lost note is back');
  assert.deepEqual(added.restored?.map(({ notes, conversations, scratchpadFiles }) => [notes, conversations, scratchpadFiles]), [[2, 0, 0]], 'only what was written counts');
  await b.journal.undo(added.activityId!);
  assert.deepEqual(await snapshot(b.root), changed);

  await b.look();
  const replaced = await restore(b.library, b.journal, { file, targets, personal: false, settings: true, mode: 'replace' });
  assert.deepEqual(replaced.restored?.map(({ notes, conversations }) => [notes, conversations]), [[7, 3]]);
  assert.doesNotMatch(await read(session.path), /later/);
  assert.match(await read(path.join(b.data(tide), 'memory', 'who-signs-off.md')), /Marta/);
  await b.journal.undo(replaced.activityId!);
  assert.deepEqual(await snapshot(b.root), changed);
});

test('restoring what is all here changes nothing and leaves nothing to undo', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const file = await save(b, { scope: { kind: 'project', projectId: id } });
  const before = await snapshot(b.root);
  const { title, activityId } = await restore(b.library, b.journal, { file, targets: [{ projectId: id, folder: b.code('tide-clock'), include: true }], personal: false, settings: true, mode: 'add' });
  assert.deepEqual([title, activityId, await b.journal.list()], ['Nothing was missing', null, []]);
  assert.deepEqual(await snapshot(b.root), before);
});

test('a project backup can go to a different folder beside the original', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('harbour-map'));
  const file = await save(b, { scope: { kind: 'project', projectId: id } });
  await fsp.mkdir(b.code('river-map'));
  await restore(b.library, b.journal, { file, targets: [{ projectId: id, folder: b.code('river-map'), include: true }], personal: false, settings: true, mode: 'add' });
  await b.look();
  const [copy] = b.library.conversations(folderName(b.code('river-map')));
  const [original] = b.library.conversations(id);
  assert.notEqual(copy?.sessionId, original?.sessionId, 'two projects never write to one conversation');
  assert.equal(b.library.project(folderName(b.code('river-map'))).notes, 4);
  assert.equal(b.library.project(folderName(b.code('river-map'))).files, 3);
});

test('one conversation on its own', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const session = b.library.conversations(id)[0]!;
  const file = await save(b, { scope: { kind: 'session', projectId: id, sessionId: session.sessionId } });
  const { manifest } = await previewRestore(b.library, file);
  assert.deepEqual(manifest.projects.map((one) => [one.sessions.map((s) => s.title), one.notes, one.scratchpadFiles]), [[['Fix the spring tide drift'], 0, 37]]);
});

test('a shared memory is backed up as real notes when it travels alone', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('field-notes'));
  const file = await save(b, { scope: { kind: 'project', projectId: id } });
  await restore(b.library, b.journal, { file, targets: [{ projectId: id, folder: b.code('postcards-2'), include: true }], personal: false, settings: true, mode: 'add' });
  assert.equal((await fsp.lstat(path.join(b.data(b.code('postcards-2')), 'memory'))).isDirectory(), true);
});

test('choices change what is stored', async (t) => {
  const b = await bench(t);
  const sizes = await backupSizes(b.library, everything);
  assert.equal(sizes.dependencies.files, 1);
  assert.ok(sizes.notes.files >= 18 && sizes.personal.files === 3);
  const slim = await previewRestore(b.library, await save(b, { conversations: false, scratchpads: false, personal: false }));
  assert.ok(slim.manifest.projects.every((one) => !one.sessions.length && !one.scratchpadFiles));
  assert.deepEqual(slim.manifest.personal, []);
});

test('a backup saves as many files as it announced', async (t) => {
  const b = await bench(t);
  // Filed under two projects, with what is needed to resume it; and a skill that is a link, with packages of its own.
  const [from, to] = [b.data(b.code('tide-clock')), b.data(b.code('harbour-map'))];
  const talk = (await fsp.readdir(from)).find((one) => one.endsWith('.jsonl'))!;
  await fsp.copyFile(path.join(from, talk), path.join(to, talk));
  const history = path.join(b.configDir, 'file-history', path.basename(talk, '.jsonl'));
  await fsp.mkdir(history, { recursive: true });
  for (const one of ['a@v1', 'b@v1']) await fsp.writeFile(path.join(history, one), 'as it was');
  const skill = path.join(b.home, '.agents', 'skills', 'tides');
  await fsp.mkdir(path.join(skill, 'node_modules', 'left-pad'), { recursive: true });
  for (const one of ['SKILL.md', path.join('node_modules', 'left-pad', 'index.js'), path.join('node_modules', 'left-pad', 'package.json')]) await fsp.writeFile(path.join(skill, one), 'x');
  await fsp.mkdir(path.join(b.configDir, 'skills'), { recursive: true });
  await fsp.symlink(skill, path.join(b.configDir, 'skills', 'tides'), 'junction');
  // npm makes a link for every command. It is kept as one, and is no file.
  const packages = path.join(b.library.conversations(folderName(b.code('tide-clock'))).find((one) => one.scratchpad)!.scratchpad!, 'check', 'node_modules');
  await fsp.mkdir(path.join(packages, '.bin'));
  await fsp.symlink(path.join(packages, 'left-pad'), path.join(packages, '.bin', 'left-pad'), 'junction');
  await b.look();

  const sizes = await backupSizes(b.library, everything);
  assert.ok(sizes.dependencies.files > 0);
  for (const dependencies of [true, false]) {
    for (const personal of [true, false]) {
      const announced = Object.entries(sizes).reduce((sum, [part, one]) => sum + ((part === 'dependencies' && !dependencies) || (part === 'personal' && !personal) ? 0 : one.files), 0);
      const file = path.join(path.dirname(b.root), 'as-announced.sienna');
      const { detail } = await backup(b.library, { ...everything, dependencies, personal }, file, 'test');
      assert.equal(Number(/^\d+/.exec(detail)?.[0]), announced, `packages ${dependencies}, own ${personal}`);
      assert.deepEqual((await entries(file)).filter((one) => one.startsWith('personal/skills/')), personal ? ['personal/skills/tides/SKILL.md'] : []);
    }
  }
});

const forged = async (b: Bench, names: string[], manifest: object): Promise<string> => {
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json');
  for (const name of names) zip.addBuffer(Buffer.from('gotcha'), name);
  zip.end();
  const file = path.join(path.dirname(b.root), 'forged.sienna');
  await new Promise((resolve) => zip.outputStream.pipe(fs.createWriteStream(file)).on('close', resolve));
  return file;
};

test('a forged backup cannot write outside its place', async (t) => {
  const b = await bench(t);
  const id = folderName(b.code('tide-clock'));
  const project = { id, name: 'x', folder: b.code('tide-clock'), notes: 1, sessions: [], scratchpadFiles: 0, bytes: 1, memoryLink: null };
  const manifest = { format: 1, app: '', created: '2026-01-01', platform: 'linux', homeDir: b.home, scope: 'project', projects: [project], personal: [], links: [{ file: `projects/${id}/escape`, target: '../../../../..' }, { file: `projects/${id}/etc`, target: '/etc' }], files: 1, bytes: 1 };
  // yazl refuses "../" itself, so swap it in afterwards, as an attacker would.
  const file = await forged(b, [`projects/${id}/xx/xx/xx/evil`, 'personal/.credentials.json', 'personal/hooks/evil.sh', '.claude.json', `projects/other/evil`, 'personal/settings.json'], manifest);
  const bytes = await fsp.readFile(file);
  await fsp.writeFile(file, Buffer.from(bytes.toString('latin1').replaceAll('/xx/xx/xx/evil', '/../../../evil'), 'latin1'));
  const before = await snapshot(b.root);
  await restore(b.library, b.journal, { file, targets: [{ projectId: id, folder: b.code('tide-clock'), include: true }], personal: false, settings: true, mode: 'add' }).catch(() => undefined);
  assert.deepEqual(await snapshot(b.root), before);
  // Nor by the names of its empty folders.
  const folders = [`projects/${id}/../../../evil`, `projects/${id}//evil`, '../evil', '/tmp/evil', 'projects/other/evil/x', 'personal/hooks/evil', `projects/${id}/memory/evil`, 7, null];
  const file2 = await forged(b, [], { ...manifest, links: [], folders });
  await restore(b.library, b.journal, { file: file2, targets: [{ projectId: id, folder: b.code('tide-clock'), include: true }], personal: true, settings: true, mode: 'add' });
  assert.deepEqual(await snapshot(b.root), before);

  const bad = { ...manifest, projects: [{ ...project, id: '../../up' }] };
  await assert.rejects(restore(b.library, b.journal, { file: await forged(b, [], bad), targets: [{ projectId: '../../up', folder: b.code('x'), include: true }], personal: false, settings: true, mode: 'add' }), /does not describe/);
});

test('damaged and foreign files are refused in plain words', async (t) => {
  const b = await bench(t);
  const file = await save(b);
  const bytes = await fsp.readFile(file);
  await fsp.writeFile(file, bytes.subarray(0, bytes.length - 500));
  await assert.rejects(previewRestore(b.library, file), /damaged/);
  await fsp.writeFile(file, 'hello');
  await assert.rejects(previewRestore(b.library, file), /not a Sienna backup/);
  await assert.rejects(previewRestore(b.library, await forged(b, [], { format: 9, projects: [] })), /newer version/);
});

test('folders are translated between computers', () => {
  assert.equal(translateFolder('/home/anna/code/app', '/home/anna', '/Users/bruno'), path.join('/Users/bruno', 'code', 'app'));
  assert.equal(translateFolder('C:\\Users\\Anna\\code\\app', 'C:\\Users\\Anna', '/home/bruno'), path.join('/home/bruno', 'code', 'app'));
  assert.equal(translateFolder('/srv/app', '/home/anna', '/home/bruno'), null, 'outside the home folder, ask');
  assert.equal(formatBytes(1_234_567), '1.2 MB');
});
