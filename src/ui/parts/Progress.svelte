<script lang="ts">
  import { formatBytes } from '../../shared/format.ts';
  import { store } from '../store.svelte.ts';
  const share = $derived(store.progress?.total ? Math.min(1, store.progress.done / store.progress.total) : 0);
</script>

<div class="progress" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin="0" aria-valuemax="100" aria-label={store.progress?.task ?? 'Starting'}>
  <span class="small soft">{store.progress ? `${store.progress.task}, ${formatBytes(store.progress.done)} of ${formatBytes(store.progress.total)}` : 'Starting'}</span>
  <div class="track"><div class="fill" style:transform="scaleX({share})"></div></div>
</div>

<style>
  .progress { flex: 1; display: grid; gap: 6px; max-width: 460px; }
  .track { height: 6px; border-radius: 4px; background: var(--rule); overflow: hidden; }
  .fill { height: 100%; background: var(--accent); transform-origin: left; transition: transform 0.12s linear; }
  @media (forced-colors: active) { .track { border: 1px solid ButtonText; } .fill { background: Highlight; } }
</style>
