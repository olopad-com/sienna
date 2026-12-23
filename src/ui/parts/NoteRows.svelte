<script lang="ts">
  import NotYet from '@lucide/svelte/icons/circle-dashed';
  import type { Note } from '../../core/types.ts';
  import { noteKind } from '../kinds.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import Glyph from './Glyph.svelte';

  /** Notes to go on to. In the words of the list they stand in, where there is one. */
  let { rows, wide = false }: { rows: { note: Note | null; title: string; says: string }[]; wide?: boolean } = $props();
</script>

<ul class={{ wide }}>
  {#each rows as { note, title, says }, i (i)}
    <li>
      {#if note}
        <button onclick={() => store.open(viewOf(note))}>
          <Glyph kind={noteKind(note.type)} size={32} />
          <span class="words"><strong>{title}</strong>{#if says}<span class="says">{says}</span>{/if}</span>
        </button>
      {:else}
        <div class="missing"><span class="sign"><NotYet size={18} /></span><span class="words"><strong>{title}<span class="yet">Not written yet</span></strong>{#if says}<span class="says">{says}</span>{/if}</span></div>
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul { list-style: none; padding: 0; margin: 0 -10px; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 2px 12px; }
  .wide { grid-template-columns: minmax(0, 1fr); }
  li { min-width: 0; }
  button, .missing { --behind: var(--page); width: 100%; height: 100%; display: flex; align-items: flex-start; gap: 13px; padding: 9px 10px; border-radius: 8px; }
  button:hover { background: var(--raised); }
  button:focus-visible { outline-offset: -2px; }
  .words { display: grid; min-width: 0; line-height: 1.4; }
  strong { font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
  .says { color: var(--soft); font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .wide .says { -webkit-line-clamp: 4; line-clamp: 4; }
  .missing strong { color: var(--soft); }
  .missing .says, .yet { color: var(--muted); }
  .yet { margin-left: 10px; font-size: 14px; font-weight: 400; }
  .sign { flex: none; width: 32px; height: 32px; display: grid; place-items: center; color: var(--muted); }
</style>
