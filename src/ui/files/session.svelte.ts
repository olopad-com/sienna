import { store } from '../store.svelte.ts';
import type { Sorting } from './names.ts';

export type Pick = 'all' | 'image' | 'video' | 'audio' | 'pdf';
export const [SMALLEST, LARGEST] = [100, 340];
const HEIGHT = 'gallery-height';

/** How someone likes to look at files, kept while Sienna runs; the size of pictures also after that. */
class Session {
  /** Projects and conversations are looked for by date, files by name. */
  sorting = $state<Record<'upper' | 'inside', Sorting>>({ upper: { by: 'changed', down: true }, inside: { by: 'name', down: false } });
  pick = $state<Pick>('all');
  contains = $state('');
  #height = $state(Math.min(LARGEST, Math.max(SMALLEST, Number(localStorage.getItem(HEIGHT)) || 170)));

  get height(): number {
    return this.#height;
  }
  set height(value: number) {
    this.#height = value;
    localStorage.setItem(HEIGHT, String(value));
  }
}
export const session = new Session();

const titles = $derived.by(() => new Map(store.lists?.conversations.map((one) => [one.sessionId, one.title])));
/** What a conversation is called, as far as the lists of this moment say. */
export const titleOf = (sessionId: string): string | undefined => titles.get(sessionId);
