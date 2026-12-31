/**
 * The file browser: projects, their conversations, and the folders inside. A
 * folder is read from the disk each time, so that what Claude writes shows up at
 * once; what is inside its folders is added up from the last look at all of them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDependencyFolder, isUnfinished, lastUsed, lookOf } from './files.ts';
import { imageSize, type Size } from './image-size.ts';
import { isSecret } from '../shared/secrets.ts';
import { countFiles, countSorts, sortOf, weigh, type Weight } from '../shared/sorts.ts';
import type { Tally } from './tree.ts';
import type { ClaudeLibrary, Found } from './library.ts';
import { allowed, isInside } from './paths.ts';
import type { Area, Below, FileFilter, FileRef, Folder, FolderRow, Place, ScratchFile } from './types.ts';

const TOP: Place = { projectId: null, sessionId: null, area: 'scratchpad', folder: '' };
const AREA_NAMES = { output: 'Command output', results: 'Saved results' } as const;
const PICTURES = 4;
const MOST = 6000;
const MEDIA = new Set(['image', 'video', 'audio', 'pdf']);
/** Node asks the disk for no more than four things at a time. */
const AT_ONCE = 4;

export class Browser {
  readonly #library: ClaudeLibrary;
  /** Of every picture a gallery was told of, by its path. */
  #sizes = new Map<string, { path: string; modified: number; size?: Size | null }>();

  constructor(library: ClaudeLibrary) {
    this.#library = library;
  }

  async folder(place: Place): Promise<Folder> {
    const { projectId, sessionId } = place;
    const trail = this.#trail(place);
    if (projectId === null) return { place: TOP, trail, path: null, files: [], ...(await this.#projects()) };
    const counted = this.#library.project(projectId).files !== null;
    if (counted) await this.#library.files(projectId);
    const more = await this.#library.beside(projectId);
    if (sessionId === null) return { place, trail, path: null, folders: counted ? this.#sessions(projectId, more) : await this.#sessionsByName(projectId, more), files: [], counted };
    const files = [...this.#library.filesNow(projectId), ...more];
    const inside = files.filter((one) => one.sessionId === sessionId);
    const listed = this.#list(place, inside, counted);
    const beside = place.area === 'scratchpad' && !place.folder ? (['output', 'results'] as const).flatMap((area) => this.#area({ projectId, sessionId, area, folder: '' }, area, inside)) : [];
    return { place, trail, counted, ...listed, folders: [...beside, ...listed.folders] };
  }

  /** The files below a place, newest first: what can be looked at or listened to, or all that fit a filter. */
  async below(place: Place, what: 'media' | 'all', { only = null, contains = '' }: FileFilter = {}): Promise<Below> {
    const files = await this.#under(place);
    if (what === 'media') {
      const found = files.filter((one) => MEDIA.has(one.look) && one.bytes > 0);
      const listed = found.slice(0, MOST);
      for (const { look, path, modified } of listed) if (look === 'image' && this.#sizes.get(path)?.modified !== modified) this.#sizes.set(path, { path, modified });
      return { files: this.#library.dated(listed), total: found.length, packages: 0, sorts: countSorts(found), titles: this.#titles(found) };
    }
    const words = contains.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const named = files.filter((one) => !one.bundle && (!words.length || ((name) => words.every((word) => name.includes(word)))(`${one.file} ${one.title ?? ''}`.toLowerCase())));
    const found = only ? named.filter((one) => sortOf(one) === only) : named;
    return { files: this.#library.dated(found.slice(0, MOST)), total: found.length, packages: countFiles(files.filter((one) => one.bundle)), sorts: countSorts(named), titles: this.#titles(found) };
  }

  #titles(files: Found[]): Below['titles'] {
    const titles: Below['titles'] = {};
    for (const [sessionId, { projectId }] of new Map(files.map((one) => [one.sessionId, one]))) {
      const title = this.#library.titleNow(projectId, sessionId);
      if (title !== null) titles[sessionId] = title;
    }
    return titles;
  }

  /** What fills a place, by sort. */
  async weights(place: Place): Promise<Weight[]> {
    return weigh(await this.#under(place));
  }

  /** Waits until they are counted, which takes long only the first time. */
  async #under(place: Place): Promise<Found[]> {
    const among = place.projectId === null;
    const projects = place.projectId === null ? this.#library.projects.map((one) => one.id) : [place.projectId];
    const files: Found[] = [];
    for (const id of projects) for (const list of [await this.#library.files(id, { among }), await this.#library.beside(id, among)]) for (const one of list) if (isBelow(one, place)) files.push(one);
    return files.sort((a, b) => b.modified - a.modified);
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
      return this.#library.dated([(found.bundle && this.#library.filesNow(ref.projectId).find((one) => one.bundle && one.path === full)) || found])[0]!;
    }
    throw new Error('That file is no longer there.');
  }

  /**
   * How large pictures are that `below` has told of, null where that can't be said.
   * Apart from the list, because each has to be opened: a virus scanner may look into
   * every one first, and that makes minutes of thousands.
   */
  async sizes(paths: string[]): Promise<(Size | null)[]> {
    const asked = paths.map((one) => this.#sizes.get(one));
    const unknown = asked.filter((one) => one !== undefined && one.size === undefined).values();
    const measure = async (): Promise<void> => {
      for (const one of unknown) one!.size = await imageSize(one!.path);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, measure));
    return asked.map((one) => one?.size ?? null);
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
    const goesOf = this.#library.goesOf();
    let counted = true;
    for (const { id, name, files: known, running, lastUsed } of this.#library.projects) {
      const about = { type: 'project', name, place: { ...TOP, projectId: id }, running: running.length > 0 } as const;
      if (known === null) {
        counted = false;
        const { files } = await this.#library.measured(id, true);
        if (files) folders.push({ ...about, ...onlyCounted(files, lastUsed) });
        continue;
      }
      const mine = await this.#library.files(id, { among: true });
      const more = await this.#library.beside(id, true);
      if (mine.length || more.length) folders.push({ ...about, ...this.#sum([...mine, ...more], goesOf, [...this.#library.firstToGo(id), ...more]) });
    }
    return { folders: folders.sort((a, b) => b.modified - a.modified), counted };
  }

  #sessions(projectId: string, more: Found[]): FolderRow[] {
    const about = this.#aboutSessions(projectId);
    const goesOf = this.#library.goesOf();
    const fewOf = Map.groupBy([...this.#library.firstToGo(projectId), ...more], (one) => one.sessionId);
    return [...Map.groupBy([...this.#library.filesNow(projectId), ...more], (one) => one.sessionId)]
      .map(([sessionId, mine]): FolderRow => ({ ...about(sessionId), ...this.#sum(mine, goesOf, fewOf.get(sessionId)) }))
      .sort((a, b) => b.modified - a.modified);
  }
  /** The same before each file was asked about. */
  async #sessionsByName(projectId: string, more: Found[]): Promise<FolderRow[]> {
    const about = this.#aboutSessions(projectId);
    const names: Map<string, Pick<Tally, 'files'>> = new Map(await this.#library.names(projectId));
    for (const { sessionId } of more) names.set(sessionId, { files: (names.get(sessionId)?.files ?? 0) + 1 });
    const used = new Map(this.#library.conversations(projectId).map((one) => [one.sessionId, one.modified]));
    return [...names].filter(([, { files }]) => files).map(([id, { files }]): FolderRow => ({ ...about(id), ...onlyCounted(files, used.get(id) ?? 0) })).sort((a, b) => b.modified - a.modified);
  }
  #aboutSessions(projectId: string): (sessionId: string) => Pick<FolderRow, 'type' | 'name' | 'place' | 'running'> {
    const running = new Set(this.#library.project(projectId).running.map((one) => one.sessionId));
    return (sessionId) => ({ type: 'session', name: this.#library.sessionTitle(projectId, sessionId), place: { ...TOP, projectId, sessionId }, running: running.has(sessionId) });
  }

  #area(place: Place, area: Exclude<Area, 'scratchpad'>, files: Found[]): FolderRow[] {
    const mine = files.filter((one) => one.area === area);
    return mine.length ? [{ type: area, name: AREA_NAMES[area], place, running: false, ...this.#sum(mine) }] : [];
  }

  /** What is in one folder right now. */
  #list(place: Place, known: Found[], counted: boolean): Pick<Folder, 'path' | 'folders' | 'files'> {
    const { projectId, sessionId, area, folder } = place;
    if (projectId === null || sessionId === null) throw new Error('Unknown folder.');
    const prefix = folder ? `${folder}/` : '';
    const inside = Map.groupBy(known.filter((one) => one.area === area && one.file.startsWith(prefix)), (one) => one.file.slice(prefix.length).split('/')[0] ?? '');
    const folders: FolderRow[] = [];
    const goesOf = this.#library.goesOf();
    const files: Found[] = [];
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
          const total = mine.length ? this.#sum(mine, goesOf) : null;
          const modified = total?.modified || (fs.statSync(path.join(here, name), { throwIfNoEntry: false })?.mtimeMs ?? 0);
          const empty = !total && counted && !packages && read(path.join(here, name))?.length === 0;
          folders.push({ type: packages ? 'packages' : 'folder', name, place: { projectId, sessionId, area, folder: ref.file }, running: false, pictures: [], goes: null, files: empty ? 0 : null, bytes: empty ? 0 : null, ...total, modified });
        } else if (found) files.push(found);
      }
    }
    if (real === null && folder) throw new Error('That folder is no longer there.');
    return { path: real, folders, files: this.#library.dated(files) };
  }

  /** `few`: those of them that say when the first one goes, where that is known. */
  #sum(files: Found[], goesOf = this.#library.goesOf(), few = files): Pick<FolderRow, 'files' | 'bytes' | 'modified' | 'goes' | 'pictures'> {
    let [bytes, modified] = [0, 0];
    const pictures: Found[] = [];
    for (const one of files) {
      bytes += one.bytes;
      if (one.modified > modified) modified = one.modified;
      if (one.look === 'image' && one.bytes > 0) pictures.push(one);
    }
    const newest = pictures.sort((a, b) => b.modified - a.modified).slice(0, PICTURES);
    return { files: countFiles(files), bytes, modified, goes: this.#library.firstOf(few, goesOf), pictures: newest.map((one) => ({ path: one.path, modified: one.modified })) };
  }

  #read(ref: FileRef, full: string): Found | null;
  #read(ref: FileRef, full: string, orFolder: true): Found | 'folder' | null;
  #read(ref: FileRef, full: string, orFolder = false): Found | 'folder' | null {
    try {
      let stat = fs.lstatSync(full);
      const used = lastUsed(stat); // Of a link itself: what is behind it is not in the temp folder.
      let link: string | null = null;
      if (stat.isSymbolicLink()) {
        // Links between Claude Code's own folders are followed, as for the work of an agent. Any other is only shown.
        const real = allowed(full, this.#roots);
        if (real) stat = fs.statSync(real);
        else link = fs.readlinkSync(full);
      }
      if (stat.isDirectory()) return orFolder ? 'folder' : { ...this.#about(ref, full), bytes: 0, modified: stat.mtimeMs, used, look: 'binary', bundle: { files: 0 }, link };
      if (link === null && !stat.isFile()) return null; // A socket, a pipe or a device.
      return { ...this.#about(ref, full), bytes: link === null ? stat.size : 0, modified: stat.mtimeMs, used, look: link === null ? lookOf(ref.file) : 'binary', bundle: null, link };
    } catch {
      return null; // Deleted while we were looking: Claude Code may be running.
    }
  }

  #about({ projectId, sessionId, area, file }: FileRef, full: string): Pick<Found, 'kind' | 'projectId' | 'sessionId' | 'area' | 'file' | 'path' | 'title'> {
    return { kind: 'file', projectId, sessionId, area, file, path: full, title: this.#library.titleOf(projectId, sessionId, area, file) };
  }
}

/** What is known of a folder from the names in it. */
const onlyCounted = (files: number, used: number): Pick<FolderRow, 'files' | 'bytes' | 'modified' | 'goes' | 'pictures'> => ({ files, bytes: null, modified: used, goes: null, pictures: [] });

/** Whether a file may be read as text: not where a link leads out, and never sign-in data. */
export const mayRead = (file: ScratchFile): boolean => !file.bundle && file.link === null && !isSecret(file.path);

function read(folder: string): fs.Dirent[] | null {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((one) => !isUnfinished(one.name));
  } catch {
    return null;
  }
}

const isBelow = (file: Found, { sessionId, area, folder }: Place): boolean =>
  (sessionId === null || file.sessionId === sessionId) && ((area === 'scratchpad' && !folder) || (file.area === area && (!folder || file.file.startsWith(`${folder}/`))));
