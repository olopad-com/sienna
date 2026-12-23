import { SvelteMap } from 'svelte/reactivity';
import type { ScratchFile } from '../../core/types.ts';
import { fileUrl } from '../api.svelte.ts';

/** Larger ones are not read whole for a drawing. */
const MOST = 12_000_000;
const BARS = 72;

export interface Sound {
  seconds: number | null;
  /** How loud it is, bar after bar, from 0 to 1; null when nobody listened. */
  bars: number[] | null;
}

const heard = new SvelteMap<string, Sound>();
const asked = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();
const keyOf = ({ path, modified }: ScratchFile): string => `${modified} ${path}`;

/** Reactive: undefined until `listen` is done. */
export const soundOf = (file: ScratchFile): Sound | undefined => heard.get(keyOf(file));

/** Hears a sound once, one after the other, to draw it and to say how long it is. */
export function listen(file: ScratchFile): void {
  const key = keyOf(file);
  if (asked.has(key)) return;
  asked.add(key);
  queue = queue.then(async () => {
    const url = fileUrl(file.path, file.modified);
    heard.set(key, await (file.bytes > MOST ? length(url) : draw(url)).catch(() => length(url)).catch(() => ({ seconds: null, bars: null })));
  });
}

async function draw(url: string): Promise<Sound> {
  const answer = await fetch(url);
  // Few samples are enough for a drawing, and take little room.
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await answer.arrayBuffer());
  const samples = sound.getChannelData(0);
  const step = samples.length / BARS;
  const bars = Array.from({ length: BARS }, (_, i) => {
    let sum = 0;
    const [from, to] = [Math.floor(i * step), Math.floor((i + 1) * step)];
    for (let at = from; at < to; at++) sum += samples[at]! ** 2;
    return Math.sqrt(sum / Math.max(1, to - from));
  });
  const loudest = Math.max(...bars, 0.0001);
  return { seconds: sound.duration, bars: bars.map((one) => one / loudest) };
}

function length(url: string): Promise<Sound> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => resolve({ seconds: Number.isFinite(audio.duration) ? audio.duration : null, bars: null });
    audio.onerror = reject;
    audio.src = url;
  });
}
