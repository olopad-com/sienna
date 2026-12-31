/**
 * Stops every kind of change, and every kind of undo, at each single disk
 * operation: once as a passing error, once as if the computer went off. After
 * the next start everything has to be as if nothing had happened, or as if
 * nothing had been stopped. In kinds that are `far`, the temp folder is on
 * another drive than Sienna's own files.
 *
 *   npm run test:cuts [-- <kind>]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { bench, openLibrary, read, snapshot, type Bench } from './help.ts';
import { backup, restore } from '../src/core/backup.ts';
import { carry, removeItem } from '../src/core/carry.ts';
import { remove } from '../src/core/files.ts';
import { Journal } from '../src/core/journal.ts';
import { folderName } from '../src/core/paths.ts';
import type { CarryRequest, Outcome } from '../src/core/types.ts';

const cut = { count: 0, at: Infinity, off: false, done: [] as [string, string][] };
let apart: string | null = null;
const operations = ['rename', 'rm', 'cp', 'mkdir', 'writeFile', 'appendFile', 'unlink', 'symlink', 'rmdir', 'utimes', 'chmod'] as const;
for (const name of operations) {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>;
  Object.assign(fsp, { [name]: async (...args: unknown[]) => {
    cut.count++;
    if (cut.at === Infinity) cut.done.push([name, String(args[0])]);
    if (cut.count === cut.at || (cut.off && cut.count > cut.at)) {
      // A lock that stays is given up after ten seconds. Nobody has to wait for them here.
      if (name === 'rmdir' && String(args[0]).endsWith('.lock')) fs.utimesSync(String(args[0]), 0, 0);
      throw Object.assign(new Error(`stopped at ${name}`), { code: 'EIO' });
    }
    const [there, here] = args.map((one) => apart !== null && String(one).startsWith(apart));
    if (name === 'rename' && there !== here) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return real(...args);
  } });
}
/** Where to stop. A folder is deleted one by one, and the first, the middle and the last of it tell as much as all. */
function stopsIn(done: [string, string][]): number[] {
  const stops: number[] = [];
  for (let last = done.length - 1; last >= 0; ) {
    const [name, folder] = done[last]!;
    let first = last;
    while (name === 'rmdir' && first > 0 && ['unlink', 'rmdir'].includes(done[first - 1]![0]) && done[first - 1]![1].startsWith(folder + path.sep)) first--;
    stops.push(...new Set([last, (first + last) >> 1, first]));
    last = first - 1;
  }
  return stops.reverse().map((one) => one + 1);
}
// Waiting for the disk helps when the power fails, which nothing here can tell. On a slow disk it would take most of the time.
const handle = await fsp.open(import.meta.filename);
Object.assign(Object.getPrototypeOf(handle) as object, { sync: () => Promise.resolve() });
await handle.close();

const go = (b: Bench, from: string, to: string, mode: CarryRequest['mode']): Promise<Outcome> =>
  carry(b.library, b.journal, { projectId: folderName(b.code(from)), to: b.code(to), mode, conversations: true, scratchpads: true, settings: true, updatePaths: true });
const backupOf = (b: Bench): string => path.join(path.dirname(b.root), 'b.sienna');
const kinds: Record<string, (b: Bench) => Promise<Outcome>> = {
  move: (b) => go(b, 'tide-clock', 'harbour-clock', 'move'),
  merge: (b) => go(b, 'harbour-map', 'paper-boats', 'move'),
  join: (b) => go(b, 'field-app', 'field-notes', 'move'),
  copy: (b) => go(b, 'tide-clock', 'harbour-clock', 'copy'),
  share: (b) => go(b, 'harbour-map', 'paper-boats', 'share'),
  remove: (b) => removeItem(b.library, b.journal, folderName(b.code('tide-clock')), 'project'),
  replace: (b) => {
    const folder = b.code('tide-clock');
    return restore(b.library, b.journal, { file: backupOf(b), targets: [{ projectId: folderName(folder), folder, include: true }], personal: false, settings: true, mode: 'replace' });
  },
  'move, far': (b) => go(b, 'tide-clock', 'harbour-clock', 'move'),
  'remove, far': (b) => removeItem(b.library, b.journal, folderName(b.code('tide-clock')), 'project'),
  'copy, went on': (b) => go(b, 'tide-clock', 'harbour-clock', 'copy'),
  'remove, went on, far': (b) => removeItem(b.library, b.journal, folderName(b.code('tide-clock')), 'project'),
};
const padOf = (library: Bench['library'], folder: string): string => library.conversations(folderName(folder)).find((one) => one.scratchpad)!.scratchpad!;
/** What is written after the change and before it is undone, beside read-only folders. It has to stay. */
async function goOn(b: Used, kind: string): Promise<void> {
  const copied = kind.startsWith('copy') && b.code('harbour-clock');
  const memory = path.join(b.data(copied || b.code('tide-clock')), 'memory');
  const pad = copied ? padOf(await openLibrary(b), copied) : b.pad;
  await fsp.mkdir(memory, { recursive: true });
  await fsp.mkdir(path.join(pad, 'mod', 'lib@v1', 'later'), { recursive: true }).catch(() => fsp.mkdir(path.join(pad, 'mod', 'later')));
  for (const file of [path.join(memory, 'mine.md'), path.join(pad, 'mine.txt'), path.join(pad, 'mod', 'mine.txt')]) await fsp.writeFile(file, 'mine');
  await fsp.appendFile(path.join(memory, 'MEMORY.md'), '- [Mine](mine.md) — later\n');
  const later = new Date(Date.now() + 60_000);
  for (const file of [path.join(memory, 'mine.md'), path.join(memory, 'MEMORY.md'), path.join(pad, 'mine.txt'), path.join(pad, 'mod', 'mine.txt')]) await fsp.utimes(file, later, later);
}

type What = 'change' | 'undo';
interface Job { kind: string; what: What; at?: number; off?: boolean }

interface Used extends Bench {
  before: Record<string, string>;
  modes: Record<string, string>;
  /** The scratchpad of a conversation in `tide-clock`. */
  pad: string;
  /** Its settings file to the letter. `before` only has what it means. */
  settings: string;
  end: () => Promise<void>;
}
/** The library of the last attempt. It was found to be as before, so the next one starts from it. After a failure there is a new one. */
let used: Used | null = null;

async function anew(): Promise<Used> {
  const ends: (() => Promise<void>)[] = [];
  const b = await bench({ after: (end: () => Promise<void>) => ends.push(end) } as unknown as TestContext);
  const folder = b.code('tide-clock');
  const pad = padOf(b.library, folder);
  await fsp.mkdir(path.join(pad, 'clone.git', 'refs'), { recursive: true });
  // As the cache of a package manager has them.
  await fsp.mkdir(path.join(pad, 'mod', 'lib@v1', 'inner'), { recursive: true });
  for (const file of ['a.go', 'inner/b.go'].map((name) => path.join(pad, 'mod', 'lib@v1', name))) {
    await fsp.writeFile(file, 'package a', { mode: 0o444 });
    await fsp.utimes(file, 1_773_418_800, 1_773_418_800); // To the second: on the way to another drive, the rest is rounded.
  }
  for (const one of ['inner', '.']) await fsp.chmod(path.join(pad, 'mod', 'lib@v1', one), 0o555);
  if (process.platform !== 'win32') await fsp.symlink('clone.git', path.join(pad, 'latest'));
  await backup(b.library, { scope: { kind: 'project', projectId: folderName(folder) }, conversations: true, scratchpads: true, dependencies: true, personal: false }, backupOf(b), '');
  return { ...b, pad, before: snapshot(b.root), modes: modesOf(b.root), settings: await read(b.library.at.configFile), end: async () => { for (const end of ends) await end(); } };
}

/** Who may do what with each folder. Windows has nothing like it. */
function modesOf(root: string): Record<string, string> {
  if (process.platform === 'win32') return {};
  return Object.fromEntries(Object.entries(snapshot(root)).filter(([, what]) => what === 'folder').map(([name]) => [name, (fs.statSync(path.join(root, name)).mode & 0o7777).toString(8)]));
}

/** All is back as it was, and what was written later is still there, once. */
async function checkWentOn(b: Used, after: Record<string, string>, modes: Record<string, string>): Promise<void> {
  const isList = (name: string): boolean => path.basename(name) === 'MEMORY.md';
  const isMine = (name: string): boolean => /^mine\.\w+$/.test(path.basename(name));
  const steady = (all: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(all).filter(([name]) => name in b.before && !isList(name)));
  assert.deepEqual(steady(after), steady(b.before));
  assert.deepEqual(Object.fromEntries(Object.entries(modes).filter(([name]) => name in b.modes)), b.modes);
  const files = Object.keys(after).filter((name) => after[name] !== 'folder');
  const added = files.filter((name) => !(name in b.before) && !isList(name));
  assert.deepEqual(added.map((name) => path.basename(name)).sort(), ['mine.md', 'mine.txt', 'mine.txt']);
  assert.ok(added.every(isMine));
  for (const name of files.filter(isList)) {
    const folder = path.dirname(path.join(b.root, name));
    const notes = [...(await read(path.join(b.root, name))).matchAll(/\]\(([^)]+)\)/g)].map((one) => one[1]!);
    for (const note of notes) assert.ok(fs.existsSync(path.join(folder, note)), `${name} names ${note}, which is gone`);
    assert.equal(notes.includes('mine.md'), fs.existsSync(path.join(folder, 'mine.md')), `${name} and mine.md`);
    assert.equal(new Set(notes).size, notes.length);
  }
}

/** One attempt. Without `at` nothing is stopped, and it returns where the change and its undo can be. */
async function attempt({ kind, what, at = Infinity, off = false }: Job): Promise<Record<What, number[]>> {
  const wentOn = kind.includes('went on') && what === 'undo';
  const last = (used ??= await anew());
  const b: Bench = { ...last, library: await openLibrary(last), journal: new Journal(path.dirname(last.journal.folder)) };
  const change = (): Promise<Outcome> => kinds[kind]!(b);
  const stops: Record<What, number[]> = { change: [], undo: [] };
  apart = kind.includes('far') ? b.temp : null;
  const stopped = async (name: What, work: () => Promise<unknown>): Promise<void> => {
    Object.assign(cut, { count: 0, at, off, done: [] });
    await work().catch((error: unknown) => {
      if (at === Infinity) throw error;
    });
    stops[name] = stopsIn(cut.done);
    Object.assign(cut, { at: Infinity, off: false });
  };
  try {
    let id = '';
    if (at === Infinity) await stopped('change', async () => (id = (await change()).activityId ?? ''));
    else if (what === 'undo') id = (await change()).activityId ?? '';
    if (wentOn) await goOn(last, kind);
    await (what === 'undo' ? stopped('undo', () => b.journal.undo(id)) : stopped('change', change));

    for (const file of [b.library.at.configFile, path.join(b.configDir, 'history.jsonl')]) await fsp.rm(`${file}.lock`, { recursive: true, force: true });
    const journal = new Journal(path.dirname(b.journal.folder));
    await journal.tidy();
    assert.deepEqual((await journal.recover()).filter((one) => one.error !== null), []);
    // Failing before the first step leaves the change as it was made.
    for (const one of await journal.list()) if (one.undoable) await journal.undo(one.id);
    const after = snapshot(b.root);
    // Locks are left behind by a crash, and given up after a while. When removing an empty folder is what fails, that folder stays.
    const left = Object.keys(after).filter((name) => name.endsWith('.lock') || (!(name in last.before) && after[name] === 'folder'));
    const modes = modesOf(b.root);
    for (const name of left) for (const all of [after, modes]) delete all[name];
    assert.deepEqual((await fsp.readdir(b.journal.folder).catch(() => [])).filter((name) => name.startsWith('.')), []);
    if (wentOn) {
      await checkWentOn(last, after, modes);
      used = null;
      await last.end();
      return stops;
    }
    assert.deepEqual(after, last.before);
    assert.deepEqual(modes, last.modes);
    // All is as it was. Without these leftovers, and with the settings in their old order, it is so to the letter.
    for (const extra of [...left.map((name) => path.join(b.root, name)), path.dirname(b.journal.folder)]) await remove(extra);
    await fsp.writeFile(b.library.at.configFile, last.settings);
    return stops;
  } catch (error) {
    Object.assign(cut, { at: Infinity, off: false });
    used = null;
    await last.end();
    throw error;
  }
}

if (process.send) {
  // One of several that work through the list side by side: the stopping is done for a whole process.
  process.on('message', (job: Job) => void attempt(job).then((stops) => process.send?.({ stops }), (error: Error) => process.send?.({ error: error.message })));
  process.on('disconnect', () => void used?.end());
  process.send({ ready: true });
} else {
  const { fork } = await import('node:child_process');
  const started = Date.now();
  const [only] = process.argv.slice(2);
  const jobs: Job[] = Object.keys(kinds).filter((kind) => !only || kind === only).map((kind) => ({ kind, what: 'undo' }));
  const stopped = Object.fromEntries(jobs.map(({ kind }) => [kind, 0]));
  let counting = jobs.length;
  let failed = jobs.length ? 0 : 1;
  const idle: (() => void)[] = [];
  const next = async (): Promise<Job | undefined> => {
    // While others still count, more is to come.
    while (!jobs.length && counting) await new Promise<void>((resolve) => idle.push(resolve));
    return jobs.shift();
  };
  await Promise.all(Array.from({ length: os.availableParallelism() }, async () => {
    const child = fork(import.meta.filename);
    const answer = (): Promise<{ stops?: Record<What, number[]>; error?: string }> => new Promise((resolve) => {
      const gone = (): void => resolve({ error: 'its process ended' });
      child.once('exit', gone).once('message', (value) => {
        child.off('exit', gone);
        resolve(value as { stops?: Record<What, number[]>; error?: string });
      });
    });
    await answer();
    for (let job = await next(); job; job = await next()) {
      child.send(job);
      const { stops, error } = await answer();
      if (error !== undefined) console.log(`FAILED ${job.kind}, ${job.what}${job.at ? `, stopped at operation ${job.at}${job.off ? ' for good' : ''}` : ''}: ${error}`);
      if (error !== undefined) failed++;
      if (job.at) stopped[job.kind]!++;
      else {
        // Up to the undo, there is no difference to the same kind without it.
        for (const what of job.kind.includes('went on') ? ['undo'] as const : ['change', 'undo'] as const) for (const off of [false, true]) for (const at of stops?.[what] ?? []) jobs.push({ kind: job.kind, what, at, off });
        counting--;
        for (const go of idle.splice(0)) go();
      }
      if (child.exitCode !== null || child.signalCode !== null) break;
    }
    if (child.connected) child.disconnect();
  }));
  for (const [kind, count] of Object.entries(stopped)) console.log(`${kind}: stopped ${count} times`);
  console.log(failed || jobs.length ? `${failed + jobs.length} FAILED` : `All put back, in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exitCode = failed || jobs.length ? 1 : 0;
}
