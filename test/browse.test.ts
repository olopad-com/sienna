import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { Browser, mayRead } from '../src/core/browse.ts';
import { allowed, folderName, shortScratchpadName } from '../src/core/paths.ts';
import type { Place, ScratchFile } from '../src/core/types.ts';
import { sortOf } from '../src/shared/sorts.ts';
import { bench, type Bench } from './help.ts';

const onWindows = process.platform === 'win32';

async function setUp(b: Bench): Promise<{ browser: Browser; at: Place & { projectId: string; sessionId: string }; pad: string }> {
  const projectId = folderName(b.code('tide-clock'));
  const session = b.library.conversations(projectId).find((one) => one.title === 'Fix the spring tide drift');
  assert.ok(session?.scratchpad);
  return { browser: new Browser(b.library), at: { projectId, sessionId: session.sessionId, area: 'scratchpad', folder: '' }, pad: session.scratchpad };
}

test('walks down from all projects to a folder', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  const top = await browser.folder({ projectId: null, sessionId: null, area: 'scratchpad', folder: '' });
  assert.deepEqual(top.folders.map((one) => one.name).sort(), ['harbour-map', 'tide-clock']);
  assert.ok(top.counted);

  const project = await browser.folder({ ...at, sessionId: null });
  const session = project.folders.find((one) => one.name === 'Fix the spring tide drift');
  assert.ok(session && session.type === 'session' && (session.files ?? 0) > 6 && session.pictures.length === 4);

  const inside = await browser.folder(at);
  assert.deepEqual(inside.trail.map((one) => one.name), ['All projects', 'tide-clock', 'Fix the spring tide drift']);
  assert.deepEqual(inside.folders.map((one) => [one.type, one.name]), [['output', 'Command output'], ['results', 'Saved results'], ['folder', 'check'], ['folder', 'frames']]);
  assert.ok(inside.files.some((one) => one.file === 'spring-tide.svg' && one.look === 'image'));

  const check = await browser.folder({ ...at, folder: 'check' });
  assert.deepEqual(check.folders.map((one) => [one.type, one.name, one.files]), [['packages', 'node_modules', 1]]);
  const packages = await browser.folder({ ...at, folder: 'check/node_modules' });
  assert.deepEqual([packages.trail.at(-1)?.name, packages.folders.map((one) => one.name)], ['node_modules', ['left-pad']]);
  await assert.rejects(browser.folder({ ...at, folder: 'nowhere' }), /no longer there/);
});

test('names the output of a command after what it was for', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  assert.deepEqual((await browser.below({ ...at, area: 'output' }, 'all')).files.map((one) => one.title), [null], 'not known before the conversation is read');
  await b.library.index(at.projectId, at.sessionId);
  assert.deepEqual((await browser.below({ ...at, area: 'output' }, 'all')).files.map((one) => one.title), ['Watch the display for an hour']);
  const output = await browser.folder({ ...at, area: 'output' });
  assert.deepEqual(output.files.map((one) => one.title), ['Watch the display for an hour']);
  const results = await browser.folder({ ...at, area: 'results' });
  assert.deepEqual(results.files.map((one) => one.title), ['Download the tables of the harbour office']);
  assert.equal(browser.file({ ...at, area: 'output', file: output.files[0]!.file }).look, 'text');
});

test('shows what Claude writes at once, before it is counted', async (t) => {
  const b = await bench(t);
  const { browser, at, pad } = await setUp(b);
  await fsp.mkdir(path.join(pad, 'new', 'deep'), { recursive: true });
  await fsp.writeFile(path.join(pad, 'just-now.txt'), 'hello\n');
  const now = await browser.folder(at);
  assert.ok(now.files.some((one) => one.file === 'just-now.txt'));
  assert.deepEqual(now.folders.filter((one) => one.name === 'new').map((one) => one.files), [null]);
});

test('gathers pictures and sounds below a place', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  const names = async (place: Place): Promise<string[]> => (await browser.below(place, 'media')).files.map((one) => one.file).sort();
  const all = await names({ ...at, projectId: null, sessionId: null });
  assert.ok(all.includes('moorings-1962.svg') && all.includes('tide-bell.wav'));
  const project = await names(at);
  assert.ok(!project.includes('moorings-1962.svg') && project.includes('frames/hour-06.svg') && !project.some((one) => /csv|md/.test(one)));
  assert.ok((await names({ ...at, folder: 'frames' })).every((one) => one.startsWith('frames/')));
  const png = (await browser.below(at, 'media')).files.find((one) => one.file === 'drift-by-hour.png');
  assert.deepEqual(await browser.sizes([png!.path, path.join(b.root, 'elsewhere.png')]), [{ width: 1280, height: 720 }, null]);
  const everything = await browser.below(at, 'all');
  assert.ok(everything.files.some((one) => one.area === 'output') && everything.files.some((one) => one.area === 'results'));
  assert.deepEqual(everything.files.map((one) => one.modified), everything.files.map((one) => one.modified).sort((x, y) => y - x));
});

test('lists pictures without opening one, and measures only those it is asked for', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  const opened: string[] = [];
  const [now, later] = [fs.openSync, fsp.open];
  t.mock.method(fs, 'openSync', (...args: Parameters<typeof now>) => (opened.push(path.basename(String(args[0]))), now(...args)));
  t.mock.method(fsp, 'open', (...args: Parameters<typeof later>) => (opened.push(path.basename(String(args[0]))), later(...args)));
  const { files } = await browser.below({ ...at, projectId: null, sessionId: null }, 'media');
  const pictures = files.filter((one) => one.look === 'image');
  assert.ok(pictures.length > 4);
  assert.deepEqual(opened, [], 'a virus scanner may look into each one that is opened');
  const [one, two] = pictures as [ScratchFile, ScratchFile];
  assert.ok((await browser.sizes([one.path, two.path])).every((size) => size && size.width > 0));
  assert.deepEqual(opened.toSorted(), [one, two].map(({ file }) => path.basename(file)).toSorted());
  await browser.sizes([two.path]);
  await browser.below(at, 'media');
  assert.equal(opened.length, 2, 'each of them once');
});

test('says what the conversations behind the files are called, and only of those that are there', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  const top: Place = { ...at, projectId: null, sessionId: null };
  assert.deepEqual(Object.values((await browser.below(top, 'media')).titles).sort(), ['Fix the spring tide drift', 'Map the old moorings']);
  assert.deepEqual((await browser.below(at, 'all')).titles, { [at.sessionId]: 'Fix the spring tide drift' });
  await fsp.rm(path.join(b.data(b.code('tide-clock')), `${at.sessionId}.jsonl`));
  await b.look();
  const left = await browser.below(top, 'media');
  assert.ok(left.files.some((one) => one.sessionId === at.sessionId), 'its pictures are still there');
  assert.deepEqual(Object.values(left.titles), ['Map the old moorings']);
});

test('looks through every file by sort and by words in the name', async (t) => {
  const b = await bench(t);
  const { browser, at } = await setUp(b);
  const everything = await browser.below(at, 'all');
  assert.equal(Object.values(everything.sorts).reduce((sum, one) => sum + one, 0), everything.total);
  const logs = await browser.below(at, 'all', { only: 'log' });
  assert.ok(logs.total > 0 && logs.total === everything.sorts.log && logs.files.every((one) => sortOf(one) === 'log'));
  assert.deepEqual(logs.sorts, everything.sorts, 'the other sorts still say how many there are');
  const hours = await browser.below(at, 'all', { contains: '  HOUR frames ' });
  assert.ok(hours.total > 1 && hours.files.every((one) => one.file.startsWith('frames/hour')));
  assert.equal(hours.sorts.media, hours.total);
  assert.equal((await browser.below(at, 'all', { contains: 'nothing-is-called-this' })).total, 0);

  const weights = await browser.weights(at);
  assert.ok(weights.some((one) => one.sort === 'packages'));
  assert.deepEqual(weights.map((one) => one.bytes), weights.map((one) => one.bytes).sort((x, y) => y - x));
  assert.equal(browser.file({ ...at, file: 'check/node_modules' }).bundle?.files, 1, 'a folder of packages says how many it holds');
  const { folders } = await browser.folder({ ...at, sessionId: null });
  assert.deepEqual([everything.packages, everything.total + everything.packages], [1, folders.find((one) => one.place.sessionId === at.sessionId)?.files], 'what is not listed is counted');
});

test('shows what is in both scratchpads of a conversation', async (t) => {
  const b = await bench(t);
  const { browser, at, pad } = await setUp(b);
  const short = path.join(b.library.at.tempRoots[0]!, 's', shortScratchpadName(at.sessionId), 'scratchpad');
  for (const [folder, words] of [[pad, 'the older one'], [short, 'the newer one, longer']] as const) {
    for (const file of ['plan.txt', 'frames/plan.txt', 'check/node_modules/right-pad/index.js']) {
      await fsp.mkdir(path.dirname(path.join(folder, file)), { recursive: true });
      await fsp.writeFile(path.join(folder, file), words);
    }
  }
  await b.look();
  const { folders, files } = await browser.folder(at);
  assert.deepEqual(folders.filter((one) => one.type === 'folder').map((one) => [one.name, one.files]), [['check', 5], ['frames', 26]], 'one row for both');
  assert.deepEqual((await browser.folder({ ...at, folder: 'check' })).folders.map((one) => [one.name, one.files]), [['node_modules', 3]]);
  const all = (await browser.below(at, 'all')).files;
  for (const list of [files, (await browser.folder({ ...at, folder: 'frames' })).files, all]) {
    const plans = list.filter((one) => one.file.endsWith('plan.txt'));
    assert.equal(new Set(plans.map((one) => one.path)).size, list === all ? 4 : 2);
    for (const one of plans) assert.deepEqual([browser.file(one).path, browser.file(one).bytes], [one.path, one.bytes], 'each opens as itself');
  }
  // The path only says which one is meant. It never leads anywhere by itself.
  const { path: first } = browser.file({ ...at, file: 'plan.txt' });
  assert.equal(first, path.join(pad, 'plan.txt'));
  for (const other of [path.join(b.configDir, '.credentials.json'), path.join(pad, 'compare.csv'), '']) assert.equal(browser.file({ ...at, file: 'plan.txt', path: other }).path, first);
  await fsp.rm(path.join(short, 'plan.txt'));
  assert.throws(() => browser.file({ ...at, file: 'plan.txt', path: path.join(short, 'plan.txt') }), /no longer there/, 'the other one does not take its place');
});

test('opens names that begin with two dots', async (t) => {
  const b = await bench(t);
  const { browser, at, pad } = await setUp(b);
  await fsp.mkdir(path.join(pad, '..more'));
  for (const file of ['..draft.txt', '..more/inside.txt']) {
    await fsp.writeFile(path.join(pad, file), 'hello\n');
    assert.equal(browser.file({ ...at, file }).bytes, 6);
  }
  assert.deepEqual((await browser.folder({ ...at, folder: '..more' })).files.map((one) => one.file), ['..more/inside.txt']);
});

test('lists sign-in data in a scratchpad, and never reads it', async (t) => {
  const b = await bench(t);
  const { browser, at, pad } = await setUp(b);
  await fsp.mkdir(path.join(pad, 'config'));
  for (const name of ['.credentials.json', '.Credentials.json.bak', '.credentials.json.overflow-1', '.claude.json', '.claude.json.backup', 'credentials.json']) await fsp.writeFile(path.join(pad, 'config', name), '{}');
  const { files } = await browser.folder({ ...at, folder: 'config' });
  assert.deepEqual(files.filter(mayRead).map((one) => one.file), ['config/credentials.json']);
  assert.deepEqual([files.length, files.every((one) => one.link === null)], [6, true]);
});

test('a path on another computer is refused before the disk is asked', async (t) => {
  const b = await bench(t);
  const asked = t.mock.method(fs, 'realpathSync');
  for (const file of ['//203.0.113.7/share/x.png', '\\\\203.0.113.7\\share\\x.png', '/\\203.0.113.7/share/x.png', '//?/UNC/203.0.113.7/share/x.png']) {
    assert.ok(path.win32.resolve(file).startsWith('\\\\'), 'to Windows it names another computer');
    assert.equal(allowed(file, [b.configDir, ...b.library.at.tempRoots]), null);
  }
  assert.equal(asked.mock.callCount(), 0);
  assert.equal(allowed(b.configDir, [b.configDir]), b.configDir);
  if (onWindows) return;
  await fsp.symlink(b.configDir, path.join(b.root, 'linked'));
  assert.equal(allowed(path.join(b.root, 'linked', 'CLAUDE.md'), [b.configDir]), path.join(b.configDir, 'CLAUDE.md'), 'a way through a link is still one');
});

test('stays inside Claude Code’s folders', { skip: onWindows }, async (t) => {
  const b = await bench(t);
  const { browser, at, pad } = await setUp(b);
  const secret = path.join(b.root, 'secret.txt');
  await fsp.writeFile(secret, 'mine\n');
  await fsp.symlink(secret, path.join(pad, 'way-out.txt'));
  await fsp.symlink(b.root, path.join(pad, 'way-out'));
  await fsp.symlink(path.join(b.configDir, '.credentials.json'), path.join(pad, 'sign-in.json'));
  const { files, folders } = await browser.folder(at);
  assert.ok(!folders.some((one) => one.name === 'way-out'));
  for (const name of ['way-out.txt', 'way-out', 'sign-in.json']) {
    const found = files.find((one) => one.file === name);
    assert.ok(found?.link && found.bytes === 0, `${name} is shown as a link that is not followed`);
    assert.ok(!mayRead(browser.file({ ...at, file: name })), `${name} is not read`);
  }
  await assert.rejects(browser.folder({ ...at, folder: 'way-out' }), /no longer there/);
  await assert.rejects(browser.folder({ ...at, folder: '../..' }), /no longer there/);
  assert.throws(() => browser.file({ ...at, file: '../../../secret.txt' }), /no longer there/);
  assert.throws(() => browser.file({ ...at, file: 'way-out/secret.txt' }), /no longer there/);
  assert.throws(() => browser.file({ ...at, projectId: '..', file: 'x' }), /Unknown project/);
  await assert.rejects(browser.folder({ ...at, sessionId: '../x' }), /./);
  assert.equal(allowed(path.join(b.configDir, '.credentials.json'), [b.configDir]), null);
  assert.equal(allowed(path.join(b.configDir, '.claude.json'), [b.configDir]), null);
});
