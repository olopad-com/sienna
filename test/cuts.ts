/**
 * Stops every kind of change, and every kind of undo, at each single disk
 * operation: once as a passing error, once as if the computer went off. After
 * the next start everything has to be as if nothing had happened.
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
import { Journal } from '../src/core/journal.ts';
import { folderName } from '../src/core/paths.ts';
import type { CarryRequest, Outcome } from '../src/core/types.ts';

const cut = { count: 0, at: Infinity, off: false };
const operations = ['rename', 'rm', 'cp', 'mkdir', 'writeFile', 'appendFile', 'unlink', 'symlink', 'rmdir', 'utimes'] as const;
for (const name of operations) {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>;
  Object.assign(fsp, { [name]: async (...args: unknown[]) => {
    cut.count++;
    if (cut.count === cut.at || (cut.off && cut.count > cut.at)) {
      // A lock that stays is given up after ten seconds. Nobody has to wait for them here.
      if (name === 'rmdir' && String(args[0]).endsWith('.lock')) fs.utimesSync(String(args[0]), 0, 0);
      throw Object.assign(new Error(`stopped at ${name}`), { code: 'EIO' });
    }
    return real(...args);
  } });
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
};

type What = 'change' | 'undo';
interface Job { kind: string; what: What; at?: number; off?: boolean }

interface Used extends Bench {
  before: Record<string, string>;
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
  await backup(b.library, { scope: { kind: 'project', projectId: folderName(folder) }, conversations: true, scratchpads: true, dependencies: true, personal: false }, backupOf(b), '');
  return { ...b, before: snapshot(b.root), settings: await read(b.library.at.configFile), end: async () => { for (const end of ends) await end(); } };
}

/** One attempt. Without `at` nothing is stopped, and it returns how many operations the change and its undo take. */
async function attempt({ kind, what, at = Infinity, off = false }: Job): Promise<Record<What, number>> {
  const last = (used ??= await anew());
  const b: Bench = { ...last, library: await openLibrary(last), journal: new Journal(path.dirname(last.journal.folder)) };
  const change = (): Promise<Outcome> => kinds[kind]!(b);
  const counts = { change: 0, undo: 0 };
  const stopped = async (name: What, work: () => Promise<unknown>): Promise<void> => {
    Object.assign(cut, { count: 0, at, off });
    await work().catch((error: unknown) => {
      if (at === Infinity) throw error;
    });
    counts[name] = cut.count;
    Object.assign(cut, { at: Infinity, off: false });
  };
  try {
    let id = '';
    if (at === Infinity) await stopped('change', async () => (id = (await change()).activityId ?? ''));
    else if (what === 'undo') id = (await change()).activityId ?? '';
    await (what === 'undo' ? stopped('undo', () => b.journal.undo(id)) : stopped('change', change));

    for (const file of [b.library.at.configFile, path.join(b.configDir, 'history.jsonl')]) await fsp.rm(`${file}.lock`, { recursive: true, force: true });
    const journal = new Journal(path.dirname(b.journal.folder));
    assert.deepEqual((await journal.recover()).filter((one) => one.error !== null), []);
    // Failing before the first step leaves the change as it was made.
    for (const one of await journal.list()) if (one.undoable) await journal.undo(one.id);
    const after = snapshot(b.root);
    // Locks are left behind by a crash, and given up after a while. When removing an empty folder is what fails, that folder stays.
    const left = Object.keys(after).filter((name) => name.endsWith('.lock') || (!(name in last.before) && after[name] === 'folder'));
    for (const name of left) delete after[name];
    assert.deepEqual(after, last.before);
    // All is as it was. Without these leftovers, and with the settings in their old order, it is so to the letter.
    for (const extra of [...left.map((name) => path.join(b.root, name)), path.dirname(b.journal.folder)]) await fsp.rm(extra, { recursive: true, force: true });
    await fsp.writeFile(b.library.at.configFile, last.settings);
    return counts;
  } catch (error) {
    Object.assign(cut, { at: Infinity, off: false });
    used = null;
    await last.end();
    throw error;
  }
}

if (process.send) {
  // One of several that work through the list side by side: the stopping is done for a whole process.
  process.on('message', (job: Job) => void attempt(job).then((counts) => process.send?.({ counts }), (error: Error) => process.send?.({ error: error.message })));
  process.on('disconnect', () => void used?.end());
  process.send({ ready: true });
} else {
  const { fork } = await import('node:child_process');
  const started = Date.now();
  const [only] = process.argv.slice(2);
  const jobs: Job[] = Object.keys(kinds).filter((kind) => !only || kind === only).map((kind) => ({ kind, what: 'undo' }));
  const stops = Object.fromEntries(jobs.map(({ kind }) => [kind, 0]));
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
    const answer = (): Promise<{ counts?: Record<What, number>; error?: string }> => new Promise((resolve) => {
      const gone = (): void => resolve({ error: 'its process ended' });
      child.once('exit', gone).once('message', (value) => {
        child.off('exit', gone);
        resolve(value as { counts?: Record<What, number>; error?: string });
      });
    });
    await answer();
    for (let job = await next(); job; job = await next()) {
      child.send(job);
      const { counts, error } = await answer();
      if (error !== undefined) console.log(`FAILED ${job.kind}, ${job.what}${job.at ? `, stopped at operation ${job.at}${job.off ? ' for good' : ''}` : ''}: ${error}`);
      if (error !== undefined) failed++;
      if (job.at) stops[job.kind]!++;
      else {
        for (const what of ['change', 'undo'] as const) for (const off of [false, true]) for (let at = 1; at <= (counts?.[what] ?? 0); at++) jobs.push({ kind: job.kind, what, at, off });
        counting--;
        for (const go of idle.splice(0)) go();
      }
      if (child.exitCode !== null || child.signalCode !== null) break;
    }
    if (child.connected) child.disconnect();
  }));
  for (const [kind, count] of Object.entries(stops)) console.log(`${kind}: stopped ${count} times`);
  console.log(failed || jobs.length ? `${failed + jobs.length} FAILED` : `All put back, in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exitCode = failed || jobs.length ? 1 : 0;
}
