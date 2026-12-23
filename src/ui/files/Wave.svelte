<script lang="ts">
  import type { ScratchFile } from '../../core/types.ts';
  import { listen, soundOf } from './sound.ts';

  /** A sound, drawn as loud as it is. */
  let { file }: { file: ScratchFile } = $props();
  const bars = $derived(soundOf(file)?.bars ?? null);
  $effect(() => listen(file));
</script>

<svg viewBox="0 0 288 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
  {#if bars}{#each bars as loud, i (i)}{const height = $derived(Math.max(3, loud * 92))}<rect x={i * 4 + 0.75} y={50 - height / 2} width="2.5" {height} rx="1.25" />{/each}
  {:else}<rect x="0" y="48.5" width="288" height="3" rx="1.5" opacity="0.5" />{/if}
</svg>

<style>
  svg { display: block; width: 100%; height: 100%; fill: var(--tone); }
</style>
