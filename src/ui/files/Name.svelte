<script lang="ts">
  import { splitName } from './names.ts';

  /** A name that loses its middle where there is no room, so that the ending can still be read. */
  let { text, keep }: { text: string; /** How much of the ending always stays. A title has none, and is cut at its end. */ keep?: number | undefined } = $props();
  const [start, end] = $derived(splitName(text, keep));
</script>

{#if end}
  <span class="name" title={text}><span class="hidden">{text}</span><span class="start" aria-hidden="true">{start}</span><span aria-hidden="true">{end}</span></span>
{:else}
  <span class="one-line" title={text}>{text}</span>
{/if}

<style>
  .name { position: relative; display: flex; min-width: 0; white-space: pre; }
  .start { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
</style>
