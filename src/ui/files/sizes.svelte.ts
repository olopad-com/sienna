import { untrack } from 'svelte';
import type { ScratchFile } from '../../core/types.ts';
import { service } from '../api.svelte.ts';
import { making } from '../thumbs.ts';
import type { Size } from './zoom.ts';

/** About what a window shows. */
const FIRST = 80;
const PATIENCE = 500;
/** So many in one go: whoever scrolls on waits for no more than these. */
const BATCH = 48;
/** All others are laid out no more often than this. */
const PAUSE = 400;

/** Kept while Sienna runs. A picture that is drawn again counts as another one. */
const known = new Map<string, Size | null>();
/** Goes up with everything that becomes known. */
let round = $state(0);
const sized = new WeakMap<ScratchFile, ScratchFile>();
const keyOf = ({ path, modified }: ScratchFile): string => `${modified} ${path}`;
const isUnknown = (file: ScratchFile): boolean => file.look === 'image' && !known.has(keyOf(file));
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function measure(files: ScratchFile[]): Promise<Map<string, Size | null>> {
  const found = files.length ? await service.sizes(files.map((one) => one.path)) : [];
  return new Map(files.map((one, i) => [keyOf(one), found[i] ?? null]));
}
function learn(found: Map<string, Size | null>): void {
  for (const [key, size] of found) known.set(key, size);
  if (found.size) round++;
}

/** For a list that is about to be shown, so that its first pictures are in their place from the start. It is not kept back for long. */
export const measureFirst = (files: ScratchFile[]): Promise<void> =>
  Promise.race([measure(files.slice(0, FIRST).filter(isUnknown)).then(learn, () => undefined), wait(PATIENCE)]);

/** For the viewer: a drawing has no pixels of its own, only what it says about itself. Null when no gallery has told of it. */
export async function sizeOf(file: ScratchFile): Promise<Size | null> {
  if (file.size) return file.size;
  if (isUnknown(file)) learn(new Map([...(await measure([file]).catch(() => new Map<string, Size | null>()))].filter(([, size]) => size)));
  return known.get(keyOf(file)) ?? null;
}

export interface InSight {
  /** In the order they are shown. */
  files: ScratchFile[];
  /** Those in sight and near it: from this one up to, but not with, that one. */
  from: number;
  to: number;
  /** Where the group of the first one begins. What lies between decides where it is. */
  group: number;
}

/**
 * How large the pictures of a gallery are. Every one has to be opened for it, which
 * can take long, so nothing waits for all of them: those in sight come first, the
 * others when no small pictures have to be made, and nobody sees anything move.
 */
export class Sizes {
  #running = false;
  #over = false;

  constructor(look: () => InSight) {
    $effect(() => {
      look();
      untrack(() => void this.#run(look));
    });
    $effect(() => () => void (this.#over = true));
  }

  /** The same files with what is known by now. */
  of(files: ScratchFile[]): ScratchFile[] {
    void round;
    return files.map((file) => {
      const size = file.look === 'image' ? known.get(keyOf(file)) : undefined;
      if (size === undefined) return file;
      const one = sized.get(file) ?? { ...file, size };
      sized.set(file, one);
      return one;
    });
  }

  async #run(look: () => InSight): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    /** Measured, but the list is not laid out by them yet. */
    const held = new Map<string, Size | null>();
    let shown = performance.now();
    const isNew = (one: ScratchFile): boolean => isUnknown(one) && !held.has(keyOf(one));
    try {
      while (!this.#over) {
        const { files, from, to, group } = untrack(look);
        if (files.slice(from, to).some(isUnknown)) {
          // With what is around them: in rows of another length, those come into sight. When the group begins not far above, from there.
          const seen = files.slice(from - group <= 3 * BATCH ? group : from - BATCH, to + BATCH).filter(isUnknown);
          const found = await measure(seen.filter(isNew));
          learn(new Map(seen.map(keyOf).map((key) => [key, found.get(key) ?? held.get(key) ?? null])));
          continue;
        }
        if (making()) {
          await wait(50);
          continue;
        }
        // The rows above in the same group move what is in sight. They come all together, so that it moves once.
        const above = files.slice(group, from).filter(isNew);
        const next = (above.length ? above : [...files.slice(to), ...files.slice(0, group)].filter(isNew)).slice(0, BATCH);
        for (const [key, size] of await measure(next)) held.set(key, size);
        if (held.size && above.length <= BATCH && (!next.length || performance.now() - shown > PAUSE)) {
          learn(held);
          held.clear();
          shown = performance.now();
        }
        if (!next.length) return;
      }
    } catch {
      // The process that reads the disk stopped. With the next look at the disk this goes on.
    } finally {
      this.#running = false;
    }
  }
}
