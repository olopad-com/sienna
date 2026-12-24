<script lang="ts">
  import { untrack } from 'svelte';
  import { formatBytes } from '../../shared/format.ts';
  import { store } from '../store.svelte.ts';

  /** `aside`: shown on every page while none of its own parts shows it. */
  let { aside = false }: { aside?: boolean } = $props();
  const { progress, busy } = $derived(store);
  const share = $derived(progress?.total ? Math.min(1, progress.done / progress.total) : null);
  const step = $derived(progress && `${progress.task}${share !== null && share < 1 ? `, ${formatBytes(progress.done)} of ${formatBytes(progress.total)}` : ''}`);

  $effect(() => {
    if (aside) return;
    untrack(() => store.watched++);
    return () => store.watched--;
  });
</script>

<div class={['progress', { aside }]} role="progressbar" aria-label={progress?.task ?? busy} {...share === null ? {} : { 'aria-valuenow': Math.round(share * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 }}>
  {#if aside || !step}<strong>{busy}</strong>{/if}
  {#if step}<span class="small soft">{step}</span>{/if}
  <div class="track"><div class={['fill', { unknown: share === null }]} style:transform={share === null ? null : `scaleX(${share})`}></div></div>
</div>

<style>
  /* Most changes are done before anyone could read this. */
  .progress { flex: 1; display: grid; gap: 6px; max-width: 460px; animation: appear 0.2s ease 0.3s backwards; }
  .aside { max-width: none; gap: 2px; overflow-wrap: anywhere; }
  strong { font-weight: 600; }
  .small { font-variant-numeric: tabular-nums; }
  .track { height: 6px; border-radius: 4px; background: var(--rule); overflow: hidden; }
  .aside .track { margin-top: 6px; }
  .fill { height: 100%; background: var(--accent); transform-origin: left; transition: transform 0.12s linear; }
  .unknown { width: 32%; border-radius: 4px; animation: pass 1.5s cubic-bezier(0.45, 0, 0.55, 1) infinite alternate; }
  @keyframes appear { from { opacity: 0; } }
  @keyframes pass { from { transform: translateX(0); } to { transform: translateX(212%); } }
  @media (forced-colors: active) { .track { border: 1px solid ButtonText; } .fill { background: Highlight; } }
</style>
