<script lang="ts">
  import type { Snippet } from 'svelte';
  import Tick from '@lucide/svelte/icons/check';

  let { checked = $bindable(), disabled = false, label, detail, end }: { checked: boolean; disabled?: boolean; label: string; detail?: string; end?: Snippet } = $props();
</script>

<label class={{ off: disabled && !checked }}>
  <input type="checkbox" bind:checked {disabled} />
  <span class="box" aria-hidden="true"><Tick size={14} strokeWidth={3} /></span>
  <span class="words"><span class="name">{label}</span>{#if detail}<span class="muted small">{detail}</span>{/if}</span>
  {#if end}<span class="end small soft">{@render end()}</span>{/if}
</label>

<style>
  label { position: relative; display: flex; gap: 12px; align-items: flex-start; padding: 11px 14px; border-radius: 8px; cursor: pointer; }
  label:hover:not(:has(:disabled)) { background: var(--raised); }
  label:has(:disabled) { cursor: default; }
  input { position: absolute; opacity: 0; width: 20px; height: 20px; margin: 0; }
  .box { flex: none; display: grid; place-items: center; width: 20px; height: 20px; margin-top: 1px; border-radius: 6px; background: var(--rule); color: transparent; transition: background 0.16s var(--ease); }
  input:not(:checked):not(:disabled) + .box { box-shadow: inset 0 0 0 1.5px var(--off); }
  input:checked + .box { background: var(--accent); color: var(--on-accent); }
  input:checked:disabled + .box { background: var(--rule); color: var(--soft); }
  input:focus-visible + .box { outline: 2px solid var(--accent); outline-offset: 2px; }
  .words { display: grid; flex: 1; min-width: 0; }
  .name { font-weight: 500; }
  .off { color: var(--off); }
  .end { padding-top: 1px; text-align: right; }
  @media (forced-colors: active) { .box { border: 1px solid ButtonText; } input:not(:checked) + .box :global(svg) { visibility: hidden; } }
</style>
