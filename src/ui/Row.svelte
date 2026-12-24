<script lang="ts">
  import Folder from '@lucide/svelte/icons/folder';
  import type { Hit } from '../core/types.ts';
  import { count, formatBytes } from '../shared/format.ts';
  import type { Left } from '../shared/api.ts';
  import { SORTS, type FileSort } from '../shared/sorts.ts';
  import Name from './files/Name.svelte';
  import { captionOf } from './files/names.ts';
  import { kindOf, SORT_KINDS } from './kinds.ts';
  import Glyph from './parts/Glyph.svelte';
  import { store } from './store.svelte.ts';
  import { factsOf, groundOf, thumb } from './thumbs.ts';
  import { baseName, when } from './words.ts';

  let { hit, stop, picture = false, left, onclick }: {
    hit: Hit;
    stop: boolean;
    /** Shown as the picture it is. */
    picture?: boolean;
    /** What a conversation left behind. */
    left?: Left | undefined;
    onclick: () => void;
  } = $props();
  const STRIP = 4;
  const { item } = $derived(hit);
  const kind = $derived(kindOf(item));
  const open = $derived(store.isOpen(item));
  const running = $derived(item.kind === 'conversation' && item.running);
  const name = $derived(item.kind === 'file' ? (item.title ?? baseName(item.file)) : item.title);
  const says = $derived.by(() => {
    if (item.kind === 'note') return item.summary;
    if (item.kind === 'file') return item.file.includes('/') ? `in ${item.file.slice(0, item.file.lastIndexOf('/'))}` : '';
    const { opening, title } = item;
    // Often the title is the opening, cut short.
    return opening && !opening.startsWith(title.replace(/…$/, '').slice(0, 40)) ? `“${opening}”` : '';
  });
  const strip = $derived(store.kind === 'conversation' && !store.searching ? (left?.pictures ?? []).filter((one) => factsOf(one) !== 'broken') : []);
  const sorts = $derived(SORTS.flatMap((sort): [FileSort, number][] => (left?.sorts[sort] && sort !== 'other' ? [[sort, left.sorts[sort]]] : [])));
</script>

{#if picture && item.kind === 'file'}
  <button class="picture" data-row={item.path} tabindex={stop ? 0 : -1} aria-current={open} title={item.file} {onclick}>
    <img alt="" class={groundOf(item)} {@attach thumb(item.path, item.modified)} />
    <span class="small"><Name {...captionOf(baseName(item.file), 100)} /></span>
  </button>
{:else}
  <button class="row k-{kind.tone}" data-row={item.path} tabindex={stop ? 0 : -1} aria-current={open} {onclick}>
    <Glyph {kind} now={running} />
    <span class="words">
      <span class="title">{name}</span>
      {#if hit.match}<span class="text two-lines">{hit.before}<mark>{hit.match}</mark>{hit.after}</span>
      {:else if says}<span class="text one-line">{says}</span>{/if}
      {#if strip.length}
        <span class="strip">
          {#each strip.slice(0, STRIP) as one (one.path)}<img alt="" class={groundOf(one)} {@attach thumb(one.path, one.modified)} />{/each}
          {#if left && left.images > STRIP}<span class="small muted">+{(left.images - STRIP).toLocaleString('en')}</span>{/if}
        </span>
      {/if}
      <span class="facts">
        {#if running}<span class="live">Open now</span>
        {:else if item.kind === 'conversation'}{#if item.prompts}<span>{count(item.prompts, 'message')}</span>{:else}<span>{formatBytes(item.bytes)}</span>{/if}
        {:else}<span class="word">{kind.word}</span>{/if}
        {#if !store.projectId}<span class="place"><Folder size={14} /><span class="one-line">{store.name(item.projectId)}</span></span>{/if}
        {#if sorts.length && !strip.length}
          <span class="sorts">{#each sorts.slice(0, store.projectId ? 5 : 2) as [sort, n] (sort)}
            {const { icon: Icon, word, tone } = $derived(SORT_KINDS[sort])}
            <span class="left k-{tone}" title="{word}: {n}"><span class="tone"><Icon size={14} /></span>{n.toLocaleString('en')}<span class="hidden">{word}</span></span>
          {/each}</span>
        {/if}
        <span class="date">{item.kind === 'file' ? `${formatBytes(item.bytes)}, ` : ''}{when(item.modified)}</span>
      </span>
    </span>
  </button>
{/if}

<style>
  button { min-width: 0; border-radius: 8px; }
  .row { --behind: var(--surface); width: 100%; display: flex; gap: 12px; padding: 10px; content-visibility: auto; contain-intrinsic-size: auto 82px; }
  .row:hover, .picture:hover { background: var(--page); --behind: var(--page); }
  .row:focus-visible { outline-offset: -2px; }
  [aria-current='true'], .row[aria-current='true']:hover, .picture[aria-current='true']:hover { background: var(--chosen); --behind: var(--chosen); }
  .words { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; }
  .title { font-weight: 600; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; text-wrap: pretty; }
  .text, .facts { color: var(--muted); font-size: 14px; }
  .text { color: var(--soft); }
  .two-lines { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .facts { display: flex; align-items: center; gap: 0 12px; min-width: 0; white-space: nowrap; overflow: hidden; }
  .word { color: var(--tone); font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .live { font-weight: 600; }
  .place { display: flex; align-items: center; gap: 5px; min-width: 0; }
  /* What it is stays whole, the name of its project gives way. */
  @container (min-width: 331px) { .word ~ .place { flex: 1 0 60px; } }
  /* The date always stays: a sort that has no room beside it wraps out of sight. The first in a row never does, so that is not one. */
  .sorts { flex: 0 1000000 auto; min-width: 0; height: 1lh; margin-left: -12px; display: flex; flex-wrap: wrap; gap: 0 12px; overflow: hidden; }
  .sorts::before { content: ''; height: 100%; }
  .left { display: flex; align-items: center; gap: 4px; }
  .left .tone { display: grid; }
  .date { margin-left: auto; flex: none; }
  [aria-current='true'] :is(.text, .facts) { color: var(--chosen-soft); }
  .strip { display: flex; align-items: center; gap: 6px; padding: 6px 0 5px; }
  .strip img { min-width: 0; width: 56px; height: 38px; object-fit: cover; border-radius: 4px; background: var(--under, var(--raised)); }
  mark { background: none; color: var(--ink); font-weight: 600; }
  .picture { display: grid; gap: 4px; padding: 6px; content-visibility: auto; contain-intrinsic-size: auto 102px; }
  .picture .small { display: flex; min-width: 0; color: var(--soft); }
  .picture img { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 6px; background: var(--under, var(--raised)); }
  /* In a narrow column the facts take a second line for the project rather than losing words. */
  @container (max-width: 330px) { .row { gap: 10px; padding: 9px 8px; } .facts { flex-wrap: wrap; gap: 0 8px; } .sorts { display: contents; } .sorts::before { content: none; } .word { flex: 1 1 auto; } .word ~ .date { margin-left: 0; } .facts:has(.place)::after { content: ''; order: 1; flex-basis: 100%; } .place { order: 2; flex: 1 1 0; } .date { order: 2; } .strip { gap: 4px; } .strip img { width: 36px; height: 28px; } }
</style>
