<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Folder from '@lucide/svelte/icons/folder';
  import { store } from '../store.svelte.ts';

  let { projectId, children }: { projectId?: string; children?: Snippet } = $props();
</script>

<div class="bar">
  <button class="button quiet icon" aria-label="Back" title="Back (Alt+Left)" disabled={!store.trail.length} onclick={() => store.back()}><ArrowLeft size={18} /></button>
  {#if projectId}
    <button class="button quiet project" onclick={() => store.open({ at: 'project', projectId })}><Folder size={16} /><span class="one-line">{store.name(projectId)}</span></button>
  {/if}
  <span class="space"></span>
  {@render children?.()}
</div>

<style>
  .bar { flex: none; display: flex; align-items: center; gap: 4px; padding: 12px 16px 4px 24px; }
  .button:disabled { background: none; }
  .project { min-width: 90px; }
  .bar :global(.icon) { flex: none; }
  .space { flex: 1; }
  @container (max-width: 520px) { .bar { padding: 10px 8px 2px 10px; gap: 0; } .bar :global(.label) { display: none; } }
</style>
