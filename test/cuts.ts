/**
 * Stops every kind of change, and every kind of undo, at each single disk
 * operation: once as a passing error, once as if the computer went off. After
 * the next start everything has to be as if nothing had happened.
 *
 *   npm run test:cuts
 */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { bench, snapshot, type Bench } from './help.ts';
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
    if (cut.count === cut.at || (cut.off && cut.count > cut.at)) throw Object.assign(new Error(`stopped at ${name}`), { code: 'EIO' });
    return real(...args);
  } });
}

const go = (b: Bench, from: string, to: string, mode: CarryRequest['mode']) => () =>
  carry(b.library, b.journal, { projectId: folderName(b.code(from)), to: b.code(to), mode, conversations: true, scratchpads: true, settings: true, updatePaths: true });
const kinds: Record<string, (b: Bench) => Promise<() => Promise<Outcome>>> = {
  move: async (b) => go(b, 'tide-clock', 'harbour-clock', 'move'),
  merge: async (b) => go(b, 'harbour-map', 'paper-boats', 'move'),
  join: async (b) => go(b, 'field-app', 'field-notes', 'move'),
  copy: async (b) => go(b, 'tide-clock', 'harbour-clock', 'copy'),
  share: async (b) => go(b, 'harbour-map', 'paper-boats', 'share'),
  remove: async (b) => () => removeItem(b.library, b.journal, folderName(b.code('tide-clock')), 'project'),
  replace: async (b) => {
    const [folder, file] = [b.code('tide-clock'), path.join(path.dirname(b.root), 'b.sienna')];
    await backup(b.library, { scope: { kind: 'project', projectId: folderName(folder) }, conversations: true, scratchpads: true, dependencies: true, personal: false }, file, '');
    return () => restore(b.library, b.journal, { file, targets: [{ projectId: folderName(folder), folder, include: true }], personal: false, settings: true, mode: 'replace' });
  },
};

/** One attempt in a library of its own. Returns how many operations it took. */
async function attempt(kind: string, what: 'change' | 'undo', at: number, off: boolean): Promise<number> {
  const ends: (() => unknown)[] = [];
  Object.assign(cut, { count: 0, at: Infinity, off: false });
  const b = await bench({ after: (end: () => unknown) => ends.push(end) } as unknown as TestContext);
  try {
    const change = await kinds[kind]!(b);
    // Locks are left behind by a crash, and given up after a while. Dates are kept, but not of folders.
    const state = async () => Object.fromEntries(Object.entries(await snapshot(b.root)).filter(([name]) => !name.endsWith('.lock')));
    const before = await state();
    const id = what === 'undo' ? (await change()).activityId ?? '' : '';
    Object.assign(cut, { count: 0, at, off });
    await (what === 'undo' ? b.journal.undo(id) : change()).catch(() => undefined);
    const { count } = cut;
    Object.assign(cut, { at: Infinity, off: false });
    if (at === Infinity) return count;

    for (const file of [b.library.at.configFile, path.join(b.configDir, 'history.jsonl')]) await fsp.rm(`${file}.lock`, { recursive: true, force: true });
    const journal = new Journal(path.dirname(b.journal.folder));
    assert.deepEqual((await journal.recover()).filter((one) => one.error !== null), []);
    // Failing before the first step leaves the change as it was made.
    for (const one of await journal.list()) if (one.undoable) await journal.undo(one.id);
    const after = await state();
    // When removing an empty folder is what fails, that folder stays.
    for (const name of Object.keys(after)) if (!(name in before) && after[name] === 'folder') delete after[name];
    assert.deepEqual(after, before, `${kind}, ${what}, stopped at operation ${at}${off ? ' for good' : ''}`);
    return count;
  } finally {
    Object.assign(cut, { at: Infinity, off: false });
    for (const end of ends) await end();
  }
}

const started = Date.now();
const PARTS = 8;
const [only, part] = process.argv.slice(2);
if (only) {
  let stops = 0;
  for (const what of ['change', 'undo'] as const) {
    const total = await attempt(only, what, Infinity, false);
    for (const off of [false, true]) {
      for (let at = 1; at <= total; at++) {
        if (part !== undefined && at % PARTS !== Number(part)) continue;
        await attempt(only, what, at, off);
        stops++;
      }
    }
  }
  if (part === undefined) console.log(`${only}: stopped ${stops} times, always put back`);
  else process.send?.(stops);
} else {
  // In processes of their own, because the stopping is done for a whole process. Each takes every eighth stop of one kind.
  const { spawn } = await import('node:child_process');
  const stops = Object.fromEntries(Object.keys(kinds).map((kind) => [kind, 0]));
  const waiting = Array.from({ length: PARTS }, (_, i) => Object.keys(kinds).map((kind) => [kind, String(i)] as const)).flat();
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(waiting.length, os.availableParallelism()) }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [kind, number] = next;
      const child = spawn(process.execPath, [...process.execArgv, import.meta.filename, kind, number], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      child.on('message', (count: number) => (stops[kind]! += count));
      if ((await new Promise((resolve) => child.on('close', resolve))) !== 0) failed = true;
    }
  }));
  for (const [kind, count] of Object.entries(stops)) console.log(`${kind}: stopped ${count} times`);
  console.log(failed ? 'FAILED' : `All put back, in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exitCode = failed ? 1 : 0;
}
