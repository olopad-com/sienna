<script lang="ts">
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import type { Folder } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import type { Weight } from '../../shared/sorts.ts';
  import { service } from '../api.svelte.ts';
  import { folderKind, SORT_KINDS, type Kind } from '../kinds.ts';
  import { store } from '../store.svelte.ts';
  import { rulesOf } from '../words.ts';
  import { Live } from './live.svelte.ts';
  import { keyOf } from './names.ts';

  /** What fills this folder, and what happens to it. */
  let { folder }: { folder: Folder } = $props();
  const LEGEND = 5;

  const items = $derived(folder.folders.length + folder.files.length);
  const bytes = $derived([...folder.folders, ...folder.files].reduce((sum, one) => sum + (one.bytes ?? 0), 0));
  /** Folders inside of packages are not added up. */
  const known = $derived(!folder.folders.length || folder.folders.some((one) => one.bytes !== null));
  const id = $derived(keyOf(folder.place));
  // Asked again when the size of the folder changed, and now and then.
  const weights = new Live(() => (folder.counted && bytes ? { key: `weights ${id}`, every: 20_000, get: () => service.weights(JSON.parse(id)) } : null), (a, b) => JSON.stringify(a) === JSON.stringify(b));
  // Where nothing is asked, the last answer is that of another folder.
  const parts = $derived(folder.counted && bytes ? (weights.value ?? []) : []);
  const total = $derived(parts.reduce((sum, one) => sum + one.bytes, 0));
  const kindOf = (sort: Weight['sort']): Kind => (sort === 'packages' ? { ...folderKind('packages'), word: 'Packages' } : SORT_KINDS[sort]);
  const top = $derived(folder.place.folder === '' && folder.place.area === 'scratchpad');
  const rules = $derived(store.library && rulesOf(store.library.expiry, store.nameOf, (path) => store.tidy(path)));
</script>

<footer>
  {#if parts.length}<div class="bar" aria-hidden="true">{#each parts as { sort, bytes } (sort)}<span class="k-{kindOf(sort).tone}" style:flex-grow={bytes / total}></span>{/each}</div>{/if}
  <p class="line">
    <strong>{count(items, 'item')}{#if (folder.counted || bytes) && known}, {formatBytes(bytes)}{/if}</strong>
    {#if !folder.counted}<span class="muted">Counting</span>{/if}
    <span class="legend">
      {#each parts.slice(0, LEGEND) as { sort, bytes } (sort)}{const { icon: Icon, tone, word } = $derived(kindOf(sort))}<span class="k-{tone}"><Icon size={16} />{word} {formatBytes(bytes)}</span>{/each}
    </span>
  </p>
  {#if top && rules}<p class="rules"><Hourglass size={16} />{rules}</p>{/if}
</footer>

<style>
  footer { flex: none; display: grid; gap: 10px; padding: 14px 28px 14px; background: var(--surface); font-size: 14px; color: var(--soft); }
  .bar { display: flex; gap: 2px; height: 8px; }
  .bar span { flex-basis: 0; min-width: 5px; border-radius: 2px; background: var(--tone); transition: flex-grow 0.3s var(--ease); }
  .bar span:first-child { border-radius: 4px 2px 2px 4px; }
  .bar span:last-child { border-radius: 2px 4px 4px 2px; }
  .bar span:only-child { border-radius: 4px; }
  .line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 20px; }
  strong { font-weight: 600; color: var(--ink); }
  .rules, .legend, .legend span { display: flex; align-items: center; gap: 7px; }
  .legend { flex-wrap: wrap; gap: 4px 20px; margin-left: auto; }
  .legend span { white-space: nowrap; }
  .legend :global(svg) { color: var(--tone); }
  .rules { align-items: baseline; text-wrap: pretty; }
  .rules :global(svg) { flex: none; translate: 0 2px; color: var(--muted); }
  @container (max-width: 860px) { footer { display: flex; flex-wrap: wrap; gap: 9px 20px; padding: 12px 20px; } .bar { flex: 1 0 100%; } .legend { display: none; } }
</style>
