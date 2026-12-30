import { untrack } from 'svelte';
import { store } from '../store.svelte.ts';

const KEPT = 24;
/** Older than this, a skeleton says more than the page before. */
const PATIENCE = 250;
/** The last answers, so that Back shows a place at once. */
const answers = new Map<string, unknown>();

export interface Question<T> {
  /** Another key is another question, and the old answer goes. */
  key: string;
  /** Milliseconds between two looks. */
  every: number;
  /** `before`: the last answer. Null when that still holds. */
  get: (before: T | null) => Promise<T | null>;
}

const LONGEST_PAUSE = 10_000;

/** Asks the disk again and again while the window is looked at, and changes only when the answer did. */
export class Live<T> {
  value = $state.raw<T | null>(null);
  error = $state.raw<Error | null>(null);
  /** The question that `value` answers. */
  key = $state.raw('');

  constructor(ask: () => Question<T> | null, same: (a: T, b: T) => boolean) {
    $effect(() => {
      const question = ask();
      // At once when there are other files than before, so that all numbers on screen agree.
      void [store.round, store.mark];
      if (question) return untrack(() => this.#follow(question, same));
    });
  }

  #follow({ key, every, get }: Question<T>, same: (a: T, b: T) => boolean): () => void {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let late: ReturnType<typeof setTimeout> | undefined;
    if (this.key !== key) {
      // Just after this effect, so that others see the page as it then is.
      if (answers.has(key)) queueMicrotask(() => over || this.#show(key, answers.get(key) as T));
      else late = setTimeout(() => ([this.value, this.error] = [null, null]), PATIENCE);
    }
    const again = (wait: number): void => {
      timer = setTimeout(() => (document.hidden ? again(1000) : void look()), wait);
    };
    const look = async (): Promise<void> => {
      const began = performance.now();
      try {
        const before = (answers.get(key) as T | undefined) ?? null;
        const value = (await get(before)) ?? before;
        if (over) return;
        if (value !== null && (this.key !== key || this.value === null || !same(this.value, value))) this.#show(key, value);
      } catch (error) {
        if (over) return;
        answers.delete(key);
        [this.key, this.value, this.error] = [key, null, error as Error];
      }
      clearTimeout(late);
      // A folder that takes long to read is read less often.
      again(Math.min(LONGEST_PAUSE, every + 4 * (performance.now() - began)));
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
      clearTimeout(late);
    };
  }

  #show(key: string, value: T): void {
    [this.key, this.value, this.error] = [key, value, null];
    answers.delete(key);
    answers.set(key, value);
    for (const old of answers.keys()) if (answers.size > KEPT) answers.delete(old);
  }
}
