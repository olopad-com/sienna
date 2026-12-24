<script lang="ts">
  import { store } from '../store.svelte.ts';
  let { error }: { error: Error } = $props();
</script>

<div>
  <h2>This can’t be opened</h2>
  <p class="soft">{error.message}</p>
  <button class="button" onclick={() => void store.refresh()}>Look again</button>
</div>

<style>
  div { padding: 28px 40px 28px 34px; display: grid; gap: 12px; justify-items: start; }
</style>
