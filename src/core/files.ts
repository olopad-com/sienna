/** Small file-system helpers. Nothing here follows a link it was not told to follow. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { oneDrive } from './paths.ts';
import type { FileLook } from './types.ts';

export interface Entry {
  /** Relative to the walked root, with forward slashes. */
  file: string;
  path: string;
  bytes: number;
  modified: number;
  /** Last read or changed in any way, which is what a system goes by that clears its temp folder. */
  used: number;
  mode: number;
  link: string | null;
}

export interface Bundle {
  file: string;
  path: string;
  files: number;
  bytes: number;
  modified: number;
  /** Of the file that was left alone for longest. */
  used: number;
}

/** Folders of downloaded or generated files, which can be fetched again. */
const DEPENDENCY_FOLDERS = new Set([
  'node_modules', '.venv', 'venv', '__pycache__', '.pnpm-store', '.gradle', '.m2', '.next', '.nuxt', '.angular', '.turbo', '.terraform',
]);

/** Names that only mean "downloaded" when the matching package file sits beside them. */
const DEPENDENCY_FOLDERS_BESIDE = new Map([
  ['vendor', ['composer.json', 'go.mod', 'Gemfile']],
  ['target', ['Cargo.toml', 'pom.xml']],
]);

export const isDependencyFolder = (name: string, siblings: Set<string>): boolean =>
  DEPENDENCY_FOLDERS.has(name) || (DEPENDENCY_FOLDERS_BESIDE.get(name)?.some((file) => siblings.has(file)) ?? false);

export async function exists(file: string): Promise<boolean> {
  return fsp.lstat(file).then(() => true, () => false);
}

/** The same, but sure: only "there is no such file" counts as no. A file that can't be looked at right now is not gone. */
export async function present(file: string): Promise<boolean> {
  return fsp.lstat(file).then(() => true, orIfMissing(false));
}

/** For `.catch`: a value for what isn't there, while every other error goes on. */
export const orIfMissing = <T>(value: T) => (error: unknown): T => {
  if (isGone(error)) return value;
  throw error;
};

/** Not there, or no longer. Nothing can be there under a name that is too long. */
export const isGone = (error: unknown): boolean => ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(codeOf(error));

/** Whether something can be put into a folder, or taken out of it. */
export async function isOpen(folder: string): Promise<boolean> {
  return fsp.access(folder, fsp.constants.W_OK | fsp.constants.X_OK).then(() => true, () => false);
}

/** A file, or a link that leads to one. */
export async function isFile(file: string): Promise<boolean> {
  return fsp.stat(file).then((stat) => stat.isFile(), () => false);
}

export async function isFolder(file: string): Promise<boolean> {
  return fsp.stat(file).then((stat) => stat.isDirectory(), () => false);
}

export async function listFolder(folder: string): Promise<fs.Dirent[]> {
  return fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
}

/** On Linux a name can be any bytes. One that is no text comes with this sign in it, and nothing is found under that. */
const garbled = (name: string): boolean => name.includes('\ufffd');

export const lastUsed = (stat: fs.Stats): number => Math.max(stat.atimeMs, stat.mtimeMs, stat.ctimeMs, stat.birthtimeMs);

/** Every file below a folder, the folders with nothing in them, and what can't be read. With `bundle`, dependency folders come back as one entry each. */
export async function walk(root: string, options: { bundle?: boolean } = {}): Promise<{ files: Entry[]; bundles: Bundle[]; empty: string[]; closed: string[] }> {
  const files: Entry[] = [];
  const [empty, closed]: [string[], string[]] = [[], []];
  const bundles: Bundle[] = [];

  // This runs in a process of its own, where asking the disk directly is ten times
  // faster than a promise per file. It steps aside often enough to answer other requests.
  let rested = Date.now();
  async function visit(folder: string, prefix: string): Promise<void> {
    if (Date.now() - rested > 25) {
      await new Promise((resolve) => setImmediate(resolve));
      rested = Date.now();
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      if (!isGone(error) || garbled(folder)) closed.push(folder);
      return;
    }
    if (!entries.length && prefix) empty.push(prefix.slice(0, -1));
    const names = new Set(entries.map((entry) => entry.name));
    const folders: (() => Promise<void>)[] = [];
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      const file = prefix + entry.name;
      if (entry.isDirectory()) {
        folders.push(async () => {
          if (!options.bundle || !isDependencyFolder(entry.name, names)) return visit(full, `${file}/`);
          const bundle = await bundleOf(full, file);
          if (bundle) bundles.push(bundle);
          else empty.push(file);
        });
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue; // sockets, pipes, devices
      try {
        const stat = fs.lstatSync(full);
        const link = entry.isSymbolicLink() ? fs.readlinkSync(full) : null;
        files.push({ file, path: full, bytes: link === null ? stat.size : 0, modified: stat.mtimeMs, used: lastUsed(stat), mode: stat.mode, link });
      } catch (error) {
        // Most often it was deleted while we were looking: Claude Code may be running.
        if (!isGone(error) || garbled(entry.name)) closed.push(full);
      }
    }
    for (const next of folders) await next();
  }

  await visit(root, '');
  return { files, bundles, empty, closed };
}

/** A folder of packages as one entry, or null when there is nothing in it. */
export async function bundleOf(folder: string, file: string): Promise<Bundle | null> {
  const inside = await walk(folder);
  if (![inside.files, inside.empty, inside.closed].some((one) => one.length)) return null;
  let modified = 0;
  let bytes = 0;
  let used = Date.now();
  for (const entry of inside.files) {
    bytes += entry.bytes;
    if (entry.modified > modified) modified = entry.modified;
    if (entry.used < used) used = entry.used;
  }
  // Links are not counted anywhere: npm makes one for every command.
  return { file, path: folder, files: inside.files.filter((one) => one.link === null).length, bytes, modified, used };
}

const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico', '.svg']);
const VIDEO = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.avi', '.mkv', '.wmv']);
const AUDIO = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.flac', '.aac', '.opus']);
const MARKDOWN = new Set(['.md', '.markdown', '.mdx']);
const BINARY = new Set([
  '.zip', '.gz', '.tgz', '.xz', '.bz2', '.7z', '.rar', '.tar', '.exe', '.dll', '.so', '.dylib', '.wasm', '.node', '.class', '.jar',
  '.db', '.sqlite', '.sqlite3', '.db-wal', '.db-shm', '.db-journal', '.ldb', '.bin', '.dat', '.pyc', '.o', '.a',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.wma',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.psd', '.heic', '.tif', '.tiff', '.raw',
]);

export function lookOf(file: string): FileLook {
  const extension = path.extname(file).toLowerCase();
  if (IMAGES.has(extension)) return 'image';
  if (VIDEO.has(extension)) return 'video';
  if (AUDIO.has(extension)) return 'audio';
  if (MARKDOWN.has(extension)) return 'markdown';
  if (extension === '.pdf') return 'pdf';
  return BINARY.has(extension) ? 'binary' : 'text';
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** On Windows a virus scanner can hold a file for a moment, which is no reason to give up. */
export async function rename(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fsp.rename(from, to);
    } catch (error) {
      if (process.platform !== 'win32' || attempt >= 30 || !['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error))) throw error;
      await wait(50);
    }
  }
}

/** Writes beside the target and renames, so a crash never leaves half a file. A link to the file stays a link. */
export async function writeWhole(file: string, content: string | Buffer, mode?: number): Promise<void> {
  const real = await fsp.realpath(file).catch(orIfMissing(file));
  const temporary = unfinished(real);
  try {
    await fsp.rm(temporary, { force: true });
    await fsp.writeFile(temporary, content, { flag: 'wx', flush: true, ...(mode === undefined ? {} : { mode: mode & 0o777 }) });
    await rename(temporary, real);
  } catch (error) {
    await fsp.rm(temporary, { force: true });
    throw error;
  }
}

/** Puts a copy of one file in the place of another, whole or not at all. */
export async function replaceWith(source: string, file: string): Promise<void> {
  const part = unfinished(file);
  await remove(part);
  await copy(source, part);
  await settle(part);
  await rename(part, file);
}

/**
 * Deletes a file or folder, also one that holds read-only folders, as package
 * caches do. What is in use may be free in a moment.
 */
export async function remove(target: string): Promise<void> {
  const until = Date.now() + 2500;
  let unlocked = false;
  for (let pause = 50; ; pause *= 2) {
    try {
      return await erase(Buffer.from(path.toNamespacedPath(target)));
    } catch (error) {
      if (isGone(error) && !(await present(target))) return; // A file lies where its folder should be.
      const refused = ['EACCES', 'EPERM'].includes(codeOf(error));
      if (refused && !unlocked) {
        await unlock(target);
        unlocked = true;
        continue;
      }
      if (!(refused ? process.platform === 'win32' : ['EBUSY', 'ENOTEMPTY', 'EMFILE', 'ENFILE'].includes(codeOf(error))) || Date.now() + pause > until) throw error;
      await wait(pause);
    }
  }
}

/**
 * Stops at the first thing that can't be deleted, and nothing goes on once it returns. Node's own `rm` says that it failed and then deletes the rest
 * all the same, while the caller already puts back what is missing: files that were still there a moment ago would be lost. The names are bytes,
 * because on Linux not every one is text.
 */
async function erase(target: Buffer): Promise<void> {
  const stat = await fsp.lstat(target).catch(orIfMissing(null));
  if (!stat) return;
  if (!stat.isDirectory()) return fsp.unlink(target).catch(orIfMissing(undefined));
  const names = await fsp.readdir(target, { encoding: 'buffer' }).catch(async (error: unknown) => {
    // An empty one can go although nobody may look into it.
    await fsp.rmdir(target).catch(() => Promise.reject(error as Error));
    return [];
  });
  for (let i = 0; i < names.length; i += 32) {
    const done = await Promise.allSettled(names.slice(i, i + 32).map((name) => erase(Buffer.concat([target, SEPARATOR, name]))));
    const failed = done.find((one) => one.status === 'rejected');
    if (failed) throw failed.reason;
  }
  await fsp.rmdir(target).catch(orIfMissing(undefined));
}
const SEPARATOR = Buffer.from(path.sep);

/** Whether its owner may look into a folder, and put things in and take them out. */
export const isOwners = (mode: number): boolean => process.platform === 'win32' || (mode & OWNER) === OWNER;
export const OWNER = 0o700;

/** Only adds what the owner lacks, so that the old mode can still be told. */
async function unlock(target: string): Promise<void> {
  const stat = await fsp.lstat(target).catch(() => null);
  if (!stat || stat.isSymbolicLink()) return;
  if (!stat.isDirectory()) return void (process.platform === 'win32' && (await fsp.chmod(target, 0o600).catch(() => undefined)));
  if (!isOwners(stat.mode)) await fsp.chmod(target, (stat.mode & 0o7777) | OWNER).catch(() => undefined);
  for (const entry of await listFolder(target)) await unlock(path.join(target, entry.name));
}

/** A text to be written again. One that isn't all UTF-8 comes as its bytes, each as one character, and is then `raw`. */
export function decode(bytes: Buffer, raw?: boolean): { text: string; raw: boolean } {
  const text = raw ? '' : bytes.toString('utf8');
  return raw || !Buffer.from(text).equals(bytes) ? { text: bytes.toString('latin1'), raw: true } : { text, raw: false };
}
export const encode = (text: string, raw: boolean): Buffer => Buffer.from(text, raw ? 'latin1' : 'utf8');
/** The same words as they stand in a raw text. */
export const asRaw = (text: string): string => Buffer.from(text).toString('latin1');

/** The same edit for one line of a raw text. Most of its lines are UTF-8 all the same. */
export const editRaw = (edit: (line: string) => string | null) => (line: string): string | null => {
  const text = Buffer.from(line, 'latin1').toString('utf8');
  const fine = asRaw(text) === line;
  const now = edit(fine ? text : line);
  if (now === null) return null;
  if (fine) return asRaw(now);
  return [...now].every((sign) => sign <= '\xff') ? now : line;
};

/** True when two names lead to one file or folder: `App` and `app` do on macOS and Windows. */
export async function samePlace(a: string, b: string): Promise<boolean> {
  const [one, two] = await Promise.all([a, b].map((file) => fsp.lstat(file, { bigint: true }).catch(() => null)));
  return one !== null && two !== null && one !== undefined && two !== undefined && one.ino === two.ino && one.dev === two.dev && !(one.nlink > 1n && one.isFile());
}

/** Where a file or copy is built before it takes its real name. Always the same place, so that a crash leaves nothing unknown behind. */
export function unfinished(to: string): string {
  const name = path.basename(to);
  // A name has room for 255 bytes, and some use all of it.
  const short = Buffer.byteLength(name) > 240 ? createHash('sha256').update(name).digest('hex') : name;
  return path.join(path.dirname(to), `${short}${PART}`);
}
const PART = '.sienna-part';
export const isUnfinished = (name: string): boolean => name.endsWith(PART);

/** Folders Sienna makes hold conversations or lie in the shared temp folder, so nobody else may look inside. */
export async function makeFolder(folder: string): Promise<void> {
  try {
    await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
  } catch (error) {
    let at = folder;
    while (!(await present(at)) && path.dirname(at) !== at) at = path.dirname(at);
    if (await isFolder(at)) throw error;
    throw Object.assign(new Error(`${at} is in the way, because a folder has to be there. Move or rename it, then try again.`), { code: codeOf(error) });
  }
}

/** Waits until a file, or everything in a folder, is really on the disk and survives a power cut. */
export async function settle(target: string): Promise<void> {
  const stat = await fsp.lstat(target);
  if (stat.isDirectory()) {
    const entries = await fsp.readdir(target);
    for (let i = 0; i < entries.length; i += 32) await Promise.all(entries.slice(i, i + 32).map((name) => settle(path.join(target, name))));
    return settleFolder(target);
  }
  if (!stat.isFile()) return;
  // Windows only does this for a file opened for writing, which a read-only one refuses.
  const handle = await fsp.open(target, process.platform === 'win32' ? 'r+' : 'r').catch(() => null);
  await handle?.sync().finally(() => handle.close());
}

/** The same for the names in one folder. Not every system can, and Windows does it by itself. */
export async function settleFolder(folder: string): Promise<void> {
  const handle = process.platform === 'win32' ? null : await fsp.open(folder).catch(() => null);
  await handle?.sync().catch(() => undefined).finally(() => handle.close());
}

/** A read-only folder only goes to another place when it is opened up for that moment, because it also says what is above it. */
async function renameOpened(from: string, to: string): Promise<void> {
  try {
    return await rename(from, to);
  } catch (error) {
    const stat = process.platform !== 'win32' && codeOf(error) === 'EACCES' ? await fsp.lstat(from).catch(() => null) : null;
    if (!stat?.isDirectory() || stat.mode & 0o200) throw error;
    await fsp.chmod(from, (stat.mode & 0o7777) | 0o200);
    try {
      await rename(from, to);
    } catch (again) {
      await fsp.chmod(from, stat.mode & 0o7777);
      throw again;
    }
    await fsp.chmod(to, stat.mode & 0o7777);
  }
}

/**
 * Moves a file or folder, copying when source and destination are on different
 * drives. At every moment one of the two is complete, also after a power cut.
 */
export async function move(from: string, to: string): Promise<void> {
  await makeFolder(path.dirname(to));
  if ((await present(to)) && !(await samePlace(from, to))) throw new Error(`${to} already exists`);
  try {
    await renameOpened(from, to);
    return await Promise.all([from, to].map((one) => settleFolder(path.dirname(one)))).then(() => undefined);
  } catch (error) {
    if (codeOf(error) !== 'EXDEV') throw error;
  }
  await fsp.access(path.dirname(from), fsp.constants.W_OK); // Otherwise it could not be deleted in the end.
  const part = unfinished(to);
  try {
    await remove(part);
    await copy(from, part);
    await settle(part);
    await rename(part, to);
    await settleFolder(path.dirname(to));
  } catch (error) {
    await remove(part);
    throw error;
  }
  const many = (await fsp.lstat(from)).isDirectory();
  try {
    await discard(from, many);
  } catch (error) {
    // Some of it is in use, or not ours to delete: give back what is already gone.
    if (!many) await fillIn(to, from);
    else if (!(await present(from))) {
      await fillIn(to, unfinished(from));
      await renameOpened(unfinished(from), from);
    }
    await discard(to, many);
    throw Object.assign(new Error(`${from} can’t be moved, because part of it can’t be deleted (${codeOf(error)}).`), { code: codeOf(error) });
  }
}

/** Deletes a folder under another name: when that is cut off, what is left of it is not taken for the whole. */
async function discard(target: string, many: boolean): Promise<void> {
  if (!many) return remove(target);
  const going = unfinished(target);
  await remove(going);
  await renameOpened(target, going);
  await remove(going);
}

/** `plan.md` becomes `plan-2.md` when there is another one. */
export async function freeName(file: string): Promise<string> {
  const { dir, name, ext } = path.parse(file);
  let free = file;
  for (let n = 2; await exists(free); n++) free = path.join(dir, `${name}-${n}${ext}`);
  return free;
}

/** Copies what is missing in `to`, and leaves what is there alone, links that lead nowhere included. */
async function fillIn(from: string, to: string): Promise<void> {
  if (!(await present(to))) return copy(from, to);
  const stat = await fsp.lstat(from);
  if (!stat.isDirectory()) return;
  for (const entry of await listFolder(from)) await fillIn(path.join(from, entry.name), path.join(to, entry.name));
  // Trying to delete it has opened it up.
  await fsp.chmod(to, stat.mode & 0o7777).catch(() => undefined);
}

/** Told about each file or folder that can't be read. */
export type LeaveOut = (at: string) => void;
/** Told how many bytes were read, so that a person can see it go on. */
export type Seen = (bytes: number) => void;

/**
 * Copies a file or folder. Links are copied as links; dates are kept, because
 * Claude Code sorts by them. With `leaveOut`, what can't be read is left out
 * instead of stopping everything.
 */
export async function copy(from: string, to: string, leaveOut?: LeaveOut, seen?: Seen): Promise<void> {
  const filter = async (one: string, at: string): Promise<boolean> => {
    if (!(await copies(one, at))) return false;
    if (leaveOut && !(await canRead(one))) {
      leaveOut(one);
      return false;
    }
    if (seen) seen(await fsp.lstat(one).then((stat) => (stat.isFile() ? stat.size : 0), () => 0));
    return true;
  };
  await makeFolder(path.dirname(to));
  await fsp.cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false, filter });
}

/** Whether a file can be opened, or a folder with all that is in it. A link is only copied, never followed. */
export async function canRead(at: string): Promise<boolean> {
  const stat = await fsp.lstat(at).catch(() => null);
  if (!stat || stat.isSymbolicLink()) return stat !== null;
  const { R_OK, X_OK } = fsp.constants;
  // Windows only says so when a file is opened.
  if (process.platform === 'win32' && stat.isFile()) return fsp.open(at).then((file) => file.close().then(() => true), () => false);
  return fsp.access(at, stat.isDirectory() ? R_OK | X_OK : R_OK).then(() => true, () => false);
}

/** For `cp`: what it can't copy by itself. */
export const copies = (from: string, to: string): Promise<boolean> => (process.platform === 'win32' ? notJunction(from, to) : canCopy(from));

/** Programs that ran leave sockets and pipes behind. They hold nothing, and `cp` stops at them. */
async function canCopy(from: string): Promise<boolean> {
  const stat = await fsp.lstat(from);
  return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
}

/** Copies a junction as one. `cp` would make a symbolic link of it, which Windows only allows to administrators. */
async function notJunction(from: string, to: string): Promise<boolean> {
  const target = await fsp.readlink(from).catch(() => null);
  if (target === null || !path.isAbsolute(target) || !(await isFolder(from))) return true;
  await fsp.symlink(target, to, 'junction');
  return false;
}

/** A link to a folder. Windows needs a junction, which works without administrator rights. */
export async function linkFolder(target: string, at: string): Promise<void> {
  await makeFolder(path.dirname(at));
  await fsp.symlink(target, at, process.platform === 'win32' ? 'junction' : 'dir');
}

/** Every place a link leads through, one after the other, whether or not the last one exists. */
export async function linkChain(at: string): Promise<string[]> {
  const chain: string[] = [];
  for (let next = at; ; chain.push(next)) {
    const target = await fsp.readlink(next).catch(() => null);
    if (target === null) return chain;
    const full = path.resolve(path.dirname(next), target.replace(/^\\\\\?\\/, ''));
    next = path.join(await realFolder(path.dirname(full)), path.basename(full));
    if (chain.includes(next)) return chain;
  }
}

/** A folder as Claude Code files it: by its real path, whichever link led there. On Windows that could turn a drive of the network into something else. */
export const asFiled = async (folder: string): Promise<string> => (process.platform === 'win32' ? oneDrive(path.resolve(folder)) : realFolder(path.resolve(folder)));

/** A folder's real path, also when its last parts don't exist any more. */
async function realFolder(folder: string): Promise<string> {
  const real = await fsp.realpath(folder).catch(() => null);
  if (real !== null || path.dirname(folder) === folder) return real ?? folder;
  return path.join(await realFolder(path.dirname(folder)), path.basename(folder));
}

/** Removes a folder only when nothing is left in it. */
export async function removeIfEmpty(folder: string): Promise<boolean> {
  return fsp.rmdir(folder).then(() => true, () => false);
}

/** Removes the folders in here that hold nothing, and this one if nothing is left. */
export async function removeEmptyFolders(folder: string): Promise<void> {
  for (const entry of await listFolder(folder)) if (entry.isDirectory()) await removeEmptyFolders(path.join(folder, entry.name));
  await removeIfEmpty(folder);
}

/** Compares two files, or only their first bytes. */
export async function sameContent(a: string, b: string, first?: number): Promise<boolean> {
  const [sizeA, sizeB] = await Promise.all([fsp.stat(a), fsp.stat(b)]);
  if (first === undefined && sizeA.size !== sizeB.size) return false;
  const end = first ?? sizeA.size;
  const one = await fsp.open(a);
  let two: fsp.FileHandle | undefined;
  try {
    two = await fsp.open(b);
    const size = 1 << 18;
    const left = Buffer.alloc(size);
    const right = Buffer.alloc(size);
    for (let at = 0; at < end; ) {
      const next = Math.min(size, end - at);
      const [x, y] = await Promise.all([one.read(left, 0, next, at), two.read(right, 0, next, at)]);
      if (x.bytesRead !== y.bytesRead || x.bytesRead === 0) return x.bytesRead === y.bytesRead;
      if (!left.subarray(0, x.bytesRead).equals(right.subarray(0, y.bytesRead))) return false;
      at += x.bytesRead;
    }
    return true;
  } finally {
    await Promise.all([one.close(), two?.close()]);
  }
}
