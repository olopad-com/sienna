/**
 * Every change Sienna makes is a list of small reversible steps, each written
 * down before it happens. If a step fails, the earlier ones are undone at
 * once; if Sienna is stopped half-way, that happens at the next start; if the
 * person changes their mind next week, the same list is walked backwards.
 * Nothing is deleted: what has to go is moved into the activity's own folder.
 *
 * `journal.jsonl` is only ever added to: what it is, then a line for each
 * step, a line for each step taken back, and every time its state changes.
 */
import { createHash, randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { changeConfig, sameKey, withLock, type FolderSettings } from './config-file.ts';
import { copyTranscript } from './copy-transcript.ts';
import { copy, freeName, linkFolder, listFolder, move, orIfMissing, present, remove, removeEmptyFolders, removeIfEmpty, rename, replaceWith, sameContent, samePlace, settle, unfinished, walk, writeWhole } from './files.ts';
import { anyCase, SESSION_ID } from './paths.ts';
import type { Activity, Recovered } from './types.ts';

type Step =
  | { op: 'move'; from: string; to: string }
  /** `with` is the conversation it belongs to, if this change made that too. `json` is what a settings file said. */
  | { op: 'create'; path: string; with?: string; json?: unknown }
  | { op: 'folder'; path: string }
  /** `edits` is a file with the changed lines, so that lines written since can stay. The hashes are those of the file before and after. */
  | { op: 'write'; path: string; saved: string | null; before: string; hash: string; edits: string; lock: boolean }
  | { op: 'link'; path: string; target: string; previous: string | null }
  /** One value in `~/.claude.json`, and the way to it. */
  | { op: 'config'; file: string; at: string[]; previous: unknown; next: unknown };

interface Edit {
  at: number;
  was: string | null;
  now: string | null;
  /** This is the `nth` of `of` lines that read the same afterwards. The others may have read so all along. */
  nth?: number;
  of?: number;
}

interface Header {
  id: string;
  time: number;
  title: string;
  detail: string;
}

/** `running` long after the fact means that making it or undoing it was cut off, or that putting it back failed. */
type State = 'running' | 'done' | 'undone' | 'failed';
type Line = Header | { step: Step; time: number } | { reversed: number } | { state: State; time: number; title?: string; interrupted?: boolean };

/** Refuses, by throwing, when a change can't be undone now. */
type Guard = (change: Change) => Promise<void>;

const FILE = 'journal.jsonl';
/** Claude Code's list of notes. */
const INDEX = 'MEMORY.md';
/** Folders in `saved` that hold what was written after a change begin like this. */
export const SINCE = 'since-';
const hashOf = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const message = (error: unknown): string => (error as Error).message;

export class Journal {
  readonly folder: string;
  /** Changes this process is making right now, which are not unfinished ones. */
  readonly #active = new Set<string>();
  /** Why putting something back went wrong. */
  readonly #failed = new Map<string, string>();

  constructor(dataDir: string) {
    this.folder = path.join(dataDir, 'activity');
  }

  /** Runs a change. Everything `work` does through the `Change` can be undone. */
  async run<T>(title: string, detail: string, work: (change: Change) => Promise<T>): Promise<{ id: string | null; result: T }> {
    const id = `${await this.#next()}-${randomUUID().slice(0, 4)}`;
    const change = new Change(path.join(this.folder, id), { id, time: Date.now(), title, detail });
    this.#active.add(id);
    try {
      await change.begin();
      try {
        const result = await work(change);
        if (!change.steps.length) {
          await remove(change.folder); // Nothing was changed, so there is nothing to undo.
          return { id: null, result };
        }
        await change.finish('done');
        return { id, result };
      } catch (error) {
        await change.undo().catch((again: unknown) => {
          throw new Error(`${message(error)} Putting everything back did not work either: ${message(again)} Nothing is lost. Open Changes to try again.`);
        });
        await change.finish('failed');
        throw error;
      }
    } finally {
      this.#active.delete(id);
    }
  }

  /** The time, for people and for sorting. Always later than the last one, also when the clock was set back in between. */
  async #next(): Promise<string> {
    const stamp = (time: number): string => new Date(time).toISOString().replace(/[:.]/g, '-');
    const now = stamp(Date.now());
    const last = (await listFolder(this.folder)).map((entry) => entry.name.slice(0, now.length)).filter((name) => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(name)).sort().at(-1);
    return !last || last < now ? now : stamp(Date.parse(last.replace(/T(\d\d)-(\d\d)-(\d\d)-/, 'T$1:$2:$3.')) + 1);
  }

  /** Returns what was left in place because it changed since. */
  async undo(id: string, guard?: Guard): Promise<string[]> {
    const change = await this.#open(id);
    if (this.#active.has(id)) throw new Error('This is still being done.');
    if (change.state === 'undone' || change.state === 'failed') throw new Error('This was already undone.');
    await this.#check(change, guard);
    const interrupted = change.state === 'running' && change.ended === null;
    // From here on it is unfinished, until everything is back.
    if (change.state === 'done') await change.finish('running');
    await change.undo().catch((error: unknown) => {
      this.#failed.set(id, message(error));
      throw error;
    });
    await change.finish('undone', interrupted);
    return change.stayed;
  }

  /** Whether something was cut off half-way. */
  async unfinished(): Promise<boolean> {
    return (await this.#all()).some((one) => one.state === 'running' && !this.#active.has(one.header.id));
  }

  /** Puts back what was cut off half-way: Sienna was stopped, or the computer was. */
  async recover(guard?: Guard): Promise<Recovered[]> {
    const found: Recovered[] = [];
    for (const change of (await this.#all()).reverse()) {
      if (change.state !== 'running' || this.#active.has(change.header.id)) continue;
      const { id, title } = change.header;
      found.push({ title, error: await this.undo(id, guard).then(() => null, message) });
    }
    return found;
  }

  /** Newest first. For unfinished ones, `why` says what stands in the way now. */
  async list(guard?: Guard): Promise<Activity[]> {
    const shown = (await this.#all()).filter((one) => one.state !== 'failed' && !this.#active.has(one.header.id)).reverse();
    return Promise.all(shown.map(async (change) => {
      const { header, state, interrupted } = change;
      const unfinished = state === 'running';
      const why = unfinished ? await this.#check(change, guard).then(() => this.#failed.get(header.id) ?? null, message) : null;
      return { ...header, undoable: state === 'done', undone: state === 'undone', unfinished, interrupted, why };
    }));
  }

  /** Throws the reason when this can't be undone now. */
  async #check(change: Change, guard?: Guard): Promise<void> {
    const later = (await this.#overlapping(change, 'after')).at(-1);
    if (later) throw new Error(`Undo “${later.header.title}” first: it changed the same files afterwards.`);
    if (change.state === 'done' && !(await change.isThere())) throw new Error('What this moved is no longer where it was put, so it can’t be undone.');
    await guard?.(change);
  }

  /** Forgets an activity and the files it set aside. Those are then gone for good. */
  async forget(id: string): Promise<void> {
    const change = await this.#open(id);
    if (change.state === 'running') throw new Error('This was cut off half-way, and the files it set aside may be the only ones. Put everything back first.');
    const [earlier] = change.state === 'done' ? await this.#overlapping(change, 'before') : [];
    if (earlier) throw new Error(`Forget “${earlier.header.title}” first: without this one it could no longer be undone.`);
    await remove(change.folder);
  }

  /** Oldest first. */
  async #all(): Promise<Change[]> {
    const all = await Promise.all((await listFolder(this.folder)).map((entry) => this.#open(entry.name).catch(() => null)));
    return all.filter((one) => one !== null).sort((a, b) => (a.header.id < b.header.id ? -1 : 1));
  }

  /** Changes made before or after this one, and not undone, that build on the same files. Oldest first. */
  async #overlapping(change: Change, when: 'before' | 'after'): Promise<Change[]> {
    const others = (await this.#all()).filter((one) => (one.state === 'done' || one.state === 'running') && (when === 'after' ? one.header.id > change.header.id : one.header.id < change.header.id));
    // A link made later needs what it leads to. One made earlier can go whatever happened to that.
    return others.filter((one) => (when === 'after' ? overlap(one.paths(true), change.paths()) : overlap(one.paths(), change.paths(true))));
  }

  async #open(id: string): Promise<Change> {
    if (id !== path.basename(id) || id.startsWith('.')) throw new Error('Unknown activity.');
    const folder = path.join(this.folder, id);
    const lines: Line[] = [];
    for (const line of (await fsp.readFile(path.join(folder, FILE), 'utf8')).split('\n')) {
      try {
        if (line) lines.push(JSON.parse(line) as Line);
      } catch {
        // Cut off while it was written, which means that the step never began.
      }
    }
    const [header, ...rest] = lines;
    if (!header || !('id' in header)) throw new Error('Unknown activity.');
    const change = new Change(folder, header);
    for (const line of rest) {
      if ('step' in line) [change.last] = [line.time ?? header.time, change.steps.push(line.step)];
      else if ('reversed' in line) change.reversed.add(line.reversed);
      else if ('state' in line) {
        [change.state, change.interrupted] = [line.state, line.interrupted === true];
        if (line.state === 'done') change.ended = line.time;
        change.header.title = line.title ?? change.header.title;
      }
    }
    return change;
  }
}

/** A path and every folder above it. */
export function ancestors(file: string): string[] {
  const list = [file];
  for (let at = file; path.dirname(at) !== at; ) list.push((at = path.dirname(at)));
  return list;
}

/** Whether something in one list is, holds or lies in something in the other. */
function overlap(some: string[], others: string[]): boolean {
  const places = new Set(others.map(anyCase));
  const above = new Set([...places].flatMap(ancestors));
  return some.map(anyCase).some((file) => above.has(file) || ancestors(file).some((folder) => places.has(folder)));
}

export class Change {
  readonly folder: string;
  readonly header: Header;
  readonly steps: Step[] = [];
  /** Which steps were taken back already. */
  readonly reversed = new Set<number>();
  state: State = 'running';
  /** When it was complete, or null if it never was. */
  ended: number | null = null;
  /** When its last step began. */
  last = 0;
  /** What undoing left in place, because it changed since. */
  readonly stayed: string[] = [];
  interrupted = false;
  #saved = 0;

  constructor(folder: string, header: Header) {
    this.folder = folder;
    this.header = header;
  }

  async begin(): Promise<void> {
    await fsp.mkdir(this.folder, { recursive: true, mode: 0o700 });
    await this.#add(this.header, true);
  }

  async finish(state: State, interrupted = false): Promise<void> {
    const time = Date.now();
    await this.#add({ state, time, title: this.header.title, ...(interrupted ? { interrupted } : {}) }, true);
    [this.state, this.interrupted] = [state, interrupted];
    if (state === 'done') this.ended = time;
  }

  /** `sure` waits until it is really on the disk: worth it for steps that take something away. */
  async #add(line: Line, sure = false): Promise<void> {
    await fsp.appendFile(path.join(this.folder, FILE), `${JSON.stringify(line)}\n`, { flush: sure });
  }

  async #note(step: Step): Promise<void> {
    this.last = Date.now();
    await this.#add({ step, time: this.last }, step.op !== 'create' && step.op !== 'folder');
    this.steps.push(step);
  }

  /** The steps that were not taken back yet. */
  #standing(): Step[] {
    return this.steps.filter((_, i) => !this.reversed.has(i));
  }

  /** The files and folders this change moved, made or linked, and on request what the links lead to. Edited lines don't count: they can be undone in any order. */
  paths(targets = false): string[] {
    return [...this.brought(), ...this.#standing().flatMap((step) => {
      if (step.op === 'move') return [step.from];
      return step.op === 'link' ? [step.path, ...(targets ? [step.target] : [])] : [];
    })];
  }

  /** What stands in a new place because of this change, and would leave it when it is undone. */
  brought(): string[] {
    return this.#standing().flatMap((step) => (step.op === 'create' ? [step.path] : step.op === 'move' && step.to && !step.to.startsWith(this.folder) ? [step.to] : []));
  }

  /** Links this change made or turned, which undoing it puts right. */
  links(): string[] {
    return this.#standing().flatMap((step) => (step.op === 'link' ? [step.path] : []));
  }

  /** Claude Code clears away old conversations by itself, so some may be missing, but not everything. */
  async isThere(): Promise<boolean> {
    const moved = this.steps.flatMap((step) => (step.op === 'move' && step.to && !step.to.startsWith(this.folder) ? [step.to] : []));
    for (const one of moved) if (await present(one)) return true;
    return !moved.length;
  }

  /** A fresh place inside this activity's folder. */
  #place(name: string): string {
    return path.join(this.folder, 'saved', `${++this.#saved}-${Date.now().toString(36)}`, path.basename(name));
  }

  async ensureFolder(folder: string): Promise<void> {
    if (await present(folder)) return;
    await this.ensureFolder(path.dirname(folder));
    await this.#note({ op: 'folder', path: folder });
    await fsp.mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  }

  async move(from: string, to: string): Promise<void> {
    await this.ensureFolder(path.dirname(to));
    await this.#note({ op: 'move', from, to });
    await move(from, to);
  }

  /** Moves something out of the way, into this activity's folder. */
  async setAside(from: string): Promise<void> {
    const to = this.#place(from);
    await this.#note({ op: 'move', from, to });
    await move(from, to);
  }

  async copy(from: string, to: string, about: { with?: string } = {}): Promise<void> {
    await this.create(to, (at) => copy(from, at), about);
  }

  /** Announces a file or folder, has `make` build it beside its place, and puts it there when it is complete. */
  async create(target: string, make: (at: string) => Promise<void>, about: { with?: string; json?: unknown } = {}): Promise<void> {
    await this.ensureFolder(path.dirname(target));
    if (await present(target)) throw new Error(`${target} already exists`);
    await this.#note({ op: 'create', path: target, ...about });
    const part = unfinished(target);
    await remove(part);
    await make(part);
    if (await present(target)) throw new Error(`${target} was just made by another program.`);
    await rename(part, target);
  }

  /**
   * Changes lines of a text file, and can add some at the end. `edit` returns
   * the new line, or null to take it out. With `lock`, Claude Code's own lock
   * for that file is held meanwhile.
   */
  async lines(file: string, edit: (line: string) => string | null, options: { added?: string[]; lock?: boolean } = {}): Promise<boolean> {
    const { added = [], lock = false } = options;
    const work = async (): Promise<boolean> => {
      const text = await fsp.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      const edits: Edit[] = [];
      const result: string[] = [];
      const places = new Map<number, Edit>();
      for (const [at, was] of (text === null ? [] : text.split('\n')).entries()) {
        const now = edit(was);
        if (now !== was) edits.push({ at, was, now });
        if (now !== null && now !== was) places.set(result.length, edits.at(-1) as Edit);
        if (now !== null) result.push(now);
      }
      if (added.length) {
        while (result.length && !result.at(-1)?.trim()) result.pop();
        for (const now of added) {
          edits.push({ at: result.length, was: null, now });
          places.set(result.length, edits.at(-1) as Edit);
          result.push(now);
        }
        result.push('');
      }
      if (!edits.length) return false;
      const seen = new Map<string, number>();
      for (const [i, line] of result.entries()) {
        const nth = seen.get(line) ?? 0;
        seen.set(line, nth + 1);
        const one = places.get(i);
        if (one) one.nth = nth;
      }
      for (const one of places.values()) one.of = seen.get(one.now ?? '');

      await this.ensureFolder(path.dirname(file));
      let saved: string | null = null;
      let mode: number | undefined;
      if (text !== null) {
        saved = this.#place(file);
        mode = (await fsp.stat(file)).mode;
        await copy(await fsp.realpath(file), saved);
        await settle(path.dirname(saved));
        if ((await fsp.readFile(saved, 'utf8')) !== text) throw new Error(`${file} was changed by another program at the same moment.`);
      }
      const content = result.join('\n');
      const list = this.#place('edits.json');
      await fsp.mkdir(path.dirname(list), { recursive: true });
      await fsp.writeFile(list, JSON.stringify(edits), { flush: true });
      await this.#note({ op: 'write', path: file, saved, before: hashOf(text ?? ''), hash: hashOf(content), edits: list, lock });
      await writeWhole(file, content, mode);
      return true;
    };
    return lock ? withLock(file, work) : work();
  }

  /** Makes a link to a folder, or points an existing link somewhere else. */
  async link(target: string, at: string): Promise<void> {
    if (path.resolve(target) === path.resolve(at)) throw new Error(`${at} can’t be a link to itself.`);
    await this.ensureFolder(path.dirname(at));
    const previous = await fsp.readlink(at).catch(() => null);
    if (previous === null && (await present(at))) throw new Error(`${at} already exists`);
    await this.#note({ op: 'link', path: at, target, previous });
    if (previous !== null) await fsp.unlink(at);
    await linkFolder(target, at);
  }

  /** Sets or removes one folder's entry in `~/.claude.json`. */
  async settings(file: string, folder: string, next: (current: FolderSettings | undefined) => FolderSettings | null): Promise<boolean> {
    let changed = false;
    await changeConfig(file, async (config) => {
      const projects = (config.projects ??= {});
      const key = Object.keys(projects).find((candidate) => sameKey(candidate, folder)) ?? folder;
      const previous = projects[key];
      const wanted = next(previous);
      if (same(previous, wanted ?? undefined)) return;
      await this.#note({ op: 'config', file, at: ['projects', key], previous: previous ?? null, next: wanted });
      if (wanted === null) delete projects[key];
      else projects[key] = wanted;
      changed = true;
    });
    return changed;
  }

  async repositories(file: string, change: (folder: string) => string): Promise<void> {
    await changeConfig(file, async (config) => {
      const previous = config.githubRepoPaths;
      if (!previous) return;
      const next = Object.fromEntries(Object.entries(previous).map(([name, folders]) => [name, Array.isArray(folders) ? [...new Set(folders.map(change))] : folders]));
      if (JSON.stringify(previous) === JSON.stringify(next)) return;
      await this.#note({ op: 'config', file, at: ['githubRepoPaths'], previous, next });
      config.githubRepoPaths = next;
    });
  }

  /** Removes a folder that this change has emptied. */
  async dropEmpty(folder: string): Promise<void> {
    if ((await listFolder(folder)).length || !(await present(folder))) return;
    await this.#note({ op: 'move', from: folder, to: '' });
    await removeIfEmpty(folder);
  }

  /**
   * Walks the steps backwards. Anything changed since then is kept, never
   * overwritten. It can be stopped and started again: what a step puts back is
   * noted on the disk before the next one begins. If one can't be taken back,
   * those that have nothing to do with it still are.
   */
  async undo(): Promise<void> {
    let failed: unknown = null;
    const stuck = new Set<string>();
    const above = new Set<string>();
    let unsure = false;
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const step = this.steps[i];
      if (!step || this.reversed.has(i)) continue;
      const places = placesOf(step);
      try {
        if (failed !== null && places.some((one) => above.has(one) || ancestors(one).some((folder) => stuck.has(folder)))) throw failed;
        // Taking away twice does no harm, so only putting back has to wait for the disk.
        const takesAway = step.op === 'create' || step.op === 'folder';
        if (unsure && !takesAway) await settle(path.join(this.folder, FILE));
        await this.#reverse(step, i);
        await this.#add({ reversed: i }, !takesAway);
        this.reversed.add(i);
        unsure = takesAway;
      } catch (error) {
        failed ??= error;
        for (const one of places) {
          stuck.add(one);
          for (const folder of ancestors(one)) above.add(folder);
        }
      }
    }
    if (failed !== null) throw failed;
  }

  async #keepCurrent(file: string): Promise<void> {
    await move(file, this.#place(file));
  }

  /** Whether something was written after this change, or after it was cut off. */
  #isNewer(modified: number): boolean {
    return modified > (this.ended ?? this.last) + 1;
  }

  /** Takes something this change made out again. What was added or changed in it since then stays where it is. */
  async #takeAway(step: Extract<Step, { op: 'create' }>): Promise<void> {
    const target = step.path;
    const stat = await fsp.lstat(target);
    // A link's date says when it was copied, not when someone changed it.
    if (stat.isSymbolicLink()) return this.#keepCurrent(target);
    if (step.with && this.steps.some((one) => one.op === 'create' && one.path === step.with)) {
      // A conversation that went on keeps all that belongs to it.
      if (this.#isNewer(await fsp.stat(step.with).then((one) => one.mtimeMs, orIfMissing(0)))) return;
    }
    if (!stat.isDirectory()) {
      if (!this.#isNewer(stat.mtimeMs)) return this.#keepCurrent(target);
      if (step.json !== undefined) return this.#takeBackSettings(target, step.json);
      return void this.stayed.push(target);
    }
    const index = path.join(target, INDEX);
    await remove(unfinished(index));
    const { files } = await walk(target);
    const newer = files.filter((one) => one.link === null && this.#isNewer(one.modified));
    if (!newer.length) return this.#keepCurrent(target);
    this.stayed.push(...newer.map((one) => one.path));
    const place = this.#place(target);
    const gone = new Set<string>();
    for (const one of files) {
      if (newer.includes(one)) continue;
      await move(one.path, path.join(place, one.file));
      gone.add(one.file);
    }
    await removeEmptyFolders(target);
    // A list of notes that Claude added to: it should not name notes that are gone.
    const text = gone.has(INDEX) ? '' : await fsp.readFile(index, 'utf8').catch(orIfMissing(''));
    const left = text.split('\n').filter((line) => !gone.has(linkIn(line) ?? '')).join('\n');
    if (left !== text) await writeWhole(index, left);
  }

  /** Settings that were changed since keep those changes, and lose everything this change brought: it may start programs. */
  async #takeBackSettings(file: string, brought: unknown): Promise<void> {
    const text = await fsp.readFile(file, 'utf8');
    let left: unknown;
    try {
      left = takeBack(undefined, brought, JSON.parse(text));
    } catch {
      return move(file, path.join(this.folder, 'saved', `${SINCE}settings-${Date.now().toString(36)}`, path.basename(file)));
    }
    if (left === undefined) return this.#keepCurrent(file);
    await writeWhole(file, `${JSON.stringify(left, null, 2)}\n`, (await fsp.stat(file)).mode);
    this.stayed.push(file);
  }

  /**
   * Undoes a move. What was written in the old place meanwhile waits in a
   * folder with the step's number, so that a second attempt finds it again.
   */
  async #moveBack({ from, to }: Extract<Step, { op: 'move' }>, i: number): Promise<void> {
    if (to === '') return void (await fsp.mkdir(from, { recursive: true, mode: 0o700 }));
    const [saved, prefix] = [path.join(this.folder, 'saved'), `${SINCE}${i}-`];
    const numbers = (await fsp.readdir(saved).catch(orIfMissing([]))).filter((name) => name.startsWith(prefix)).map((name) => Number(name.slice(prefix.length))).sort((a, b) => a - b);
    const next = (numbers.at(-1) ?? -1) + 1;
    await remove(unfinished(to));
    if (await present(to)) {
      if ((await present(from)) && !(await samePlace(from, to))) {
        numbers.push(next);
        await move(from, path.join(saved, `${prefix}${next}`, path.basename(from)));
      }
      await move(to, from);
    }
    for (const n of numbers) {
      const waiting = path.join(saved, `${prefix}${n}`, path.basename(from));
      await remove(unfinished(waiting));
      if (await present(waiting)) await this.#giveBack(waiting, from);
      await removeIfEmpty(path.dirname(waiting));
    }
  }

  /** Puts what was written in the meantime beside what came back. Only what has no place there stays in this activity's folder. */
  async #giveBack(from: string, to: string): Promise<void> {
    if (!(await present(to))) return move(from, to);
    const [newer, older] = [await fsp.lstat(from), await fsp.lstat(to)];
    if (newer.isDirectory() && older.isDirectory()) {
      // The list of notes comes last, when the notes it names are there.
      for (const name of (await fsp.readdir(from)).sort((a, b) => Number(a === INDEX) - Number(b === INDEX))) await this.#giveBack(path.join(from, name), path.join(to, name));
      return void (await removeIfEmpty(from));
    }
    if (newer.isSymbolicLink() && older.isSymbolicLink() && (await fsp.readlink(from)) === (await fsp.readlink(to))) return fsp.unlink(from);
    if (!newer.isFile() || !older.isFile()) return;
    if (await sameContent(from, to)) return remove(from);
    const { name, ext, dir } = path.parse(to);
    if (ext === '.jsonl' && SESSION_ID.test(name)) return this.#keepBoth(from, to);
    if (path.basename(to) === INDEX) return joinLists(from, to);
    if (ext === '.md' && dir.split(path.sep).includes('memory')) await move(from, await freeName(to));
  }

  /** A conversation that went on in two ways stays as two. If one is only the beginning of the other, the longer one stays. */
  async #keepBoth(from: string, to: string): Promise<void> {
    const [newer, older] = [(await fsp.stat(from)).size, (await fsp.stat(to)).size];
    if (await sameContent(from, to, Math.min(newer, older))) {
      if (newer > older) await replaceWith(from, to);
    } else {
      const old = path.basename(to, '.jsonl');
      // Always the same id, so that a second attempt does not make a third conversation.
      const id = hashOf(`${this.header.id} ${old}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
      const copy = path.join(path.dirname(to), `${id}.jsonl`);
      await copyTranscript(from, unfinished(copy), old, id);
      await settle(unfinished(copy));
      await rename(unfinished(copy), copy);
    }
    await remove(from);
  }

  /** Every branch also holds when the step was cut off, or already reversed. */
  async #reverse(step: Step, i: number): Promise<void> {
    switch (step.op) {
      case 'move':
        return this.#moveBack(step, i);
      case 'create':
        await remove(unfinished(step.path));
        if (await present(step.path)) await this.#takeAway(step);
        return;
      case 'folder':
        await removeIfEmpty(step.path);
        return;
      case 'write':
        return step.lock ? withLock(step.path, () => this.#restoreLines(step)) : this.#restoreLines(step);
      case 'link':
        if (await fsp.lstat(step.path).then((stat) => stat.isSymbolicLink(), orIfMissing(false))) await fsp.unlink(step.path);
        if (step.previous !== null && !(await present(step.path))) await linkFolder(step.previous, step.path);
        return;
      case 'config':
        await changeConfig(step.file, async (config) => {
          await remove(unfinished(await fsp.realpath(step.file).catch(orIfMissing(step.file))));
          let parent = config as Record<string, unknown>;
          for (const key of step.at.slice(0, -1)) parent = (parent[key] ??= {}) as Record<string, unknown>;
          const key = step.at.at(-1) as string;
          const value = takeBack(step.previous ?? undefined, step.next ?? undefined, parent[key]);
          if (value === undefined) delete parent[key];
          else parent[key] = value;
        });
    }
  }

  async #restoreLines(step: Extract<Step, { op: 'write' }>): Promise<void> {
    const real = await fsp.realpath(step.path).catch(orIfMissing(step.path));
    await remove(unfinished(real));
    // A file that can't be read right now is not gone, and must not be written over.
    const current = await fsp.readFile(real, 'utf8').catch(orIfMissing(null));
    if (current !== null && step.saved !== null && hashOf(current) === step.before) return;
    if (current === null || hashOf(current) === step.hash) {
      if (step.saved === null) return void (current !== null && (await this.#keepCurrent(step.path)));
      const saved = await fsp.readFile(step.saved, 'utf8').catch(orIfMissing(''));
      if (hashOf(saved) === step.before) return replaceWith(step.saved, real);
      // The copy did not survive. The changed lines can still be turned back.
    }
    if (current === null) return;
    const edits = JSON.parse(await fsp.readFile(step.edits, 'utf8')) as Edit[];
    const back = new Map<string, Edit[]>();
    for (const one of edits) if (one.now !== null) back.set(one.now, [...(back.get(one.now) ?? []), one]);
    const count = new Map<string, number>();
    const now = current.split('\n');
    for (const line of now) if (back.has(line)) count.set(line, (count.get(line) ?? 0) + 1);
    const seen = new Map<string, number>();
    const lines = now.flatMap((line) => {
      const ours = back.get(line);
      if (!ours) return [line];
      const nth = seen.get(line) ?? 0;
      seen.set(line, nth + 1);
      // Some of these lines read like this before the change. Once one came or went, there is no telling which.
      const one = count.get(line) === ours[0]?.of ? ours.find((edit) => edit.nth === nth) : ours.length === ours[0]?.of ? ours[0] : undefined;
      return one === undefined ? [line] : one.was === null ? [] : [one.was];
    });
    const have = new Set(lines);
    for (const { at, was, now: next } of edits) if (next === null && was !== null && !have.has(was)) lines.splice(Math.min(at, lines.length), 0, was);
    if (step.saved === null && !lines.some((line) => line.trim())) return this.#keepCurrent(step.path);
    await writeWhole(real, lines.join('\n'), (await fsp.stat(real)).mode);
  }
}

/** The file a line in a list of notes leads to. */
const linkIn = (line: string): string | undefined => /\]\(([^)]+)\)/.exec(line)?.[1];

/** Adds lines for notes that the other list doesn't name yet. A list with more in it than that is kept. */
async function joinLists(from: string, to: string): Promise<void> {
  const [newer, older] = [await fsp.readFile(from, 'utf8'), await fsp.readFile(to, 'utf8')].map((text) => text.split('\n')) as [string[], string[]];
  const named = new Set(older.map(linkIn));
  const added: string[] = [];
  for (const line of newer) {
    const note = linkIn(line);
    if (note && !named.has(note) && (await present(path.join(path.dirname(to), note)))) added.push(line);
  }
  if (added.length) await writeWhole(to, `${older.join('\n').trimEnd()}\n${added.join('\n')}\n`, (await fsp.stat(to)).mode);
  const have = new Set([...older, ...added]);
  if (newer.every((line) => !line.trim() || have.has(line))) await remove(from);
}

/** Where a step does its work, to tell whether two have to do with each other. */
const placesOf = (step: Step): string[] => (step.op === 'move' ? [step.from, step.to].filter(Boolean) : [step.op === 'config' ? step.file : step.path]);

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown): boolean => {
  if (isFields(a) && isFields(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, i) => same(one, b[i])));
};

/** Undoes `previous → next` in a value that may have changed again since. What is new stays. */
export function takeBack(previous: unknown, next: unknown, current: unknown): unknown {
  if (same(previous, next)) return current;
  if (same(current, next)) return previous;
  if (Array.isArray(current) && [previous, next].every((one) => one === undefined || Array.isArray(one))) {
    const [before, after] = [(previous ?? []) as unknown[], (next ?? []) as unknown[]];
    const has = (list: unknown[], one: unknown): boolean => list.some((other) => same(other, one));
    const list = (current as unknown[]).filter((one) => has(before, one) || !has(after, one));
    return [...list, ...before.filter((one) => !has(after, one) && !has(list, one))];
  }
  if (!isFields(current) || ![previous, next].every((one) => one === undefined || isFields(one))) return current;
  const [before, after, now] = [(previous ?? {}) as Fields, (next ?? {}) as Fields, current];
  const result: Fields = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(now), ...Object.keys(after)])) {
    const value = takeBack(before[key], after[key], now[key]);
    if (value !== undefined) result[key] = value;
  }
  return Object.keys(result).length || previous !== undefined ? result : undefined;
}
