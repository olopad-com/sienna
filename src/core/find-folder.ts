/**
 * Working out which folder a project belongs to. The stored name can't simply
 * be decoded, because `/`, `.`, `_` and spaces all became `-`. So Sienna only
 * trusts folders that are written down somewhere and encode to that name, and
 * otherwise looks for the one folder on disk that does.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isFolder, listFolder } from './files.ts';
import { folderName } from './paths.ts';
import type { FolderSuggestion } from './types.ts';

const MOST_FOLDERS = 4000;

/** Folders on disk whose stored name is `id`. More than one means nobody can tell. */
export async function foldersNamed(id: string): Promise<string[]> {
  const drive = /^([A-Za-z])--/.exec(id);
  const root = process.platform === 'win32' ? (drive ? `${drive[1]}:\\` : null) : id.startsWith('-') ? '/' : null;
  if (!root) return [];
  const found: string[] = [];
  let visited = 0;

  async function look(folder: string, rest: string): Promise<void> {
    for (const entry of await listFolder(folder)) {
      if (visited++ > MOST_FOLDERS || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
      const name = folderName(entry.name);
      if (!rest.startsWith(name)) continue;
      const after = rest.slice(name.length);
      const full = path.join(folder, entry.name);
      if (after === '') found.push(full);
      else if (after.startsWith('-')) await look(full, after.slice(1));
    }
  }

  await look(root, id.slice(process.platform === 'win32' ? 3 : 1));
  return found;
}

const SKIP = new Set(['node_modules', 'Library', 'AppData', 'snap']);

/**
 * Where a missing project may have gone: folders beside the old one, and
 * folders of the same name elsewhere in the home folder. Each is scored by how
 * many of the files Claude worked on it contains.
 */
export async function suggestFolders(old: string, touched: Iterable<string>, homeDir: string, taken: (folder: string) => boolean, limit = 1500): Promise<FolderSuggestion[]> {
  const wanted: string[] = [];
  for (const file of touched) {
    const relative = path.relative(old, file);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) wanted.push(relative);
    if (wanted.length === 40) break;
  }

  const candidates = new Set<string>();
  for (const entry of await listFolder(path.dirname(old))) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) candidates.add(path.join(path.dirname(old), entry.name));
  }
  const name = path.basename(old).toLowerCase();
  const ends = Date.now() + limit;
  const search = async (): Promise<void> => {
    // Home folders often hold a mounted cloud drive, where every look is a request over the network. Stay on this disk.
    const disk = (await fsp.stat(homeDir)).dev;
    let level = [homeDir];
    for (let depth = 0; depth < 4 && level.length; depth++) {
      const next: string[] = [];
      const queue = level.slice(0, 1500);
      const look = async (): Promise<void> => {
        for (let folder = queue.shift(); folder !== undefined && Date.now() < ends; folder = queue.shift()) {
          if ((await fsp.stat(folder).catch(() => null))?.dev !== disk) continue;
          for (const entry of await listFolder(folder)) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
            const full = path.join(folder, entry.name);
            if (entry.name.toLowerCase() === name) candidates.add(full);
            next.push(full);
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, look));
      level = next;
    }
  };
  // The limit also holds when a drive does not answer at all.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([search().catch(() => undefined), new Promise((resolve) => (timer = setTimeout(resolve, limit)))]);
  clearTimeout(timer);
  candidates.delete(old);

  const scored = await Promise.all(
    [...candidates].map(async (folder): Promise<FolderSuggestion> => {
      const hits = await Promise.all(wanted.map((file) => fsp.access(path.join(folder, file)).then(() => 1, () => 0)));
      return { folder, found: hits.reduce<number>((sum, hit) => sum + hit, 0), checked: wanted.length };
    }),
  );
  return scored
    .filter((one) => (one.checked ? one.found / one.checked >= 0.4 : path.basename(one.folder).toLowerCase() === name))
    .sort((a, b) => b.found - a.found || Number(taken(a.folder)) - Number(taken(b.folder)))
    .slice(0, 3);
}

/** The first folder that encodes to `id`, preferring one that still exists. */
export async function pickFolder(id: string, written: string[]): Promise<string | null> {
  const matching = [...new Set(written)].filter((folder) => folderName(folder) === id);
  for (const folder of matching) if (await isFolder(folder)) return folder;
  if (matching[0]) return matching[0];
  const onDisk = await foldersNamed(id);
  return onDisk.length === 1 ? (onDisk[0] ?? null) : null;
}
