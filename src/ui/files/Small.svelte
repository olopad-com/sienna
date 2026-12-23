<script lang="ts">
  import Play from '@lucide/svelte/icons/play';
  import type { ScratchFile } from '../../core/types.ts';
  import type { Kind } from '../kinds.ts';
  import Glyph from '../parts/Glyph.svelte';
  import { factsOf, thumb } from '../thumbs.ts';

  /** What stands before a name: the picture itself, or the sign of its kind. */
  let { file, kind, size = 28, now = false }: { file?: ScratchFile; kind: Kind; size?: number; now?: boolean } = $props();
  const facts = $derived(file && factsOf(file));
  const seen = $derived(file !== undefined && (file.look === 'image' || file.look === 'video') && file.bytes > 0 && facts !== 'broken');
</script>

<span class="small-one" style:width="{Math.round(size * 1.43)}px" style:height="{size}px" aria-hidden="true">
  {#if file && seen}
    <img alt="" class={facts === 'broken' ? null : facts?.behind} {@attach thumb(file.path, file.modified)} />
    {#if file.look === 'video'}<span class="play"><Play size={12} strokeWidth={2.5} /></span>{/if}
  {:else}<Glyph {kind} {size} {now} />{/if}
</span>

<style>
  .small-one { position: relative; flex: none; display: grid; grid-template: 100% / 100%; place-items: center; }
  .small-one > * { grid-area: 1 / 1; }
  img { width: 100%; height: 100%; object-fit: cover; border-radius: 4px; background: var(--raised); }
  .light { background: var(--document); }
  .play { position: absolute; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 8px; background: color-mix(in srgb, var(--ground) 78%, transparent); color: var(--ink); }
</style>
