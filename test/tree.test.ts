import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { folderName } from '../src/core/paths.ts';
import { tally, Tree, type Kept } from '../src/core/tree.ts';
import { bench } from './help.ts';

interface One extends Kept { file: string; packed: number }
const HOUR = 3_600_000;

/** A folder from hours ago, in which nothing has changed since. */
async function setUp(t: TestContext, files: string[]) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-tree-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const file of files) {
    await fsp.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fsp.writeFile(path.join(root, file), file);
  }
  const age = async (): Promise<void> => {
    const then = new Date(Date.now() - 5 * HOUR);
    for (const one of await fsp.readdir(root, { recursive: true })) await fsp.utimes(path.join(root, one), then, then);
    await fsp.utimes(root, then, then);
  };
  await age();
  const tree = new Tree<One>(root, { file: (file, _at, stat) => ({ file, ...stat, packed: 0 }), bundle: ({ file, bytes, modified, used, files }) => ({ file, bytes, modified, used, packed: files }) });
  return { root, tree, age, at: (file: string) => path.join(root, file), names: () => tree.files.map((one) => one.file).sort() };
}
/** How often the disk is asked about a file or for the names in a folder. */
function asked(t: TestContext) {
  const [file, names] = [t.mock.method(fs, 'lstatSync'), t.mock.method(fs, 'readdirSync')];
  return (): { files: number; folders: number } => {
    const found = { files: file.mock.callCount(), folders: names.mock.callCount() };
    file.mock.resetCalls();
    names.mock.resetCalls();
    return found;
  };
}

test('the names of files say how many there are, the same as each of them does', async (t) => {
  const { library } = await bench(t);
  library.forget();
  await library.scan();
  let all = 0;
  for (const { id } of library.projects) {
    const before = await library.measured(id);
    await library.files(id);
    const after = await library.measured(id);
    assert.deepEqual([before.files, before.sorts], [after.files, after.sorts], id);
    assert.ok(before.bytes === null || before.bytes === after.bytes, 'how large they are is not in their names');
    all += after.files;
  }
  assert.ok(all > 40);
});

test('a folder of packages, a link and a file named like a program count by their names as they do otherwise', async (t) => {
  const { root, at } = await setUp(t, ['a.png', 'Dockerfile', 'run.log.2', 'web/package.json', 'web/node_modules/x/node_modules/y/index.js', 'web/node_modules/x/a.png', 'vendor/kept.php']);
  await fsp.symlink(at('a.png'), at('link.png')).catch(() => undefined); // Windows only lets administrators.
  assert.deepEqual(await tally(root), { files: 7, sorts: { media: 1, code: 2, log: 1, data: 1, document: 0, other: 0 } });
});

test('a second look asks folders, and only reads those where something came or went', async (t) => {
  const { tree, at, names, age } = await setUp(t, [...Array.from({ length: 40 }, (_, i) => `old/${i}.txt`), 'new/1.txt', 'deep/er/2.txt']);
  const first = await tree.look();
  const count = asked(t);
  assert.equal(await tree.look(), first, 'the same list while nothing is new');
  assert.deepEqual(count(), { files: 0, folders: 0 });

  await fsp.writeFile(at('new/3.txt'), 'three');
  assert.notEqual(await tree.look(), first);
  assert.ok(names().includes('new/3.txt'));
  const { files, folders } = count();
  assert.ok(folders === 1 && files <= 3, `asked about ${files} files and ${folders} folders`);

  await fsp.rm(at('old/7.txt'));
  await fsp.rename(at('deep/er'), at('deep/est'));
  await tree.look();
  assert.ok(!names().includes('old/7.txt') && !names().includes('deep/er/2.txt') && names().includes('deep/est/2.txt'));
  await age();
  await fsp.rm(at('deep'), { recursive: true });
  await tree.look();
  assert.equal(names().length, 41);
});

test('a file that is being written grows with every look, though its folder says nothing', async (t) => {
  const { root, tree, at } = await setUp(t, ['run.log']);
  await fsp.appendFile(at('run.log'), 'more');
  const then = new Date(Date.now() - HOUR);
  await fsp.utimes(root, then, then);
  await tree.look();
  for (const line of ['one\n', 'two\n']) {
    const before = tree.files;
    await fsp.appendFile(at('run.log'), line);
    await tree.look();
    assert.ok(tree.files !== before && tree.files[0]!.bytes === fs.statSync(at('run.log')).size);
  }
});

test('an old file that is written again in its place is seen at once where someone looks, and soon everywhere else', async (t) => {
  const { tree, at } = await setUp(t, ['a/1.png', 'a/2.png', 'b/3.png']);
  await tree.look();
  for (const file of ['a/1.png', 'b/3.png']) await fsp.writeFile(at(file), 'drawn again');
  const size = (file: string): number => tree.files.find((one) => one.file === file)!.bytes;
  await tree.look();
  assert.deepEqual([size('a/1.png'), size('b/3.png')], [7, 7], 'no folder tells of it');
  tree.again([at('a/1.png'), at('a/gone.png'), path.join(os.tmpdir(), 'elsewhere.png')]);
  assert.deepEqual([size('a/1.png'), size('b/3.png')], [11, 7]);
  for (let i = 0; i < 100 && !(await tree.goOn(Date.now() + 50)); i++);
  assert.equal(size('b/3.png'), 11);
});

test('a disk that does not date its folders is gone through all the same', async (t) => {
  const { root, tree, at, names } = await setUp(t, ['a/1.png']);
  await tree.look();
  const { mtime } = fs.statSync(at('a'));
  await fsp.writeFile(at('a/2.png'), 'two');
  await fsp.utimes(at('a'), mtime, mtime);
  await fsp.utimes(root, mtime, mtime);
  await tree.look();
  assert.deepEqual(names(), ['a/1.png']);
  for (let i = 0; i < 100 && !(await tree.goOn(Date.now() + 50)); i++);
  await tree.look();
  assert.deepEqual(names(), ['a/1.png', 'a/2.png']);
});

test('packages count as one, and are not gone through again while nothing says so', async (t) => {
  const { tree, at, names } = await setUp(t, ['web/package.json', 'web/node_modules/x/index.js']);
  await tree.look();
  assert.deepEqual(names(), ['web/node_modules', 'web/package.json']);
  const count = asked(t);
  await tree.look();
  assert.deepEqual(count(), { files: 0, folders: 0 });
  await fsp.mkdir(at('web/node_modules/y'));
  await fsp.writeFile(at('web/node_modules/y/index.js'), 'y');
  await new Promise((resolve) => setTimeout(resolve, 1000)); // Fifty times as long as it took.
  await tree.look();
  assert.equal(tree.files.find((one) => one.packed)?.packed, 2);
  await tree.look(true);
  assert.equal(tree.files.find((one) => one.packed)?.packed, 2);
});

test('two looks at once, one of them at everything, agree', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  await library.files(id);
  const [, every] = await Promise.all([library.files(id), library.files(id, { every: true })]);
  assert.equal(library.filesNow(id), every);
  library.forget();
  const [soon, all] = await Promise.all([library.files(id), library.files(id, { every: true })]);
  assert.equal(soon, all, 'nothing changed in between');
});

test('what is written while someone looks is there within two seconds', async (t) => {
  const { library, code } = await bench(t);
  const id = folderName(code('tide-clock'));
  const { sessionId } = library.conversations(id).find((one) => one.title === 'Fix the spring tide drift')!;
  const [pad = ''] = library.scratchpads(id, sessionId);
  await library.files(id);
  await fsp.writeFile(path.join(pad, 'just-now.png'), 'x');
  const began = Date.now();
  while (!(await library.files(id)).some((one) => one.file === 'just-now.png')) {
    assert.ok(Date.now() - began < 4000);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok((await library.measured(id)).newest > began - 1000);
});
