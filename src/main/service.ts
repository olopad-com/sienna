/** The process that reads and changes Claude Code's files. */
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { backup, backupSizes, previewRestore, restore } from '../core/backup.ts';
import { Browser, mayRead } from '../core/browse.ts';
import { carry, planCarry, removeItem } from '../core/carry.ts';
import { walk, writeWhole } from '../core/files.ts';
import { inWords } from '../core/in-words.ts';
import { Journal, SINCE } from '../core/journal.ts';
import { ClaudeLibrary, splitFrontmatter, type Found } from '../core/library.ts';
import { follow, readText } from '../core/read-text.ts';
import { isInside } from '../core/paths.ts';
import { Search } from '../core/search.ts';
import { listChanges, recover, undoChange } from '../core/undo.ts';
import { toMarkdown } from '../core/transcript.ts';
import type { Progress, Recovered } from '../core/types.ts';
import type { Answer, Events, Left, Marked, Service } from '../shared/api.ts';
import { countFiles, countSorts, type Measured } from '../shared/sorts.ts';

const MOST_FILES = 3000;
/** The list of everything shows no more of one kind. */
const FEW = 20;
const isPicture = (one: Found): boolean => one.look === 'image' && one.bytes > 0;
const leftBehind = (files: Found[], dated = library.dater()): Record<string, Left> =>
  Object.fromEntries([...Map.groupBy(files.filter((one) => one.sessionId), (one) => one.sessionId!)].map(([id, some]) => {
    const pictures = some.filter(isPicture);
    return [id, { sorts: countSorts(some), pictures: pictures.slice(0, 4).map(dated), images: pictures.length }];
  }));
const port = process.parentPort;
const [, , dataFolder = '', version = ''] = process.argv;

const library = new ClaudeLibrary();
const journal = new Journal(dataFolder);
const search = new Search(library);
const browser = new Browser(library);

const tell = <K extends keyof Events>(event: K, value: Events[K]): void => port.postMessage({ event, value });
let lastTold = 0;
const report = (progress: Progress): void => {
  if (progress.done < progress.total && Date.now() - lastTold < 80) return;
  lastTold = Date.now();
  tell('progress', progress);
};

/** One change at a time: two at once could step on each other's files. */
let queue: Promise<unknown> = Promise.resolve();
const alone = <T>(work: () => Promise<T>): Promise<T> => {
  const mine = queue.then(work, work);
  queue = mine.catch(() => undefined);
  return mine;
};

const changed = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } finally {
    const counted = library.projects.some((one) => one.files !== null);
    library.forget();
    await library.scan();
    // The menu goes on saying how much every project has, also those that are not open.
    if (counted) for (const { id } of library.projects) await library.files(id);
  }
};

/** Before anything else, put back what was cut off when Sienna or the computer stopped. */
let recovered: Recovered[] = [];
const ready = alone(async () => {
  // Until Claude Code runs there, nothing else says which folder a project was filed under.
  for (const folder of await journal.folders()) library.remember(folder);
  recovered = await recover(library, journal);
}).catch(() => undefined);

let preparing: Promise<void> | null = null;
let tells = false;
/** Reads conversations for searching, in the background and again when there are new ones. */
const prepare = (aloud = true): Promise<void> => {
  tells ||= aloud;
  return (preparing ??= search
    .prepare((done, total) => {
      if (tells && (done === total || done % 5 === 0)) tell('indexed', { done, total });
    })
    .finally(() => {
      [preparing, tells] = [null, false];
    }));
};

/** How much every project has, as far as it is counted. `open`: the one that is looked at. `every`: all of them are. */
const measureAll = async (open?: string, every = false): Promise<Record<string, Measured>> => {
  const found: Record<string, Measured> = {};
  for (const { id, files } of library.projects) if (files !== null) found[id] = await library.measured(id, !every && id !== open);
  return found;
};

const ifNew = <T extends object>(answer: T, mark: string | undefined): Marked<T> | null => {
  const now = createHash('sha1').update(JSON.stringify(answer)).digest('base64');
  return now === mark ? null : { ...answer, mark: now };
};

const api: Service = {
  async scan(back) {
    await ready;
    if (back) library.searchAgain();
    return library.scan();
  },
  async recovered() {
    await ready;
    return recovered.splice(0);
  },
  async browse(projectId, count = false) {
    const ids = projectId === undefined ? library.projects.map((one) => one.id) : [projectId];
    if (count) {
      for (const id of ids) await library.files(id, { among: id !== projectId });
      // The few lines that came since are read at once, for this answer. A whole conversation takes longer, and is told of when it is read.
      const whole = library.unread().some((one) => one.prompts === null);
      const read = prepare(whole);
      if (!whole) await read;
    }
    const mine = async (id: string): Promise<Found[]> => [...library.filesNow(id), ...(await library.beside(id, id !== projectId))];
    const measured = await measureAll(projectId);
    const counted = ids.every((id) => library.project(id).files !== null);
    const files = counted ? (await Promise.all(ids.map(mine))).flat().sort((a, b) => b.modified - a.modified) : [];
    const pictures = files.filter(isPicture);
    // The few files that say when the first one goes, and where they are.
    const few = projectId === undefined || !counted ? [] : [...library.firstToGo(projectId), ...(await library.beside(projectId))];
    const goesOf = library.goesOf();
    const going = new Set(few.length ? library.conversations().filter((one) => one.goes !== null).map((one) => one.sessionId) : []);
    return {
      // A project's own list of notes comes first; thirty of them in a row would hide everything else.
      notes: library.notes(projectId).toSorted((a, b) => (Number(b.type === 'index') - Number(a.type === 'index')) * (projectId === undefined ? -1 : 1) || b.modified - a.modified),
      conversations: library.conversations(projectId), files: library.dated(files.filter((one) => !one.bundle).slice(0, FEW)), pictures: library.dated(pictures.slice(0, MOST_FILES)), images: pictures.length, left: leftBehind(files), counted, projects: [...library.projects], measured,
      goes: library.firstOf(few, goesOf), goWith: { talk: few.some((one) => going.has(one.sessionId)), alone: few.some((one) => one.area === 'results' && goesOf(one) !== null) }, temp: library.at.tempRoots.filter((root) => few.some((one) => isInside(one.path, root))),
    };
  },
  tally: (projectId) => library.measured(projectId, true),
  async measured(projectId, every = false) {
    for (const { id } of library.projects) await library.files(id, { among: id !== projectId, every });
    return measureAll(projectId, every);
  },
  search(text, projectId) {
    void prepare();
    return search.run(text, projectId);
  },
  async note(projectId, file) {
    const note = library.notes(projectId).find((one) => one.file === file);
    if (!note) throw new Error('That note is no longer there.');
    const source = await fsp.readFile(note.path, 'utf8');
    return { note, body: splitFrontmatter(source).body, source };
  },
  transcript: (...args) => library.transcript(...args),
  asks: (projectId, sessionId) => library.asks(projectId, sessionId),
  folder: (place) => browser.folder(place),
  async below(place, what, filter, mark, sight = []) {
    library.watch(sight);
    return ifNew(await browser.below(place, what, filter), mark);
  },
  sizes: (paths) => browser.sizes(paths),
  weights: (place) => browser.weights(place),
  file: async (ref) => browser.file(ref),
  async text(ref, from, encoding) {
    const file = browser.file(ref);
    return mayRead(file) ? readText(file.path, from, encoding) : null;
  },
  async follow(ref, known, only) {
    let file;
    try {
      file = browser.file(ref);
    } catch {
      return { state: 'gone' };
    }
    return mayRead(file) ? follow(file.path, known, only) : { state: 'new' };
  },
  async sessionFiles(projectId, sessionId, mark) {
    const files = await library.filesOf(projectId, sessionId);
    return ifNew({ files: library.dated(files), all: countFiles([...files, ...(await library.besideOf(projectId, sessionId))]) }, mark);
  },
  suggest: (projectId) => library.suggest(projectId),
  planCarry: (request) => planCarry(library, request),
  carry: (request) => alone(() => changed(() => carry(library, journal, request, report))),
  remove: (projectId, item) => alone(() => changed(() => removeItem(library, journal, projectId, item))),
  backupSizes: (options) => backupSizes(library, options),
  backup: (options, to) => alone(async () => {
    await library.scan(); // A conversation that began a moment ago belongs in it, too.
    return backup(library, options, to, `Sienna ${version}`, report);
  }),
  previewRestore: (file) => previewRestore(library, file),
  restore: (request) => alone(() => changed(() => restore(library, journal, request, report))),
  async activity() {
    const list = await listChanges(library, journal);
    return Promise.all(list.map(async (one) => {
      const { files } = await walk(path.join(journal.folder, one.id, 'saved'));
      return { ...one, bytes: files.reduce((sum, { bytes }) => sum + bytes, 0), newer: files.filter(({ file }) => file.startsWith(SINCE)).length };
    }));
  },
  undo: (id) => alone(() => changed(() => undoChange(library, journal, id))),
  forget: (id) => alone(() => journal.forget(id)),
  async exportConversation(projectId, sessionId, to) {
    const { conversation, messages } = await library.transcript(projectId, sessionId, 0);
    await writeWhole(to, toMarkdown(conversation.title, messages));
  },
};

port.on('message', ({ data }: { data: { id: number; method: string; args: unknown[] } }) => {
  const work = Object.hasOwn(api, data.method) ? (api[data.method as keyof Service] as (...args: unknown[]) => Promise<unknown>) : null;
  const answer = (value: Answer): void => port.postMessage({ id: data.id, ...value });
  Promise.resolve()
    .then(() => {
      if (!work) throw new Error(`Unknown request: ${data.method}`);
      return work(...data.args);
    })
    .then((value) => answer({ ok: true, value }), (error: unknown) => answer({ ok: false, error: inWords(error) }));
});
