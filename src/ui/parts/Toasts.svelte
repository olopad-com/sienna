<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import Warn from '@lucide/svelte/icons/circle-alert';
  import { store, type Toast } from '../store.svelte.ts';
  import Progress from './Progress.svelte';

  /** Goes away by itself, but not while someone is reading it or when it reports a failure. */
  const leave = (toast: Toast) => (node: HTMLElement): (() => void) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = (): void => {
      if (!toast.failed && !toast.stays) timer = setTimeout(() => store.hush(toast.id), toast.action ? 12_000 : 5000);
    };
    const stop = (): void => clearTimeout(timer);
    node.addEventListener('pointerenter', stop);
    node.addEventListener('pointerleave', start);
    node.addEventListener('focusin', stop);
    node.addEventListener('focusout', start);
    start();
    return stop;
  };
</script>

<div class="corner">
{#if store.busy && (!store.watched || store.listing)}<div class={['toast', 'going', { elsewhere: store.watched }]}><Progress aside /></div>{/if}
<div class="toasts" role="status" aria-live="polite">
  {#each store.toasts as toast (toast.id)}
    <div class="toast" {@attach leave(toast)}>
      {#if toast.failed}<span class="bad"><Warn size={18} /></span>{/if}
      <div class="words"><strong>{toast.text}</strong>{#if toast.detail}<span class="small soft">{toast.detail}</span>{/if}</div>
      {#if toast.action && toast.action.to !== store.view.at}<button class="button on-raised" onclick={() => { toast.action?.run(); store.hush(toast.id); }}>{toast.action.label}</button>{/if}
      <button class="button quiet icon" data-again="close" aria-label="Close" onclick={() => store.hush(toast.id)}><X size={16} /></button>
    </div>
  {/each}
</div>
</div>

<style>
  .corner { position: fixed; left: 20px; bottom: 20px; display: grid; gap: 8px; width: min(440px, calc(100vw - 40px)); z-index: 5; pointer-events: none; }
  .toasts { display: grid; gap: 8px; }
  .toasts:empty { display: none; }
  .toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; padding: 12px 8px 12px 16px; background: var(--raised); border-radius: 12px; box-shadow: var(--float); animation: up 0.32s var(--ease); }
  .going { padding: 14px 16px 16px; animation: up 0.32s var(--ease) 0.3s backwards; }
  /* In a wide window, the page that shows it is beside the list. */
  @media (min-width: 860.02px) { .elsewhere { display: none; } }
  .words { flex: 1; display: grid; min-width: 0; overflow-wrap: anywhere; }
  .words .small { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  /* What went wrong is never cut short. */
  .bad + .words .small { display: block; max-height: 40vh; overflow-y: auto; }
  strong { font-weight: 600; }
  .bad { color: var(--danger); display: grid; }
  @keyframes up { from { transform: translateY(14px); opacity: 0; } }
</style>
