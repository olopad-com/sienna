<script lang="ts">
  import Files from '@lucide/svelte/icons/files';
  import type { ScratchFile } from '../../core/types.ts';
  import { count } from '../../shared/format.ts';
  import { fileKind } from '../kinds.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import { factsOf, groundOf, thumb } from '../thumbs.ts';
  import { baseName } from '../words.ts';

  /** What a conversation left in its scratchpad: its pictures at a glance, the rest by name. */
  let { files, all, projectId, sessionId }: { files: ScratchFile[]; /** How many there are where the last button leads. */ all: number; projectId: string; sessionId: string } = $props();
  const WIDTH = 92;
  const GAP = 8;
  let width = $state(0);
  const pictures = $derived(files.filter((one) => one.look === 'image' && !one.bundle && factsOf(one) !== 'broken'));
  const others = $derived(files.filter((one) => one.look !== 'image' && !one.bundle));
  const fit = $derived(Math.max(1, Math.floor((width + GAP) / (WIDTH + GAP))));
  const shown = $derived(pictures.length > fit ? fit - 1 : pictures.length);
  const chips = $derived(others.slice(0, width > 520 ? 4 : 2));
  const browse = (show: 'gallery' | 'folders'): void => store.browse({ place: { projectId, sessionId, area: 'scratchpad', folder: '' }, show, only: null });
</script>

<section aria-label="Files of this conversation" bind:clientWidth={width}>
  {#if pictures.length}
    <div class="strip">
      {#each pictures.slice(0, shown) as one, i (one.path)}
        <button class="picture" title={one.file} aria-label="Open {baseName(one.file)}" onclick={() => (store.viewer = { files: pictures, at: i })}><img alt="" class={groundOf(one)} {@attach thumb(one.path, one.modified)} /></button>
      {/each}
      {#if pictures.length > shown}<button class="picture rest" aria-label="All {pictures.length} pictures" onclick={() => browse('gallery')}>+{(pictures.length - shown).toLocaleString('en')}</button>{/if}
    </div>
  {/if}
  <div class="chips">
    {#each chips as one (one.path)}
      {const kind = $derived(fileKind(one))}
      <button class="chip k-{kind.tone}" title="{one.file}, {kind.word}" onclick={() => store.open(viewOf(one))}><span class="tone"><kind.icon size={16} /></span><span class="one-line">{one.title ?? baseName(one.file)}</span></button>
    {/each}
    <button class="chip all" onclick={() => browse('folders')}><Files size={16} />{all === 1 ? 'Show in its folder' : `All ${count(all, 'file')}`}</button>
  </div>
</section>

<style>
  section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .strip { display: flex; gap: 8px; min-height: 62px; }
  .picture { flex: 0 1 132px; min-width: 0; height: 62px; border-radius: 8px; overflow: hidden; background: var(--well); }
  .picture:hover { box-shadow: 0 0 0 2px var(--rule); }
  img { display: block; width: 100%; height: 100%; object-fit: cover; background: var(--under, none); }
  img:not([src]) { visibility: hidden; }
  .rest { flex: 0 0 62px; text-align: center; font-weight: 600; color: var(--soft); background: var(--raised); }
  .rest:hover { color: var(--ink); background: var(--hover); box-shadow: none; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { display: inline-flex; align-items: center; gap: 7px; max-width: 220px; min-height: 32px; padding: 0 11px 0 9px; border-radius: 8px; background: var(--raised); color: var(--soft); font-size: 14px; font-weight: 500; }
  .chip:hover { background: var(--hover); color: var(--ink); }
  .chip .tone { display: grid; }
  .all { background: none; font-weight: 600; }
</style>
