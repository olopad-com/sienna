/**
 * A folder that is looked at again and again, as a scratchpad is while Claude
 * works in it. Asking the disk about every file takes seconds where there are
 * tens of thousands, on Windows most of all. After the first time, only folders
 * are asked, and those are read again whose own date has changed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sortOf, type FileSort } from '../shared/sorts.ts';
import { bundleOf, isDependencyFolder, lastUsed, lookOf, type Bundle } from './files.ts';

/** In a folder that was read so soon after it changed, more can have changed within the same tick of its clock. */
const YOUNG = 2000;
/** A file written a moment ago is likely to be written again, and no folder tells of that. */
const HOT = 600_000;
const MOST_HOT = 300;
/** In a folder with more files than this, one that changed, only the new ones are asked about at once. */
const MANY = 500;
/** Downloaded packages are gone through again after so many times as long as that takes. */
const REST = 50;
/** Looking at a file is a use of it, too. That only matters by the hour. */
const SAME_USE = 600_000;

export interface Kept {
  bytes: number;
  modified: number;
  used: number;
}
export interface Maker<T extends Kept> {
  file(file: string, at: string, stat: Kept): T;
  bundle(found: Bundle): T;
}
interface Read<T> {
  /** The folder's own date, and when it was read. */
  date: number;
  at: number;
  /** Not every disk dates its folders, so now and then the names in them are read again all the same. */
  due: boolean;
  files: Map<string, T>;
  bundles: Map<string, { date: number; at: number; took: number; one: T | null }>;
  folders: string[];
}

export class Tree<T extends Kept> {
  readonly #root: string;
  readonly #make: Maker<T>;
  /** By their names below the root, each with a slash at its end. */
  #folders = new Map<string, Read<T>>();
  /** What is still to be asked about in this round: files, and folders with a slash at their end. */
  #round: string[] = [];
  #last: Promise<unknown> = Promise.resolve();
  /** Another list only when something in it is another. */
  files: T[] = [];
  /** How long the last look took that did not ask about every file. */
  cost = 0;

  constructor(root: string, make: Maker<T>) {
    this.#root = root;
    this.#make = make;
  }

  /** What is in it now. `every`: asks about each file, also where the folders say nothing new. */
  look(every = false): Promise<T[]> {
    return this.#inTurn(() => this.#look(every));
  }

  /** Asks about these files, whatever their folders say. */
  again(paths: string[]): void {
    let changed = false;
    for (const at of paths) if (at.startsWith(this.#root + path.sep) && this.#askFor(path.relative(this.#root, at).split(path.sep).join('/'))) changed = true;
    if (changed) this.#list();
  }

  /**
   * Goes on asking about one after the other until then, as no folder tells of a
   * file that was written in its place. True at the end of a round.
   */
  goOn(until: number): Promise<boolean> {
    return this.#inTurn(async () => {
      if (!this.#round.length) for (const [prefix, { files }] of this.#folders) this.#round.push(prefix || '/', ...[...files.keys()].map((name) => prefix + name));
      let changed = false;
      const rest = resting();
      while (this.#round.length && Date.now() < until) {
        await rest();
        const next = this.#round.pop()!;
        const folder = next.endsWith('/') ? this.#folders.get(next === '/' ? '' : next) : null;
        if (folder) folder.due = true;
        else if (this.#askFor(next)) changed = true;
      }
      if (changed) this.#list();
      return !this.#round.length;
    });
  }

  #inTurn<R>(work: () => Promise<R>): Promise<R> {
    const mine = this.#last.then(work);
    this.#last = mine.catch(() => undefined);
    return mine;
  }

  async #look(every: boolean): Promise<T[]> {
    const began = Date.now();
    const before = this.#folders;
    const now = new Map<string, Read<T>>();
    const rest = resting();
    let hot = MOST_HOT;
    let packages = 0;
    const visit = async (at: string, prefix: string): Promise<void> => {
      await rest();
      const was = before.get(prefix);
      const date = dateOf(at);
      if (date === null) return; // Deleted while we were looking: Claude Code may be running.
      const same = was?.date === date && was.at - date > YOUNG;
      const found = same && !every && !was.due ? was : await this.#read(at, prefix, date, was, every ? Infinity : same ? 0 : MANY, rest);
      if (!found) return;
      now.set(prefix, found);
      if (was && !every) for (const [name, one] of found.files) if (one.modified > began - HOT && hot-- > 0) this.#ask(found, name, prefix + name, path.join(at, name));
      for (const [name, its] of found.bundles) {
        const inner = path.join(at, name);
        const date = dateOf(inner) ?? 0;
        const started = Date.now();
        if (!every && started < its.at + Math.max(date === its.date ? HOT : 0, its.took * REST)) continue;
        const one = await bundleOf(inner, prefix + name);
        const ended = Date.now();
        packages += ended - started;
        found.bundles.set(name, { date, at: ended, took: ended - started, one: one && orSame(its.one, this.#make.bundle(one)) });
      }
      for (const name of found.folders) await visit(path.join(at, name), `${prefix}${name}/`);
    };
    await visit(this.#root, '');
    this.#folders = now;
    if (every) this.#round = [];
    else if (before.size) this.cost = Date.now() - began - packages;
    return this.#list();
  }

  #list(): T[] {
    const files: T[] = [];
    for (const one of this.#folders.values()) {
      for (const file of one.files.values()) files.push(file);
      for (const { one: bundle } of one.bundles.values()) if (bundle) files.push(bundle);
    }
    if (files.length !== this.files.length || files.some((one, i) => one !== this.files[i])) this.files = files;
    return this.files;
  }

  /** `most`: in a folder with no more entries than this, files that were there before are asked about, too. */
  async #read(at: string, prefix: string, date: number, was: Read<T> | undefined, most: number, rest: () => Promise<void>): Promise<Read<T> | null> {
    const entries = entriesOf(at);
    if (!entries) return null;
    const read: Read<T> = { date, at: Date.now(), due: false, files: new Map(), bundles: new Map(), folders: [] };
    const names = new Set(entries.map((one) => one.name));
    for (const entry of entries) {
      const { name } = entry;
      if (entry.isDirectory()) {
        if (isDependencyFolder(name, names)) read.bundles.set(name, was?.bundles.get(name) ?? { date: -1, at: 0, took: 0, one: null });
        else read.folders.push(name);
      } else if (entry.isFile()) {
        const before = was?.files.get(name);
        if (before) read.files.set(name, before);
        if (before && entries.length > most) continue;
        await rest();
        this.#ask(read, name, prefix + name, path.join(at, name));
      }
    }
    return read;
  }

  #askFor(file: string): boolean {
    const cut = file.lastIndexOf('/') + 1;
    const [folder, name] = [this.#folders.get(file.slice(0, cut)), file.slice(cut)];
    return folder !== undefined && folder.files.has(name) && this.#ask(folder, name, file, path.join(this.#root, file));
  }
  /** True when it is another one than before, or gone. */
  #ask(folder: Read<T>, name: string, file: string, at: string): boolean {
    const before = folder.files.get(name);
    try {
      const stat = fs.lstatSync(at);
      const one = stat.isFile() ? orSame(before, this.#make.file(file, at, { bytes: stat.size, modified: stat.mtimeMs, used: lastUsed(stat) })) : null;
      if (one === before) return false;
      if (one) folder.files.set(name, one);
      else folder.files.delete(name);
      return true;
    } catch {
      return folder.files.delete(name);
    }
  }
}

/** The one from before when nothing about it is new, so that whoever compares sees it at once. */
const orSame = <T extends Kept>(before: T | null | undefined, now: T): T =>
  before && before.bytes === now.bytes && before.modified === now.modified && Math.abs(before.used - now.used) < SAME_USE ? before : now;

/** Asking the disk directly is ten times faster than a promise per file. This steps aside often enough for others to get an answer. */
function resting(): () => Promise<void> {
  let rested = Date.now();
  return async () => {
    if (Date.now() - rested <= 25) return;
    await new Promise((resolve) => setImmediate(resolve));
    rested = Date.now();
  };
}
function dateOf(folder: string): number | null {
  try {
    return fs.statSync(folder).mtimeMs;
  } catch {
    return null;
  }
}
function entriesOf(folder: string): fs.Dirent[] | null {
  try {
    return fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return null;
  }
}

export interface Tally {
  files: number;
  sorts: Record<FileSort, number>;
}

/** How many files a scratchpad has, and of which sort, from their names alone: a fraction of the work, and the same number as after it. */
export async function tally(root: string): Promise<Tally> {
  const found: Tally = { files: 0, sorts: { media: 0, code: 0, log: 0, data: 0, document: 0, other: 0 } };
  const rest = resting();
  const visit = async (folder: string, packed: boolean): Promise<void> => {
    await rest();
    const entries = entriesOf(folder) ?? [];
    const names = new Set(entries.map((one) => one.name));
    for (const entry of entries) {
      const { name } = entry;
      if (entry.isDirectory()) await visit(path.join(folder, name), packed || isDependencyFolder(name, names));
      else if (entry.isFile()) {
        found.files++;
        if (!packed) found.sorts[sortOf({ file: name, area: 'scratchpad', look: lookOf(name) })]++;
      }
    }
  };
  await visit(root, false);
  return found;
}
