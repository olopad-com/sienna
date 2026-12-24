import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { makeSample, type Sample } from '../scripts/sample-library.ts';
import { remove } from '../src/core/files.ts';
import { Journal } from '../src/core/journal.ts';
import { ClaudeLibrary } from '../src/core/library.ts';
import { findLocations, folderName } from '../src/core/paths.ts';

export interface Bench extends Sample {
  library: ClaudeLibrary;
  journal: Journal;
  /** Rereads the disk, as the app does after every change. */
  look: () => Promise<void>;
  data: (folder: string) => string;
}

export async function openLibrary(sample: Sample): Promise<ClaudeLibrary> {
  const library = new ClaudeLibrary(findLocations(sample.env, sample.home));
  // Only the sample's own temp folder: never the real one of whoever runs the tests.
  library.at.tempRoots = library.at.tempRoots.filter((root) => root.startsWith(sample.root));
  await library.scan();
  for (const project of library.projects) await library.files(project.id);
  return library;
}

export async function bench(t: TestContext): Promise<Bench> {
  const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-test-')));
  t.after(() => remove(root)); // Also what is read-only.
  const sample = await makeSample(path.join(root, 'sample'));
  const library = await openLibrary(sample);
  const b: Bench = {
    ...sample, library, journal: new Journal(path.join(root, 'app-data')),
    look: async () => {
      b.library.forget();
      await b.library.scan();
      for (const project of b.library.projects) await b.library.files(project.id);
    },
    data: (folder) => path.join(library.at.projectsDir, folderName(folder)),
  };
  return b;
}

/** Every path below a folder with its content, so that two moments can be compared exactly. */
export function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  // Node's own way of reading everything below a folder follows links, also round in circles.
  const folders = [root];
  const entries = function* (): Generator<fs.Dirent> { for (let one; (one = folders.pop()) !== undefined; ) yield* fs.readdirSync(one, { withFileTypes: true }); };
  for (const entry of entries()) {
    const full = path.join(entry.parentPath, entry.name);
    const name = path.relative(root, full);
    if (entry.isDirectory()) folders.push(full);
    if (entry.isSymbolicLink()) result[name] = `link ${fs.readlinkSync(full)}`;
    else if (entry.isDirectory()) result[name] = 'folder';
    // Claude Code rewrites its settings file all the time: what it says matters, not its bytes.
    else if (entry.name === '.claude.json') result[name] = meaning(fs.readFileSync(full, 'utf8'));
    else result[name] = `${createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16)} ${Math.round(Math.round(fs.statSync(full).mtimeMs) / 1000)}`; // Node copies dates to the millisecond.
  }
  return result;
}

const sorted = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value;
const meaning = (text: string): string => {
  try {
    return JSON.stringify(sorted(JSON.parse(text)));
  } catch {
    return text;
  }
};

export const read = (file: string): Promise<string> => fsp.readFile(file, 'utf8');
export const there = (file: string): Promise<boolean> => fsp.lstat(file).then(() => true, () => false);
