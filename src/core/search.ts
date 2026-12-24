/** One field over notes, conversations and file names. */
import fsp from 'node:fs/promises';
import { splitFrontmatter, type ClaudeLibrary } from './library.ts';
import { recordAt } from './transcript.ts';
import type { Hit, Item, Note, SearchResult } from './types.ts';

const BEFORE = 34;
const AFTER = 140;

interface Query {
  words: RegExp[];
  phrase: RegExp;
}

function prepare(text: string): Query | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { words: words.map((word) => new RegExp(escape(word), 'iu')), phrase: new RegExp(words.map(escape).join('\\s+'), 'giu') };
}

/** Every word has to be there; the words side by side count for more. */
function match(query: Query, title: string, body: string): { score: number; at: number; length: number; count: number } | null {
  if (!query.words.every((word) => word.test(title) || word.test(body))) return null;
  const inTitle = query.words.filter((word) => word.test(title)).length / query.words.length;
  const phrases = [...body.matchAll(query.phrase)];
  const first = phrases[0] ?? query.words.map((word) => word.exec(body)).find((found) => found) ?? null;
  const phraseInTitle = title.search(query.phrase) >= 0;
  return {
    score: (phraseInTitle ? 8 : 0) + inTitle * 4 + (phrases.length ? 2 : 0) + Math.min(1, phrases.length / 20),
    at: first?.index ?? -1, length: first?.[0].length ?? 0, count: phrases.length || 1,
  };
}

function toHit(item: Item, body: string, found: { at: number; length: number; count: number }, message: number | null = null): Hit {
  if (found.at < 0) return { item, before: '', match: '', after: '', count: found.count, message };
  // Markdown's own signs mean nothing in half a sentence.
  const clean = (text: string): string => text.replace(/\*\*|`+|^#+ |\u0000|\]\([^)\s]*\)?/gm, '').replace(/(\s*\|[\s|:-]*)+/g, '  ').replace(/(^|\s)(?:[-*] )?\[\[?(?=\S)/g, '$1').replace(/([\p{L}\p{N})])[ \t]*\n\s*/gu, '$1. ').replace(/\s+/g, ' ');
  let start = Math.max(0, found.at - BEFORE);
  if (start > 0) start = Math.max(start, body.slice(start, found.at).search(/\s/) + start + 1);
  const end = found.at + found.length;
  return {
    item, count: found.count, message,
    before: (start > 0 ? '…' : '') + clean(body.slice(start, found.at)).trimStart(),
    match: clean(body.slice(found.at, end)),
    after: clean(body.slice(end, end + AFTER)),
  };
}

export class Search {
  readonly #library: ClaudeLibrary;
  #texts = new Map<string, { modified: number; bytes: number; text: string }>();

  constructor(library: ClaudeLibrary) {
    this.#library = library;
  }

  /** Reads what is new in every conversation, newest first, so that searching is instant. Silent when nothing is new. */
  async prepare(progress: (done: number, total: number) => void): Promise<void> {
    const all = this.#library.unread();
    let done = 0;
    const next = all[Symbol.iterator]();
    const reader = async (): Promise<void> => {
      for (let one = next.next(); !one.done; one = next.next()) {
        await this.#library.index(one.value.projectId, one.value.sessionId).catch(() => undefined);
        progress(++done, all.length);
      }
    };
    await Promise.all([reader(), reader()]);
  }

  async run(text: string, projectId?: string): Promise<SearchResult> {
    const query = prepare(text);
    const result: SearchResult = {
      query: text, notes: [], conversations: [], files: [], totals: { note: 0, conversation: 0, file: 0 }, byProject: {}, indexed: { done: 0, total: 0 },
    };
    if (!query) return result;
    const scored: Record<'notes' | 'conversations' | 'files', { score: number; time: number; hit: Hit }[]> = { notes: [], conversations: [], files: [] };

    const notes = this.#library.notes();
    const texts = await Promise.all(notes.map((note) => this.#noteText(note)));
    for (const [i, note] of notes.entries()) {
      const body = texts[i] ?? '';
      const found = match(query, `${note.title} ${note.file}`, body);
      if (found) scored.notes.push({ score: found.score - (note.type === 'index' ? 6 : 0), time: note.modified, hit: toHit(note, body, found) });
    }
    for (const conversation of this.#library.conversations()) {
      const index = this.#library.indexNow(conversation.projectId, conversation.sessionId);
      result.indexed.total++;
      if (index.size) result.indexed.done++;
      const found = match(query, conversation.title, index.text);
      if (found) scored.conversations.push({ score: found.score, time: conversation.modified, hit: toHit(conversation, index.text, found, found.at < 0 ? null : recordAt(index, found.at)) });
    }
    const dated = this.#library.dater();
    for (const project of this.#library.projects) {
      for (const file of [...this.#library.filesNow(project.id), ...(await this.#library.beside(project.id, true))]) {
        const name = file.title ?? file.file.slice(file.file.lastIndexOf('/') + 1);
        if (query.words.every((word) => word.test(file.file) || word.test(name))) {
          scored.files.push({ score: query.words.every((word) => word.test(name)) ? 1 : 0, time: file.modified, hit: { item: dated(file), before: '', match: '', after: '', count: 1, message: null } });
        }
      }
    }

    const count = (kind: keyof typeof scored, name: 'note' | 'conversation' | 'file'): void => {
      const list = scored[kind];
      for (const { hit } of list) result.byProject[hit.item.projectId] = (result.byProject[hit.item.projectId] ?? 0) + 1;
      const mine = projectId === undefined ? list : list.filter((one) => one.hit.item.projectId === projectId);
      result.totals[name] = mine.length;
      result[kind] = mine.sort((a, b) => b.score - a.score || b.time - a.time).slice(0, 200).map((one) => one.hit);
    };
    count('notes', 'note');
    count('conversations', 'conversation');
    count('files', 'file');
    return result;
  }

  async #noteText(note: Note): Promise<string> {
    const before = this.#texts.get(note.path);
    if (before?.modified === note.modified && before.bytes === note.bytes) return before.text;
    const source = await fsp.readFile(note.path, 'utf8').catch(() => null);
    const { fields, body } = splitFrontmatter(source ?? '');
    const text = `${fields.description ?? ''}\n${body}`.trimStart();
    if (source !== null) this.#texts.set(note.path, { modified: note.modified, bytes: note.bytes, text });
    return text;
  }
}
