<script lang="ts">
  import Folder from '@lucide/svelte/icons/folder';
  import { untrack, type Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { store } from '../store.svelte.ts';
  import { compare } from '../words.ts';

  let { from, to, load = [], lost = false, done = false, stays = false, action }: {
    from: string;
    to: string | null;
    /** What goes from one to the other: `7 notes`. */
    load?: string[];
    lost?: boolean;
    done?: boolean;
    /** Both folders have it afterwards, so it stays between them. */
    stays?: boolean;
    action?: Snippet;
  } = $props();
  const parts = $derived(compare(store.tidy(from), store.tidy(to ?? from)));
  const arrived = $derived(done && !stays);
  let box: HTMLElement | undefined = $state();
  let left = 0;

  // Once it is done, the load leaves its place between the paths and lands under the new one.
  $effect.pre(() => {
    void arrived;
    left = untrack(() => box)?.querySelector<HTMLElement>('.load')?.offsetTop ?? 0;
  });
  $effect(() => {
    const landed = arrived && left ? box?.querySelector<HTMLElement>('.load') : null;
    if (!landed || prefersReducedMotion.current) return;
    landed.animate([{ transform: `translateY(${left - landed.offsetTop}px)`, opacity: 0.5 }, { transform: 'none', opacity: 1 }], { duration: 650, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  });
</script>

{#snippet carried()}
  {#if load.length}
    <div class="load">
      {#each load as one (one)}
        {const [, amount = '', what = one] = $derived(/^([\d,.]+) (.*)$/.exec(one) ?? [])}
        <span>{#if amount}<strong>{amount}</strong>{' '}{:else}<Folder size={16} />{/if}{what}</span>
      {/each}
    </div>
  {/if}
{/snippet}

<!-- Written without spaces between the parts, which would show inside the path. -->
<dl class={{ done, same: to === null }} bind:this={box}>
  <dt>From</dt>
  <dd class="path">{parts.start}<span class={['old', { lost }]}>{parts.from}</span>{parts.endFrom}</dd>
  {#if !arrived}{@render carried()}{/if}
  <dt>To</dt>
  <dd class="path">{#if to === null}<span class="none">Choose a folder</span>{:else}{parts.start}{#key parts.to}<span class="new">{parts.to}</span>{/key}{parts.endTo}{/if}</dd>
  {#if arrived}{@render carried()}{/if}
  {#if action}<div class="action">{@render action()}</div>{/if}
</dl>

<style>
  dl { position: relative; display: grid; grid-template-columns: 44px 1fr; gap: 10px 12px; align-items: baseline; padding: 20px 24px; background: var(--raised); border-radius: 16px; }
  dt { color: var(--muted); font-size: 14px; }
  dd, .action, .load { min-width: 0; }
  .load { grid-column: 2; display: flex; flex-wrap: wrap; gap: 2px 20px; color: var(--soft); }
  .load :global(svg) { vertical-align: -3px; margin-right: 6px; color: var(--muted); }
  .load strong { color: var(--ink); font-weight: 600; }
  dd { margin: 0; font-size: 21px; line-height: 1.35; letter-spacing: -0.02em; color: var(--muted); }
  .old { color: var(--ink); font-weight: 600; }
  .old.lost { color: var(--warn); }
  .done .old { color: var(--muted); font-weight: 400; }
  .new { color: var(--accent-hover); font-weight: 600; }
  .none { color: var(--soft); }
  .action { grid-column: 2; display: flex; flex-wrap: wrap; gap: 8px; padding-top: 6px; }
  .action > :global(.button) { min-width: 0; white-space: normal; overflow-wrap: anywhere; padding-block: 6px; }
  .new { display: inline-block; max-width: 100%; vertical-align: top; animation: light 0.5s var(--ease); }
  @container (max-width: 520px) { dl { grid-template-columns: 1fr; gap: 0; padding: 16px; } dt:not(:first-child) { margin-top: 10px; } dd { font-size: 18px; } .action, .load { grid-column: 1; } .action { padding-top: 12px; } .load { margin-top: 8px; gap: 0 16px; } }
  @keyframes light { from { color: var(--muted); clip-path: inset(0 100% 0 0); } }
</style>
