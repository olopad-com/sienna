<script lang="ts">
  import type { Kind } from '../kinds.ts';

  /** `card` for a note, `bubble` for a conversation, `tile` for the rest: the outline alone says which. */
  let { kind, size = 34, now = false }: { kind: Pick<Kind, 'tone' | 'icon'>; size?: number; now?: boolean } = $props();
  const shape = $derived(kind.tone === 'talk' ? 'bubble' : ['about', 'index', 'you', 'how', 'where'].includes(kind.tone) ? 'card' : 'tile');
</script>

<span class="glyph k-{kind.tone} {shape}" style:width="{size}px" style:height="{size}px" aria-hidden="true">
  {#if shape === 'card'}
    <svg viewBox="0 0 34 34"><path class="body" d="M8 1h13l12 12v13a7 7 0 0 1-7 7H8a7 7 0 0 1-7-7V8a7 7 0 0 1 7-7Z" /><path class="fold" d="M21 1l12 12h-8a4 4 0 0 1-4-4Z" /></svg>
  {:else if shape === 'bubble'}
    <svg viewBox="0 0 34 34"><path class="body" d="M8 2h18a7 7 0 0 1 7 7v10a7 7 0 0 1-7 7H15l-6.5 6.2A1 1 0 0 1 7 31.5V26a6 6 0 0 1-6-6V9a7 7 0 0 1 7-7Z" /></svg>
  {:else}
    <svg viewBox="0 0 34 34"><rect class="body" x="1" y="1" width="32" height="32" rx="8" /></svg>
  {/if}
  <span class="sign">{#if shape === 'bubble'}<svg viewBox="0 0 34 34"><path class="lines" d="M9.5 11h15M9.5 17h9" /></svg>{:else}<kind.icon size={Math.round(size * 0.53)} strokeWidth={2} />{/if}</span>
  {#if now}<span class="dot now"></span>{/if}
</span>

<style>
  .glyph { position: relative; flex: none; display: grid; color: var(--tone); }
  .glyph > :global(*) { grid-area: 1 / 1; }
  svg { width: 100%; height: 100%; display: block; }
  .body { fill: var(--deep); }
  .fold { fill: var(--tone); opacity: 0.55; }
  .lines { fill: none; stroke: currentcolor; stroke-width: 2.4; stroke-linecap: round; }
  .sign { display: grid; place-items: center; }
  .card .sign { place-items: end center; padding-bottom: 12%; padding-right: 6%; }
  .bubble .sign { place-items: stretch; }
  .now { position: absolute; right: -3px; bottom: -3px; width: 11px; height: 11px; border: 2px solid var(--behind, var(--surface)); }
</style>
