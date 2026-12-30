<script lang="ts">
  import { store } from '../store.svelte.ts';
</script>

{#if store.broken}
  <div class="page">
    <h1>Sienna can’t read Claude Code’s files</h1>
    <p class="soft">{store.broken}</p>
    <button class="button primary" onclick={() => void store.refresh(true)}>Try again</button>
  </div>
{:else if store.library && !store.projects.length}
  <div class="page">
    <h1>Claude Code hasn’t kept anything here yet</h1>
    <p class="soft">Sienna looked in <span class="path">{store.tidy(store.library.configDir)}</span>. Use Claude Code in a project once, and its notes, conversations and scratchpad files show up here.</p>
    <p class="soft">Coming from another computer? A backup made there can be restored here.</p>
    <button class="button primary" onclick={() => void store.restore()}>Restore a backup</button>
  </div>
{:else}
  <div class="page" aria-busy="true"><div class="wait title"></div><div class="wait"></div><div class="wait"></div></div>
{/if}

<style>
  .page { padding: 40px; display: grid; gap: 14px; justify-items: start; max-width: 62ch; }
  .wait { width: 100%; height: 64px; }
  .title { width: 60%; height: 34px; }
</style>
