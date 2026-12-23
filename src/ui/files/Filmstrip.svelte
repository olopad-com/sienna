<script lang="ts">
  import type { ScratchFile } from '../../core/types.ts';
  import { baseName } from '../words.ts';
  import Tile from './Tile.svelte';

  /** The pictures before and after. Only those in sight are there. */
  let { files, at, go }: { files: ScratchFile[]; at: number; go: (to: number) => void } = $props();
  const PITCH = 74;
  const MARGIN = 6;

  let strip: HTMLElement | undefined = $state();
  let width = $state(0);
  let left = $state(0);
  const from = $derived(Math.max(0, Math.floor(left / PITCH) - MARGIN));
  const shown = $derived(files.slice(from, Math.ceil((left + width) / PITCH) + MARGIN));

  let came = false;
  $effect(() => {
    const to = at * PITCH + PITCH / 2 - width / 2;
    if (!strip || !width) return;
    // A long way is not run through.
    const near = came && Math.abs(strip.scrollLeft - to) < width && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    came = true;
    strip.scrollTo({ left: to, behavior: near ? 'smooth' : 'instant' });
  });

  function choose(to: number, event: MouseEvent): void {
    go(to);
    // With the mouse, the arrow keys are for the picture again.
    if (event.detail) (event.currentTarget as HTMLElement).blur();
  }
</script>

<div class="strip" role="group" aria-label="All of them" bind:this={strip} bind:clientWidth={width} onscroll={() => (left = strip?.scrollLeft ?? 0)}>
  <div class="all" style:width="{files.length * PITCH - 6}px">
    {#each shown as file, i (file.path)}
      {const place = $derived(from + i)}
      <button style:left="{place * PITCH}px" tabindex={place === at ? 0 : -1} aria-current={place === at || undefined} aria-label={baseName(file.file)} title={baseName(file.file)} onclick={(event) => choose(place, event)}><Tile {file} small /></button>
    {/each}
  </div>
</div>

<style>
  .strip { flex: none; height: 74px; padding: 0 16px; overflow: auto hidden; scrollbar-width: none; background: var(--ground); }
  .all { position: relative; height: 100%; margin: 0 auto; }
  button { position: absolute; top: 12px; width: 68px; height: 48px; border-radius: 4px; opacity: 0.55; transition: opacity 0.16s var(--ease); }
  button:hover { opacity: 0.85; }
  button[aria-current='true'] { opacity: 1; outline: 2px solid var(--accent); outline-offset: 2px; }
  button:focus-visible { opacity: 1; outline: 2px solid var(--accent-hover); outline-offset: 3px; }
</style>
