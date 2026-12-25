import { SvelteMap } from 'svelte/reactivity';
import { fileUrl } from './api.svelte.ts';
import { behindOf, SAMPLE } from './files/behind.ts';

const WIDTH = 480;
const WORKERS = 3;
const KEPT = 1500;
const FILMS = 2;
const PATIENCE = 8000;

/** What is only known once a picture or a video was opened. */
export interface Facts {
  width: number;
  height: number;
  /** How long it lasts, when it does and says so. */
  seconds: number | null;
  /** A see-through picture needs something behind it that it stands out from. */
  behind: 'light' | 'dark' | null;
}
interface Wanted {
  id: number;
  path: string;
  modified: number;
  answer: (url: string | null) => void;
}

const made = new Map<string, string>();
const known = new SvelteMap<string, Facts | 'broken'>();
const waiting: Wanted[] = [];
const working = new Map<number, Wanted>();
let idle: Worker[] | null = null;
let films = 0;
let count = 0;
const keyOf = (path: string, modified: number): string => `${modified} ${path}`;
const isVideo = (path: string): boolean => /\.(mp4|m4v|mov|webm|ogv|mkv|avi|wmv)$/i.test(path);

/** Reactive: undefined until its small version was made, `broken` when it can't be shown. */
export const factsOf = ({ path, modified }: { path: string; modified: number }): Facts | 'broken' | undefined => known.get(keyOf(path, modified));
/** The class that puts something behind a see-through picture it stands out from. */
export const groundOf = (file: { path: string; modified: number }): Facts['behind'] | undefined => {
  const facts = factsOf(file);
  return facts === 'broken' ? null : facts?.behind;
};

/** Whether small pictures are being made right now. */
export const making = (): boolean => idle !== null && idle.length < WORKERS;

function start(): Worker[] {
  return Array.from({ length: WORKERS }, () => {
    const worker = new Worker(new URL('./thumb-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, blob, facts } }: MessageEvent<{ id: number; blob: Blob | null; facts: Facts | null }>) => {
      idle?.push(worker);
      finish(id, blob, facts);
    };
    return worker;
  });
}

function finish(id: number, blob: Blob | null, facts: Facts | null): void {
  const done = working.get(id);
  working.delete(id);
  if (done) {
    const key = keyOf(done.path, done.modified);
    const url = blob && URL.createObjectURL(blob);
    if (url) keep(key, url);
    if (facts) known.set(key, facts);
    done.answer(url);
  }
  next();
}

function keep(key: string, url: string): void {
  made.set(key, url);
  for (const [old, gone] of made) {
    if (made.size <= KEPT) break;
    made.delete(old);
    URL.revokeObjectURL(gone);
  }
}

function next(): void {
  idle ??= start();
  // The last one asked for is the one on screen now.
  for (let i = waiting.length - 1; i >= 0; i--) {
    const one = waiting[i]!;
    const video = isVideo(one.path);
    if (video ? films >= FILMS : !idle.length) continue;
    waiting.splice(i, 1);
    working.set(one.id, one);
    const url = fileUrl(one.path, one.modified);
    if (video) {
      films++;
      void still(url).catch(() => null).then((found) => {
        films--;
        finish(one.id, found?.blob ?? null, found?.facts ?? null);
      });
    } else idle.pop()?.postMessage({ id: one.id, url, width: WIDTH });
  }
}

/** A picture from near the start of a video, and how long it lasts. */
async function still(url: string): Promise<{ blob: Blob; facts: Facts }> {
  const video = document.createElement('video');
  const limit = AbortSignal.timeout(PATIENCE);
  const until = (event: string): Promise<unknown> => new Promise((resolve, reject) => {
    video.addEventListener(event, resolve, { once: true, signal: limit });
    video.addEventListener('error', reject, { once: true, signal: limit });
    limit.addEventListener('abort', reject, { once: true });
  });
  try {
    [video.muted, video.crossOrigin, video.preload] = [true, 'anonymous', 'auto'];
    const ready = until('loadeddata');
    video.src = url;
    await ready;
    if (!Number.isFinite(video.duration)) {
      // Recorded as it happened: the length only shows at the end.
      const ended = until('seeked');
      video.currentTime = 1e7;
      await ended;
    }
    const seconds = Number.isFinite(video.duration) ? video.duration : null;
    const seen = until('seeked');
    video.currentTime = Math.min(1, (seconds ?? 0) / 10);
    await seen;
    const { videoWidth: width, videoHeight: height } = video;
    const canvas = new OffscreenCanvas(Math.min(WIDTH, width), Math.max(1, Math.round((Math.min(WIDTH, width) * height) / width)));
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }), facts: { width, height, seconds, behind: null } };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/** Vector pictures, and those that can't be made smaller, are shown as they are and looked at here. */
export function look(image: HTMLImageElement, path: string, modified: number): void {
  const key = keyOf(path, modified);
  if (known.has(key)) return;
  const behind = behindIn(image);
  // Cut short before anything could be drawn. A drawing may only fade in after this; one that is cut short raises an error.
  if (behind === 'empty' && !/\.svg$/i.test(key)) return void known.set(key, 'broken');
  known.set(key, { width: image.naturalWidth, height: image.naturalHeight, seconds: null, behind: behind === 'empty' ? null : behind });
}
function behindIn(image: HTMLImageElement): Facts['behind'] | 'empty' {
  try {
    const context = new OffscreenCanvas(SAMPLE, SAMPLE).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
    const { data } = context.getImageData(0, 0, SAMPLE, SAMPLE);
    return data.every((one) => one === 0) ? 'empty' : behindOf(data);
  } catch {
    return null; // Not every drawing may be read back. It is shown all the same.
  }
}
/** The same for pictures inside a text or a message, which are no files of their own. */
export const grounds = (node: HTMLElement): (() => void) => {
  const loaded = ({ target }: Event): void => {
    if (target instanceof HTMLImageElement) target.classList.toggle('light', behindIn(target) === 'light');
  };
  // Its words say more than the sign of a torn page.
  const failed = ({ target }: Event): void => {
    if (target instanceof HTMLImageElement) target.replaceWith(Object.assign(document.createElement('span'), { className: 'unseen', textContent: `${target.alt || 'A picture'} (can’t be shown)` }));
  };
  node.addEventListener('load', loaded, true);
  node.addEventListener('error', failed, true);
  return () => {
    node.removeEventListener('load', loaded, true);
    node.removeEventListener('error', failed, true);
  };
};

/** Shows a small version of a picture, or a still of a video, once it scrolls into view. Vector pictures are light enough as they are. */
export const thumb = (path: string, modified: number) => (image: HTMLImageElement): (() => void) => {
  const key = keyOf(path, modified);
  const vector = /\.svg$/i.test(path);
  let mine: Wanted | null = null;
  const show = (url: string | null): void => {
    if (url === null && isVideo(path)) return void known.set(key, 'broken');
    // Whatever can't be made smaller is shown as it is.
    const src = url ?? fileUrl(path, modified);
    if (image.src !== src) image.src = src;
  };
  const failed = (): void => void known.set(key, 'broken');
  const loaded = (): void => {
    if (!image.src.startsWith('blob:')) look(image, path, modified);
  };
  image.addEventListener('error', failed);
  image.addEventListener('load', loaded);
  const drop = (): void => {
    if (mine && waiting.includes(mine)) waiting.splice(waiting.indexOf(mine), 1);
    if (mine) mine.answer = () => undefined;
    mine = null;
  };
  const ready = made.get(key);
  image.crossOrigin = 'anonymous';
  if (ready) show(ready);
  const watch = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting && !mine) {
      const ready = made.get(key);
      if (ready || vector) return show(ready ?? null);
      mine = { id: ++count, path, modified, answer: show };
      waiting.push(mine);
      next();
    } else if (!entry?.isIntersecting && mine && waiting.includes(mine)) drop();
  }, { rootMargin: '400px', scrollMargin: '400px' });
  if (!ready) watch.observe(image);
  return () => {
    watch.disconnect();
    image.removeEventListener('error', failed);
    image.removeEventListener('load', loaded);
    drop();
  };
};
