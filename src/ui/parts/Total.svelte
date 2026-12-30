<script lang="ts">
  /** How many there are. Until that is known, a sign that it is being counted, never a part of it. */
  let { n }: { n: number | null } = $props();
</script>

{#if n === null}<span class="wait"><span class="hidden">counting</span></span>{:else}{n.toLocaleString('en')}{/if}

<style>
  .wait { position: relative; display: inline-block; width: 26px; height: 9px; border-radius: 4px; background: var(--rule); }
</style>
