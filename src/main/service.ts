/** The process that reads and changes Claude Code's files. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { backup, backupSizes, previewRestore, restore } from '../core/backup.ts';
import { carry, planCarry, removeItem } from '../core/carry.ts';
import { walk, writeWhole } from '../core/files.ts';
import { Journal, SINCE } from '../core/journal.ts';
import { ClaudeLibrary, splitFrontmatter } from '../core/library.ts';
import { Search } from '../core/search.ts';
import { listChanges, recover, undoChange } from '../core/undo.ts';
import { toMarkdown } from '../core/transcript.ts';
import type { Progress, Recovered, ScratchFile } from '../core/types.ts';
import type { Answer, Events, Service } from '../shared/api.ts';

const LONGEST_TEXT = 1_500_000;
const MOST_FILES = 3000;
const port = process.parentPort;
const [, , dataFolder = '', version = ''] = process.argv;

const library = new ClaudeLibrary();
const journal = new Journal(dataFolder);
const search = new Search(library);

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
    library.forget();
    await library.scan();
  }
};

/** Before anything else, put back what was cut off when Sienna or the computer stopped. */
let recovered: Recovered[] = [];
const ready = alone(async () => {
  recovered = await recover(library, journal);
}).catch(() => undefined);

let preparing: Promise<void> | null = null;
/** Reads conversations for searching, in the background and again when there are new ones. */
const prepare = (): void => {
  preparing ??= search
    .prepare((done, total) => {
      if (done === total || done % 5 === 0) tell('indexed', { done, total });
    })
    .finally(() => (preparing = null));
};

const scratchFile = async (projectId: string, sessionId: string, name: string): Promise<ScratchFile> => {
  const file = (await library.files(projectId)).find((one) => one.sessionId === sessionId && one.file === name);
  if (!file) throw new Error('That file is no longer there.');
  return file;
};

const api: Service = {
  async scan() {
    await ready;
    return library.scan();
  },
  async recovered() {
    await ready;
    return recovered.splice(0);
  },
  async browse(projectId, count = false) {
    const ids = projectId === undefined ? library.projects.map((one) => one.id) : [projectId];
    if (count) {
      for (const id of ids) await library.files(id);
      prepare();
    }
    const files = ids.flatMap((id) => library.filesNow(id)).sort((a, b) => b.modified - a.modified);
    const counted = ids.every((id) => library.project(id).files !== null);
    return {
      // A project's own list of notes comes first; thirty of them in a row would hide everything else.
      notes: library.notes(projectId).toSorted((a, b) => (Number(b.type === 'index') - Number(a.type === 'index')) * (projectId === undefined ? -1 : 1) || b.modified - a.modified),
      conversations: library.conversations(projectId), files: files.slice(0, MOST_FILES), filesTotal: counted ? files.length : null, projects: [...library.projects],
    };
  },
  search(text, projectId) {
    prepare();
    return search.run(text, projectId);
  },
  async note(projectId, file) {
    const note = library.notes(projectId).find((one) => one.file === file);
    if (!note) throw new Error('That note is no longer there.');
    return { note, body: splitFrontmatter(await fsp.readFile(note.path, 'utf8')).body };
  },
  transcript: (...args) => library.transcript(...args),
  async file(projectId, sessionId, name) {
    const file = await scratchFile(projectId, sessionId, name);
    if (file.bundle || file.look === 'image' || file.look === 'pdf') return { file, text: null, cut: false };
    const handle = await fsp.open(file.path);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(LONGEST_TEXT, (await handle.stat()).size)), 0);
      const content = buffer.subarray(0, bytesRead);
      if (content.subarray(0, 8000).includes(0)) return { file: { ...file, look: 'binary' }, text: null, cut: false };
      return { file: file.look === 'binary' ? { ...file, look: 'text' } : file, text: content.toString('utf8'), cut: file.bytes > LONGEST_TEXT };
    } finally {
      await handle.close();
    }
  },
  sessionFiles: async (projectId, sessionId) => (await library.files(projectId)).filter((one) => one.sessionId === sessionId),
  suggest: (projectId) => library.suggest(projectId),
  planCarry: (request) => planCarry(library, request),
  carry: (request) => alone(() => changed(() => carry(library, journal, request))),
  remove: (projectId, item) => alone(() => changed(() => removeItem(library, journal, projectId, item))),
  backupSizes: (options) => backupSizes(library, options),
  backup: (options, to) => alone(() => backup(library, options, to, `Sienna ${version}`, report)),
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
    .then((value) => answer({ ok: true, value }), (error: Error) => answer({ ok: false, error: error.message }));
});
