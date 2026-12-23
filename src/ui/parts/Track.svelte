<script lang="ts">
  import type { Ask } from '../../core/types.ts';

  /** The whole conversation from top to bottom, also what is not read yet: where the person wrote, where steps failed, and what is on screen. The list beside it says the same in words. */
  let { asks, total, from, to, onjump }: { asks: Ask[]; total: number; /** On screen now. */ from: number; to: number; onjump: (at: number) => void } = $props();
  let height = $state(600);
  const share = (at: number): number => (at / Math.max(1, total)) * 1000;
  /** A mark every few pixels at most, or a long conversation is one solid bar. */
  const marksIn = $derived(Math.max(20, Math.floor(height / 5)));
  const marks = (places: number[], x: number, wide: number): string => [...new Set(places.map((at) => Math.floor((share(at) / 1000) * marksIn)))].map((mark) => `M${x} ${((mark + 0.5) / marksIn) * 1000}h${wide}`).join('');
  const written = $derived(marks(asks.map(({ at }) => at), 0, 7));
  const failures = $derived(marks(asks.flatMap(({ at, failed }, i) => (failed ? [(at + (asks[i + 1]?.at ?? total)) / 2] : [])), 9, 3));
  const jump = (event: MouseEvent & { currentTarget: HTMLElement }): void => {
    const box = event.currentTarget.getBoundingClientRect();
    onjump(Math.floor(Math.max(0, Math.min(0.999, (event.clientY - box.top) / box.height)) * total));
  };
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="track k-you" aria-hidden="true" onclick={jump} bind:clientHeight={height}>
  <span class="here" style:top="{share(from) / 10}%" style:height="{Math.max(0, share(to) - share(from)) / 10}%"></span>
  <svg viewBox="0 0 12 1000" preserveAspectRatio="none"><path class="written" d={written} /><path class="wrong" d={failures} /></svg>
</div>

<style>
  .track { position: relative; width: 12px; cursor: pointer; }
  .track::before { content: ''; position: absolute; inset: 0 -5px; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
  path { fill: none; stroke-width: 2px; vector-effect: non-scaling-stroke; }
  .written { stroke: var(--tone); opacity: 0.6; }
  .wrong { stroke: var(--danger); stroke-width: 3px; }
  .here { position: absolute; left: -3px; right: -3px; min-height: 12px; border-radius: 4px; background: color-mix(in srgb, var(--accent) 34%, transparent); }
</style>
