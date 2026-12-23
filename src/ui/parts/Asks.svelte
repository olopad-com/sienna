<script lang="ts">
  import ToStart from '@lucide/svelte/icons/arrow-up-to-line';
  import ToEnd from '@lucide/svelte/icons/arrow-down-to-line';
  import Failure from '@lucide/svelte/icons/circle-x';
  import SearchIcon from '@lucide/svelte/icons/search';
  import type { Ask } from '../../core/types.ts';
  import { count } from '../../shared/format.ts';
  import { clock, dayName } from '../talk.ts';

  /** Everything the person wrote, as the table of contents of a conversation. */
  let { asks, current, onjump, onstart, onend }: {
    asks: Ask[];
    /** Which of them the reader is in. */
    current: number;
    onjump: (at: number) => void;
    onstart: () => void;
    onend: () => void;
  } = $props();
  let words = $state('');
  let list: HTMLElement | undefined = $state();
  let used = $state<number | null>(null);

  const wanted = $derived(words.trim().toLowerCase().split(/\s+/).filter(Boolean));
  const found = $derived(wanted.length ? asks.filter(({ text }) => wanted.every((word) => text.toLowerCase().includes(word))) : asks);
  const days = $derived([...Map.groupBy(found, (one) => (one.time ? dayName(one.time) : ''))]);
  const here = $derived(asks[current]?.at ?? null);
  /** Tab stops once in the list: at the row last used, or at where the reader is. */
  const stop = $derived([used, here].find((at) => found.some((one) => one.at === at)) ?? found[0]?.at);

  // Keeps the current one in sight, without moving anything but the list, and not while someone is busy in it.
  let listed: Ask[] | undefined;
  $effect(() => {
    const anew = found !== listed;
    listed = found;
    if (here === null || !list || (!anew && list.matches(':hover, :focus-within'))) return;
    const row = list.querySelector<HTMLElement>(`[data-ask="${here}"]`);
    if (!row) return;
    const [top, bottom] = [row.offsetTop - 44, row.offsetTop + row.offsetHeight + 16];
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  });

  const rows = (): HTMLElement[] => [...(list?.querySelectorAll<HTMLElement>('[data-ask]') ?? [])];
  function walk(event: KeyboardEvent): void {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (next === undefined || !all[next]) return;
    event.preventDefault();
    event.stopPropagation();
    all[next].focus();
  }
  function fieldKeys(event: KeyboardEvent): void {
    if (event.key === 'Escape' && words) {
      event.stopPropagation();
      event.preventDefault();
      words = '';
    } else if (event.key === 'Enter' && found[0]) onjump(found[0].at);
    else if (event.key === 'ArrowDown') {
      event.preventDefault();
      rows()[0]?.focus();
    }
  }
</script>

<h2>Your messages <span class="muted">{asks.length.toLocaleString('en')}</span></h2>
<label class="find"><SearchIcon size={16} /><input bind:value={words} onkeydown={fieldKeys} placeholder="Find a message" aria-label="Find one of your messages" /></label>
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="list" bind:this={list} onkeydown={walk} onfocusin={(event) => (used = Number((event.target as HTMLElement).dataset.ask))} onfocusout={() => (used = null)}>
  {#each days as [day, mine] (mine[0]?.at)}
    {#if day}<h3>{day}</h3>{/if}
    {#each mine as ask (ask.at)}
      <button data-ask={ask.at} tabindex={ask.at === stop ? 0 : -1} aria-current={ask.at === here} onclick={() => onjump(ask.at)}>
        <span class="time">{clock(ask.time)}</span>
        <span class="words"><span class="text">{ask.text}</span>{#if ask.failed}<span class="failed"><Failure size={14} />{count(ask.failed, 'step')} failed</span>{/if}</span>
      </button>
    {/each}
  {/each}
  {#if !found.length}<p class="none small">None of your messages has these words.</p>{/if}
</div>
<footer>
  <!-- The narrow panel has no room for the word beside longer numbers. -->
  <span>{asks.length < 100 ? 'Message ' : ''}{Math.max(1, current + 1).toLocaleString('en')} of {asks.length.toLocaleString('en')}</span>
  <button class="button quiet icon" aria-label="Go to the start" title="Start (Home)" onclick={onstart}><ToStart size={18} /></button>
  <button class="button quiet icon" aria-label="Go to the end" title="End (End)" onclick={onend}><ToEnd size={18} /></button>
</footer>

<style>
  h2 { flex: none; display: flex; align-items: baseline; gap: 8px; font-size: 15px; letter-spacing: 0; line-height: 20px; padding: 14px 14px 9px; }
  h2 span { font-weight: 400; font-size: 14px; }
  .find { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; margin: 0 8px 4px; padding: 0 10px; border-radius: 8px; background: var(--well); color: var(--muted); }
  .find:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: none; color: var(--ink); font-size: 14px; }
  input::placeholder { color: var(--muted); }
  .list { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 0 2px 8px 6px; scrollbar-width: thin; scrollbar-color: var(--rule) transparent; }
  h3 { position: sticky; top: 0; z-index: 1; padding: 10px 8px 4px; background: var(--surface); color: var(--soft); font-size: 14px; font-weight: 600; letter-spacing: 0; line-height: 20px; }
  .list button { width: 100%; display: grid; grid-template-columns: 38px minmax(0, 1fr); gap: 0 8px; padding: 6px 8px; border-radius: 8px; font-size: 14px; line-height: 19px; color: var(--soft); }
  .list button:hover { background: var(--raised); color: var(--ink); }
  .list button:focus-visible { outline-offset: -2px; }
  .time { color: var(--muted); }
  .text { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .failed { display: flex; align-items: center; gap: 5px; margin-top: 2px; color: var(--danger-hover); font-size: 14px; }
  .list button[aria-current='true'] { background: var(--chosen); color: var(--ink); font-weight: 500; }
  .list button[aria-current='true'] .time { color: var(--chosen-soft); font-weight: 400; }
  .none { padding: 10px 8px; color: var(--soft); }
  footer { flex: none; display: flex; align-items: center; gap: 2px; height: 46px; padding: 0 5px 0 14px; background: var(--raised); color: var(--soft); font-size: 14px; }
  footer span { flex: 1; white-space: nowrap; }
  footer .button { flex: none; width: 32px; min-height: 34px; }
  footer .button:hover { background: var(--hover); }
</style>
