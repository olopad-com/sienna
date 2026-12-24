/**
 * The file browser: projects, their conversations, and the folders inside.
 * Folders are read from the disk each time, so that what Claude writes shows
 * up at once; what is inside them is added up from the last count.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDependencyFolder, lookOf } from './files.ts';
import { imageSize, type Size } from './image-size.ts';
import { isSecret } from '../shared/secrets.ts';
import { countSorts, sortOf, weigh, type Weight } from '../shared/sorts.ts';
import type { ClaudeLibrary } from './library.ts';
import { allowed, isInside } from './paths.ts';
import type { Area, Below, FileFilter, FileRef, Folder, FolderRow, Place, ScratchFile } from './types.ts';

const TOP: Place = { projectId: null, sessionId: null, area: 'scratchpad', folder: '' };
const AREA_NAMES = { output: 'Command output', results: 'Saved results' } as const;
const PICTURES = 4;
const MOST = 6000;
const MEDIA = new Set(['image', 'video', 'audio', 'pdf']);

export class Browser {
  readonly #library: ClaudeLibrary;
  #sizes = new Map<string, { modified: number; size: Size | null }>();

  constructor(library: ClaudeLibrary) {
    this.#library = library;
  }

  async folder(place: Place): Promise<Folder> {
    const { projectId, sessionId } = place;
    const trail = this.#trail(place);
    if (projectId === null) return { place: TOP, trail, path: null, files: [], ...(await this.#projects()) };
    const files = [...this.#library.filesNow(projectId), ...(await this.#library.beside(projectId))];
    const counted = this.#library.project(projectId).files !== null;
    if (sessionId === null) return { place, trail, path: null, folders: this.#sessions(projectId, files), files: [], counted };
    const inside = files.filter((one) => one.sessionId === sessionId);
    const listed = this.#list(place, inside, counted);
    const beside = place.area === 'scratchpad' && !place.folder ? (['output', 'results'] as const).flatMap((area) => this.#area({ projectId, sessionId, area, folder: '' }, area, inside)) : [];
    return { place, trail, counted, ...listed, folders: [...beside, ...listed.folders] };
  }

  /** The files below a place, newest first: what can be looked at or listened to, or all that fit a filter. */
  async below(place: Place, what: 'media' | 'all', { only = null, contains = '' }: FileFilter = {}): Promise<Below> {
    const { files, counted } = await this.#under(place);
    if (what === 'media') {
      const found = files.filter((one) => MEDIA.has(one.look) && one.bytes > 0);
      return { files: await this.#measure(found.slice(0, MOST)), total: found.length, sorts: countSorts(found), titles: this.#titles(found), counted };
    }
    const words = contains.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const named = files.filter((one) => !one.bundle && (!words.length || ((name) => words.every((word) => name.includes(word)))(`${one.file} ${one.title ?? ''}`.toLowerCase())));
    const found = only ? named.filter((one) => sortOf(one) === only) : named;
    return { files: found.slice(0, MOST), total: found.length, sorts: countSorts(named), titles: this.#titles(found), counted };
  }

  #titles(files: ScratchFile[]): Below['titles'] {
    const titles: Below['titles'] = {};
    for (const [sessionId, { projectId }] of new Map(files.map((one) => [one.sessionId, one]))) {
      const title = this.#library.titleNow(projectId, sessionId);
      if (title !== null) titles[sessionId] = title;
    }
    return titles;
  }

  /** What fills a place, by sort. */
  async weights(place: Place): Promise<Weight[]> {
    return weigh((await this.#under(place)).files);
  }

  async #under(place: Place): Promise<{ files: ScratchFile[]; counted: boolean }> {
    const projects = place.projectId === null ? this.#library.projects.map((one) => one.id) : [place.projectId];
    const files: ScratchFile[] = [];
    for (const id of projects) for (const one of [...this.#library.filesNow(id), ...(await this.#library.beside(id, place.projectId === null))]) if (isBelow(one, place)) files.push(one);
    return { files: files.sort((a, b) => b.modified - a.modified), counted: projects.every((id) => this.#library.project(id).files !== null) };
  }

  /** One file as it is on the disk now. A path in `ref` only says which one is meant when there are two; it is never opened by itself. */
  file(ref: FileRef): ScratchFile {
    const all = this.#library.places(ref.projectId, ref.sessionId, ref.area).flatMap((base) => {
      const full = path.join(base, ref.file);
      if (!ref.file || !isInside(full, base)) return [];
      const parent = allowed(path.dirname(full), this.#roots);
      return [{ full, real: parent && path.join(parent, path.basename(full)) }];
    });
    const meant = ref.path ? all.filter(({ full, real }) => ref.path === full || ref.path === real) : [];
    for (const { full, real } of meant.length ? meant : all) {
      const found = real && this.#read(ref, real);
      if (!found) continue;
      return (found.bundle && this.#library.filesNow(ref.projectId).find((one) => one.bundle && one.path === full)) || found;
    }
    throw new Error('That file is no longer there.');
  }

  async #measure(files: ScratchFile[]): Promise<ScratchFile[]> {
    const sized: ScratchFile[] = [];
    let rested = Date.now();
    for (const one of files) {
      if (one.look !== 'image') {
        sized.push(one);
        continue;
      }
      let known = this.#sizes.get(one.path);
      if (known?.modified !== one.modified) this.#sizes.set(one.path, (known = { modified: one.modified, size: imageSize(one.path) }));
      sized.push({ ...one, size: known.size });
      if (Date.now() - rested > 25) {
        await new Promise((resolve) => setImmediate(resolve)); // Others may be waiting for an answer.
        rested = Date.now();
      }
    }
    return sized;
  }

  get #roots(): string[] {
    return [this.#library.at.projectsDir, ...this.#library.at.tempRoots];
  }

  #trail({ projectId, sessionId, area, folder }: Place): Folder['trail'] {
    const trail = [{ name: 'All projects', place: TOP }];
    if (projectId === null) return trail;
    trail.push({ name: this.#library.project(projectId).name, place: { ...TOP, projectId } });
    if (sessionId === null) return trail;
    trail.push({ name: this.#library.sessionTitle(projectId, sessionId), place: { ...TOP, projectId, sessionId } });
    if (area !== 'scratchpad') trail.push({ name: AREA_NAMES[area], place: { projectId, sessionId, area, folder: '' } });
    const parts = folder.split('/').filter(Boolean);
    for (const [i, name] of parts.entries()) trail.push({ name, place: { projectId, sessionId, area, folder: parts.slice(0, i + 1).join('/') } });
    return trail;
  }

  async #projects(): Promise<Pick<Folder, 'folders' | 'counted'>> {
    const folders: FolderRow[] = [];
    let counted = true;
    for (const { id, name, files: known, running } of this.#library.projects) {
      if (known === null) counted = false;
      const files = [...this.#library.filesNow(id), ...(await this.#library.beside(id, true))];
      if (files.length) folders.push({ type: 'project', name, place: { ...TOP, projectId: id }, running: running.length > 0, ...sum(files) });
    }
    return { folders: folders.sort((a, b) => b.modified - a.modified), counted };
  }

  #sessions(projectId: string, files: ScratchFile[]): FolderRow[] {
    const running = new Set(this.#library.project(projectId).running.map((one) => one.sessionId));
    return [...Map.groupBy(files, (one) => one.sessionId)]
      .map(([sessionId, mine]): FolderRow => ({
        type: 'session', name: this.#library.sessionTitle(projectId, sessionId), place: { ...TOP, projectId, sessionId }, running: running.has(sessionId), ...sum(mine),
      }))
      .sort((a, b) => b.modified - a.modified);
  }

  #area(place: Place, area: Exclude<Area, 'scratchpad'>, files: ScratchFile[]): FolderRow[] {
    const mine = files.filter((one) => one.area === area);
    return mine.length ? [{ type: area, name: AREA_NAMES[area], place, running: false, ...sum(mine) }] : [];
  }

  /** What is in one folder right now. */
  #list(place: Place, known: ScratchFile[], counted: boolean): Pick<Folder, 'path' | 'folders' | 'files'> {
    const { projectId, sessionId, area, folder } = place;
    if (projectId === null || sessionId === null) throw new Error('Unknown folder.');
    const prefix = folder ? `${folder}/` : '';
    const inside = Map.groupBy(known.filter((one) => one.area === area && one.file.startsWith(prefix)), (one) => one.file.slice(prefix.length).split('/')[0] ?? '');
    const folders: FolderRow[] = [];
    const files: ScratchFile[] = [];
    let real: string | null = null;
    for (const base of this.#library.places(projectId, sessionId, area)) {
      const at = path.join(base, folder);
      const here = isInside(at, base) ? allowed(at, this.#roots) : null;
      const entries = here === null ? null : read(here);
      if (here === null || !entries || here === real) continue; // One can be a link to the other.
      real ??= here;
      const names = new Set(entries.map((one) => one.name));
      for (const { name } of entries) {
        const ref: FileRef = { projectId, sessionId, area, file: prefix + name };
        const found = this.#read(ref, path.join(here, name), true);
        if (found === 'folder') {
          // In both scratchpads: one row, which counts and opens both.
          if (here !== real && folders.some((one) => one.name === name)) continue;
          const mine = inside.get(name) ?? [];
          const packages = mine.some((one) => one.bundle && one.file === ref.file) || isDependencyFolder(name, names);
          // Not counted: inside a folder of packages, or newer than the last count.
          const total = mine.length ? sum(mine) : null;
          const modified = total?.modified || (fs.statSync(path.join(here, name), { throwIfNoEntry: false })?.mtimeMs ?? 0);
          const empty = !total && counted && !packages && read(path.join(here, name))?.length === 0;
          folders.push({ type: packages ? 'packages' : 'folder', name, place: { projectId, sessionId, area, folder: ref.file }, running: false, pictures: [], files: empty ? 0 : null, bytes: empty ? 0 : null, ...total, modified });
        } else if (found) files.push(found);
      }
    }
    if (real === null && folder) throw new Error('That folder is no longer there.');
    return { path: real, folders, files };
  }

  #read(ref: FileRef, full: string): ScratchFile | null;
  #read(ref: FileRef, full: string, orFolder: true): ScratchFile | 'folder' | null;
  #read(ref: FileRef, full: string, orFolder = false): ScratchFile | 'folder' | null {
    try {
      let stat = fs.lstatSync(full);
      let link: string | null = null;
      if (stat.isSymbolicLink()) {
        // Links between Claude Code's own folders are followed, as for the work of an agent. Any other is only shown.
        const real = allowed(full, this.#roots);
        if (real) stat = fs.statSync(real);
        else link = fs.readlinkSync(full);
      }
      if (stat.isDirectory()) return orFolder ? 'folder' : { ...this.#about(ref, full), bytes: 0, modified: stat.mtimeMs, look: 'binary', bundle: { files: 0 }, link };
      if (link === null && !stat.isFile()) return null; // A socket, a pipe or a device.
      return { ...this.#about(ref, full), bytes: link === null ? stat.size : 0, modified: stat.mtimeMs, look: link === null ? lookOf(ref.file) : 'binary', bundle: null, link };
    } catch {
      return null; // Deleted while we were looking: Claude Code may be running.
    }
  }

  #about({ projectId, sessionId, area, file }: FileRef, full: string): Pick<ScratchFile, 'kind' | 'projectId' | 'sessionId' | 'area' | 'file' | 'path' | 'title'> {
    return { kind: 'file', projectId, sessionId, area, file, path: full, title: this.#library.titleOf(projectId, sessionId, area, file) };
  }
}

/** Whether a file may be read as text: not where a link leads out, and never sign-in data. */
export const mayRead = (file: ScratchFile): boolean => !file.bundle && file.link === null && !isSecret(file.path);

function read(folder: string): fs.Dirent[] | null {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((one) => !one.name.endsWith('.sienna-part'));
  } catch {
    return null;
  }
}

const isBelow = (file: ScratchFile, { sessionId, area, folder }: Place): boolean =>
  (sessionId === null || file.sessionId === sessionId) && ((area === 'scratchpad' && !folder) || (file.area === area && (!folder || file.file.startsWith(`${folder}/`))));

function sum(files: ScratchFile[]): Pick<FolderRow, 'files' | 'bytes' | 'modified' | 'pictures'> {
  let bytes = 0;
  let modified = 0;
  let count = 0;
  const pictures: ScratchFile[] = [];
  for (const one of files) {
    bytes += one.bytes;
    count += one.bundle?.files ?? 1;
    if (one.modified > modified) modified = one.modified;
    if (one.look === 'image' && one.bytes > 0) pictures.push(one);
  }
  const newest = pictures.sort((a, b) => b.modified - a.modified).slice(0, PICTURES);
  return { files: count, bytes, modified, pictures: newest.map((one) => ({ path: one.path, modified: one.modified })) };
}
