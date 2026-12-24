/**
 * `~/.claude.json`, which holds each folder's MCP servers, allowed tools and
 * trust. Claude Code rewrites this file while it runs, so every change here
 * takes the same lock it uses, reads the file fresh, and changes only the keys
 * it came for.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { orIfMissing, writeWhole } from './files.ts';
import { oneDrive } from './paths.ts';

export type FolderSettings = Record<string, unknown>;

interface ConfigShape {
  projects?: Record<string, FolderSettings>;
  githubRepoPaths?: Record<string, string[]>;
  [key: string]: unknown;
}

const LOCK_IS_STALE_AFTER = 10_000;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Same folder written with either kind of slash. */
export const sameKey = (a: string, b: string): boolean => a.replaceAll('\\', '/') === b.replaceAll('\\', '/');

/** Writes a path the way an existing key is written: Windows keys use forward slashes. */
export const keyLike = (folder: string, example: string | undefined): string => {
  const key = process.platform === 'win32' && (example === undefined || example.includes('/')) ? folder.replaceAll('\\', '/') : folder;
  return /^[a-z]:/.test(example ?? '') ? key.replace(/^[A-Z]:/, (drive) => drive.toLowerCase()) : key;
};

/** The folder a key stands for, as Sienna writes it everywhere else. */
export const folderOf = (key: string): string => oneDrive(path.normalize(key));

/** What is kept for one folder. On Windows it can be there twice: as `C:/app` from a terminal and as `c:/app` from VS Code. */
export function settingsOf(config: ConfigShape | null, folder: string | null): { key: string; settings: FolderSettings } | null {
  const [first, ...more] = Object.entries(config?.projects ?? {}).filter(([key]) => folderOf(key) === folder);
  return first ? { key: first[0], settings: more.reduce((all, [, one]) => mergeSettings(one, all), first[1]) } : null;
}

/** Where a folder's settings go: to the entry it has, in whichever spelling, or into a new one that is written like the example. */
export const keyFor = (config: ConfigShape, folder: string, example: string | undefined): string => settingsOf(config, folder)?.key ?? keyLike(folder, example);

export async function readConfig(file: string): Promise<ConfigShape> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8')) as ConfigShape;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`${file} can't be read: ${(error as Error).message}`);
  }
}

/** Holds the lock Claude Code uses for one of its own files. */
export async function withLock<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const age = await fsp.stat(lock).then((stat) => Date.now() - stat.mtimeMs, () => 0);
      if (age > LOCK_IS_STALE_AFTER) await fsp.rmdir(lock).catch(() => undefined);
      // Longer than a lock left by a crash can stand.
      else if (attempt >= 120) throw new Error('Claude Code is busy writing its settings file. Try again in a moment.');
      else await wait(100);
    }
  }
  try {
    return await work();
  } finally {
    await fsp.rmdir(lock).catch(() => undefined);
  }
}

/** Changes the file under its lock. `change` edits the parsed content in place. */
export async function changeConfig(file: string, change: (config: ConfigShape) => void | Promise<void>): Promise<void> {
  const real = await fsp.realpath(file).catch(orIfMissing(file));
  await withLock(file, async () => {
    const config = await readConfig(real);
    const before = JSON.stringify(config);
    await change(config);
    if (JSON.stringify(config) === before) return;
    const mode = await fsp.stat(real).then((stat) => stat.mode, () => 0o600);
    await writeWhole(real, JSON.stringify(config, null, 2), mode);
  });
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const LISTS = ['allowedTools', 'mcpContextUris', 'enabledMcpjsonServers', 'disabledMcpjsonServers'] as const;

/** Joins two folders' settings. What the destination already says wins. */
export function mergeSettings(from: FolderSettings, into: FolderSettings | undefined): FolderSettings {
  if (!into) return { ...from };
  const merged: FolderSettings = { ...from, ...into };
  for (const key of LISTS) {
    const joined = [into[key], from[key]].flatMap((value) => (Array.isArray(value) ? (value as unknown[]) : []));
    if (joined.length) merged[key] = [...new Set(joined)];
  }
  if (from.mcpServers || into.mcpServers) merged.mcpServers = { ...(from.mcpServers as object | undefined), ...(into.mcpServers as object | undefined) };
  return merged;
}

const SHAREABLE = ['allowedTools', 'enabledMcpjsonServers', 'disabledMcpjsonServers'] as const;
/** The settings without what `shareableSettings` gives. */
export const withoutShareable = (settings: FolderSettings): FolderSettings => Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'mcpServers' && !SHAREABLE.some((one) => one === key)));

/**
 * What a new project may take from another. Trust is left out on purpose:
 * Claude Code asks about a folder it has not seen, and it should.
 */
export function shareableSettings(from: FolderSettings): FolderSettings {
  // Only in the shape Claude Code writes them, so that what is shown before restoring is all there is.
  const keep: FolderSettings = {};
  for (const key of SHAREABLE) {
    const value = from[key];
    const names = Array.isArray(value) ? (value as unknown[]).filter((one) => typeof one === 'string') : [];
    if (names.length) keep[key] = names;
  }
  const servers = Object.entries(isObject(from.mcpServers) ? from.mcpServers : {}).filter(([, server]) => isObject(server));
  if (servers.length) keep.mcpServers = Object.fromEntries(servers);
  return keep;
}
