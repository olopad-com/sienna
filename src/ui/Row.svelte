<script lang="ts">
  import FileText from '@lucide/svelte/icons/file-text';
  import FileIcon from '@lucide/svelte/icons/file';
  import Package from '@lucide/svelte/icons/package';
  import type { Hit } from '../core/types.ts';
  import { formatBytes } from '../shared/format.ts';
  import { fileUrl } from './api.svelte.ts';
  import { store } from './store.svelte.ts';
  import { baseName, when } from './words.ts';

  let { hit, stop, onclick }: { hit: Hit; stop: boolean; onclick: () => void } = $props();
  const { item } = $derived(hit);
  const open = $derived(store.isOpen(item));
  const place = $derived(store.projectId ? '' : store.name(item.projectId));
  const folder = $derived(item.kind === 'file' && item.file.includes('/') ? item.file.slice(0, item.file.lastIndexOf('/')) : '');
</script>

{#snippet where()}{#if place}<span class="place">{`${place}: `}</span>{/if}{/snippet}

{#if item.kind === 'file' && item.look === 'image'}
  <button class="picture" data-row={item.path} tabindex={stop ? 0 : -1} aria-current={open} title={item.file} {onclick}>
    <img src={fileUrl(item.path)} alt="" loading="lazy" decoding="async" />
    <span class="one-line small">{baseName(item.file)}</span>
  </button>
{:else}
  <button class="row" data-row={item.path} tabindex={stop ? 0 : -1} aria-current={open} {onclick}>
    <span class="top">
      {#if item.kind === 'file'}
        <span class="kind">{#if item.bundle}<Package size={18} />{:else if item.look === 'binary'}<FileIcon size={18} />{:else}<FileText size={18} />{/if}</span>
        <span class="one-line title">{baseName(item.file)}</span>
        <span class="side">{formatBytes(item.bytes)}</span>
      {:else}
        <span class="one-line title">{item.title}</span>
        <span class="side date">{when(item.modified)}</span>
      {/if}
    </span>
    {#if hit.match}
      <span class="text two-lines">{@render where()}{hit.before}<mark>{hit.match}</mark>{hit.after}</span>
    {:else if item.kind === 'note' && item.summary}
      <span class="text one-line">{@render where()}{item.summary}</span>
    {:else if item.kind === 'conversation'}
      <span class="text one-line">{place}{place ? ', ' : ''}{item.running ? 'open now' : formatBytes(item.bytes)}<span class="below">, {when(item.modified)}</span></span>
    {:else if item.kind === 'file' && (folder || place)}
      <span class="text one-line inset">{[place, folder].filter(Boolean).join(', in ')}</span>
    {/if}
  </button>
{/if}

<style>
  button { min-width: 0; border-radius: 8px; }
  .row { width: 100%; display: grid; gap: 1px; padding: 9px 12px; content-visibility: auto; contain-intrinsic-size: auto 60px; }
  .row:hover { background: var(--raised); }
  .row:focus-visible { outline-offset: -2px; }
  [aria-current='true'], .row[aria-current='true']:hover { background: var(--chosen); }
  .top { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .title { font-weight: 600; flex: 1; }
  .side { flex: none; max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 14px; }
  .text { color: var(--muted); font-size: 14px; }
  .inset { padding-left: 28px; }
  .kind { display: grid; color: var(--muted); }
  [aria-current='true'] :is(.side, .text, .kind) { color: var(--chosen-soft); }
  .two-lines { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .place { color: var(--soft); }
  .below { display: none; }
  /* In a narrow column the title needs the whole line. */
  @container (max-width: 340px) {
    .date { display: none; }
    .below { display: inline; }
    .title { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
    .top { align-items: baseline; }
    .top:has(.kind) { align-items: center; }
  }
  mark { background: none; color: var(--ink); font-weight: 600; }
  .picture { display: grid; gap: 4px; padding: 6px; content-visibility: auto; contain-intrinsic-size: auto 118px; }
  .picture:hover { background: var(--raised); }
  .picture[aria-current='true'] { background: var(--chosen); }
  .picture span { color: var(--soft); }
  img { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 6px; background: var(--raised); }
</style>
