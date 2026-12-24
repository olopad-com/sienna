<script lang="ts" module>
  /** What the page around the text says about it, and what it can copy. */
  export interface Facts {
    /** Null while not all of the file up to its end is known. */
    lines: number | null;
    bytes: number;
    modified: number;
    /** Not text after all, whatever its name says. */
    other: boolean;
    gone: boolean;
    copy: { label: string; done: string; text: () => string } | null;
  }
</script>

<script lang="ts">
  import Down from '@lucide/svelte/icons/arrow-down-to-line';
  import Up from '@lucide/svelte/icons/arrow-up-to-line';
  import Next from '@lucide/svelte/icons/chevron-down';
  import Previous from '@lucide/svelte/icons/chevron-up';
  import Wrong from '@lucide/svelte/icons/circle-x';
  import Gone from '@lucide/svelte/icons/file-x';
  import SearchIcon from '@lucide/svelte/icons/search';
  import Warn from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { untrack, type Snippet } from 'svelte';
  import { on } from 'svelte/events';
  import type { ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { extensionOf } from '../../shared/sorts.ts';
  import Failed from '../parts/Failed.svelte';
  import { store } from '../store.svelte.ts';
  import { fullDate, when } from '../words.ts';
  import { MOST_FOUND } from './find.ts';
  import { Problems, readLine } from './levels.ts';
  import { Reading } from './reading.svelte.ts';
  import Strip from './Strip.svelte';
  import Table from './Table.svelte';
  import Toggle from './Toggle.svelte';

  /** Reads one text file for as long as it is mounted. `tools` are more switches for its bar. */
  let { file, tools, facts = $bindable(null) }: { file: ScratchFile; tools?: Snippet; facts?: Facts | null } = $props();

  const reading = untrack(() => new Reading(file));
  const isSheet = /^[ct]sv$/.test(extensionOf(untrack(() => file.file)));
  let asTable = $state(isSheet && localStorage.getItem('reader.table') !== 'off');
  let rows = $state(0);
  let field: HTMLInputElement | undefined = $state();
  let typed = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;

  const { whole, from, to, size } = $derived(reading);
  const found = $derived(reading.places.length);
  const matches = $derived(found ? `${reading.at.toLocaleString('en')} of ${found >= MOST_FOUND ? `${MOST_FOUND.toLocaleString('en')}+` : found.toLocaleString('en')}` : 'No matches');
  /** Read aloud after a search or a step, not with every line that a log gets. */
  const told = $derived((void [reading.query, reading.now], untrack(() => matches)));
  const part = $derived(whole || reading.phase !== 'open' ? '' : from === 0 ? `The first ${formatBytes(to)} of ${formatBytes(size)}` : reading.atEnd ? `The last ${formatBytes(size - from)} of ${formatBytes(size)}` : `${formatBytes(to - from)} from the middle of ${formatBytes(size)}`);
  const story = $derived.by(() => {
    if (reading.anew) return 'Written anew, this is what it says now';
    if (reading.following) return reading.live ? 'New lines appear by themselves. Scroll up to stop' : `Nothing new since ${fullDate(reading.modified)}`;
    if (reading.paused) return `Following stopped at ${when(reading.paused.at)}, when ${reading.paused.why}`;
    return 'New lines are added at the end while you read';
  });
  const problems = $derived([
    { kind: 'error' as const, list: reading.errors, one: 'error', icon: Wrong },
    { kind: 'warn' as const, list: reading.warnings, one: 'warning', icon: Warn },
  ].filter(({ list }) => list.length > 0));
  const lastLines = $derived.by(() => {
    const log = new Problems();
    const first = reading.before + reading.shown - reading.last.length + 1;
    return reading.last.map((text, i) => {
      const seen = readLine(text);
      return { number: first + i, level: log.next(text, seen).level, time: text.slice(0, seen.time), rest: text.slice(seen.time) };
    });
  });

  $effect(() => {
    facts = {
      lines: reading.lines, bytes: size, modified: reading.modified, other: reading.phase === 'other', gone: reading.gone,
      copy: reading.phase !== 'open' ? null
        : reading.chosen ? { label: 'Copy the selection', done: 'Selection copied', text: () => reading.chosenText() }
        : whole ? { label: 'Copy the text', done: reading.pretty ? 'Copied as it is shown here' : 'Copied', text: () => reading.text() }
        : { label: `Copy the loaded part, ${formatBytes(to - from)}`, done: `${formatBytes(to - from)} of ${formatBytes(size)} copied`, text: () => reading.text() },
    };
  });
  // Whoever came from a search finds the same words here, if they are in the text.
  $effect(() => {
    if (reading.phase !== 'open') return;
    untrack(() => {
      if (reading.query || typed) return;
      reading.find(store.query.trim(), true);
      typed = reading.query;
    });
  });
  $effect(() => () => clearTimeout(timer));

  function look(): void {
    clearTimeout(timer);
    timer = setTimeout(search, to - from > 4_000_000 ? 140 : 0);
  }
  function search(): void {
    clearTimeout(timer);
    timer = undefined;
    reading.find(typed);
  }
  /** What was typed a moment ago is looked for before anything is done with it. */
  function go(step: 1 | -1): void {
    if (timer) search();
    reading.go(step);
  }
  function clear(): void {
    typed = '';
    reading.find('');
    field?.focus();
  }
  /** The button goes away while it works, so whoever pressed it goes on in the field. */
  function lookOn(): void {
    field?.focus();
    if (timer) search();
    void reading.findOn();
  }
  let follower: HTMLButtonElement | undefined = $state();
  function press({ detail }: MouseEvent): void {
    if (detail > 1) return; // A double click means what a click does. Its second press would take that back.
    if (reading.following) reading.pause('you pressed the button');
    else reading.follow();
  }
  /** It goes away with this, and the keyboard goes on at the button that stays. */
  function dock({ detail }: MouseEvent): void {
    if (!detail) follower?.focus();
    reading.follow();
  }
  function fieldKeys(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      go(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (typed) clear();
      else (asTable ? field?.closest('.reader')?.querySelector<HTMLElement>('.table') : reading.view)?.focus();
    }
  }
  /** Taken before anything else sees them: with a text open, Find means find in it. */
  $effect(() => on(window, 'keydown', (event) => {
    if (store.viewer || store.question || document.querySelector('dialog[open]')) return;
    const held = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (key === 'f' && held && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      const words = reading.chosen ? reading.chosenText() : '';
      if (words && words.length < 120 && !words.includes('\n')) {
        typed = words;
        reading.find(words);
      }
      reading.unchoose();
      field?.focus();
      field?.select();
    } else if (typed && (key === 'f3' || (key === 'g' && held))) {
      event.preventDefault();
      go(event.shiftKey ? -1 : 1);
    }
  }, { capture: true }));

  function setTable(value: boolean): void {
    asTable = value;
    localStorage.setItem('reader.table', value ? 'on' : 'off');
  }
</script>

{#snippet jumpTo(kind: 'error' | 'warn', list: number[], one: string, Icon: typeof Wrong)}
  <button class={['button quiet jump', kind]} title="{part ? `${count(list.length, one)} in the loaded part. ` : ''}Go to the next {one}. With Shift, to the one before" aria-label="{count(list.length, one)}{part ? ' in the loaded part' : ''}, go to the next" onclick={(event) => reading.problem(kind, event.shiftKey)}><Icon size={16} /><b>{list.length.toLocaleString('en')}</b><span class="word">{list.length === 1 ? one : `${one}s`}</span></button>{#if part && !reading.query && kind === problems.at(-1)?.kind}<span class="word loaded">in this part</span>{/if}
{/snippet}

<section class="reader" aria-label="Text">
  {#if reading.failed}
    <Failed error={reading.failed} />
  {:else if reading.phase !== 'other'}
    <div class="tools">
      <div class={['find', { used: reading.query }]}>
        <SearchIcon size={18} color="var(--muted)" />
        <input bind:this={field} bind:value={typed} oninput={look} onkeydown={fieldKeys} aria-label="Find in this file" placeholder="Find in this file" spellcheck="false" />
        {#if reading.query}
          <span class="count">{matches}</span>
          <button title="Previous match (Shift+Enter)" aria-label="Previous match" disabled={!found} onclick={() => go(-1)}><Previous size={18} /></button>
          <button title="Next match (Enter)" aria-label="Next match" disabled={!found} onclick={() => go(1)}><Next size={18} /></button>
          <button title="Clear (Esc)" aria-label="Clear what is searched" onclick={clear}><X size={18} /></button>
        {/if}
        <span class="hidden" role="status">{reading.query && told}</span>
      </div>
      {#each problems as { kind, list, one, icon } (kind)}{@render jumpTo(kind, list, one, icon)}{/each}
      <span class="switches">
        {@render tools?.()}
        {#if reading.pretty !== null}<Toggle label="Pretty" title="Shows a line for every value. The file stays as it is" on={reading.pretty} onchange={(value) => reading.setPretty(value)} />{/if}
        {#if isSheet}<Toggle label="Table" on={asTable} onchange={setTable} />{/if}
        {#if !asTable}<Toggle label="Wrap" title="Breaks long lines at the edge" on={reading.wrap} onchange={(value) => reading.setWrap(value)} />{/if}
      </span>
      {#if part && reading.query}
        <p class="partly small soft">
          {#if reading.looking !== null}Looking through the rest, {Math.round(reading.looking * 100)} % <button class="link" onclick={() => (reading.looking = null)}>Stop</button>
          {:else if reading.nowhere}Nothing in the rest of the file
          {:else}Looked in the loaded part only, {formatBytes(to - from)} of {formatBytes(size)} <button class="link" onclick={lookOn}>Look in the rest</button>{/if}
        </p>
      {/if}
    </div>

    <div class="well">
      <div class={['text', { away: asTable }]} {@attach (node) => untrack(() => reading.start(node))}></div>
      {#if reading.phase === 'opening'}<div class="opening" aria-hidden="true">{#each [62, 84, 47, 71, 90, 38, 66] as wide, i (i)}<span class="wait" style:width="{wide}%"></span>{/each}</div>
      {:else if asTable}<Table {reading} bind:count={rows} />
      {:else}<Strip {reading} />{/if}
      {#if reading.phase === 'open' && size === 0}<p class="empty soft"><strong>This file is empty</strong>Whatever is written to it shows up here.</p>{/if}
    </div>

    {#if reading.paused && reading.added > 0 && reading.atEnd && !asTable}
      <button class="dock" title="Go to the end and follow" style:--digits={Math.max(3, String(lastLines.at(-1)?.number ?? '').length)} onclick={dock}>
        {#each lastLines as { number, level, time, rest } (number)}<span class={['line', level]}><span class="no">{number}</span><span class="time">{time}</span>{rest}</span>{/each}
      </button>
    {/if}

    <footer>
      {#if reading.gone}
        <span class="gone"><Gone size={18} /><strong>This file has been deleted</strong></span><p class="story">This is what was read before</p>
      {:else}
        {#if reading.tails && !asTable}
          <button class={['button', { now: reading.following && reading.live, primary: !reading.following && reading.added > 0 }]} aria-pressed={reading.following || undefined} bind:this={follower} onclick={press}>
            {#if reading.following}<span class={['dot', reading.live ? 'beats' : 'off']}></span>Following
            {:else}<Down size={18} />{#if reading.added > 0}{reading.atEnd ? '' : 'More than '}{count(reading.added, 'new line')}{:else}Follow{/if}{/if}
          </button>
          <p class={['story', { besides: part }]}>{story}</p>
        {:else if asTable}<p class="story">{reading.shown > 1 ? count(rows, 'row') : ''}</p>
        {:else if reading.anew}<p class="story">{story}</p>{/if}
        {#if part}<p class="part"><span class="one-line">{part}</span><button class="link" onclick={() => reading.more(from > 0 ? 'before' : 'after')}>{from > 0 ? 'Load earlier' : 'Load more'}</button></p>{/if}
      {/if}
      <span class="ends">
        {#if !asTable}
          <button class="button quiet" title="Go to the start (Home)" onclick={() => reading.toStart()}><Up size={18} /><span class="word">Start</span></button>
          <button class="button quiet" title="Go to the end (End)" onclick={() => reading.follow()}><Down size={18} /><span class="word">End</span></button>
        {/if}
      </span>
    </footer>
  {/if}
</section>

<style>
  .reader { flex: 1; min-height: 0; display: flex; flex-direction: column; container: reader / size; }
  .tools { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 10px 14px; }
  .find { flex: 1 1 200px; min-width: 0; display: flex; align-items: center; gap: 2px; height: 38px; padding: 0 4px 0 12px; border-radius: 8px; background: var(--well); }
  .find:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .find:has(button:focus-visible) { box-shadow: none; }
  input { flex: 1; width: 64px; min-width: 0; height: 100%; margin-left: 8px; background: none; border: 0; outline: 0; }
  input::placeholder { color: var(--muted); }
  .count { flex: none; padding: 0 8px; font-size: 14px; color: var(--soft); white-space: nowrap; }
  .find button { flex: none; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 6px; color: var(--soft); }
  .find button:hover:not(:disabled) { background: var(--raised); color: var(--ink); }
  .find button:disabled { color: var(--off); }
  .jump { gap: 7px; }
  .jump b { font-weight: 700; }
  .jump:hover:not(:disabled) .word { color: var(--ink); }
  .jump.error { color: var(--danger-soft); }
  .jump.warn { color: var(--warn); }
  .jump .word { color: var(--soft); margin-left: -2px; }
  .switches { flex: none; display: flex; align-items: center; gap: 8px; margin-left: auto; }
  .switches:empty { display: none; }
  .partly { flex: 1 0 100%; padding-left: 12px; }

  .well { position: relative; flex: 1; min-height: 0; margin: 0 14px; display: flex; border-radius: 8px; background: var(--well); overflow: hidden; }
  .text { flex: 1; min-width: 0; min-height: 0; }
  .text > :global(div) { height: 100%; }
  /* Still laid out: an editor that has no size takes every line for visible, and draws them all. */
  .away { position: absolute; inset: 0; visibility: hidden; }
  .opening { position: absolute; inset: 0; padding: 18px 24px; display: grid; align-content: start; gap: 12px; animation: appear 0.3s 0.2s both; }
  .opening span { height: 12px; border-radius: 4px; }
  @keyframes appear { from { opacity: 0; } }
  .empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 4px; text-align: center; pointer-events: none; }
  .empty strong { color: var(--ink); font-size: 18px; }

  .dock { flex: none; display: none; margin: 4px 14px 0; padding: 7px 16px 8px 0; border-radius: 8px; background: var(--well); font: 14px/22px var(--mono); color: var(--reading); }
  .dock:hover { background: var(--surface); }
  .line { display: block; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  .no { display: inline-block; min-width: calc(var(--digits) * 1ch + 18px); margin-right: 14px; text-align: right; color: var(--live); }
  .time, .debug { color: var(--muted); }
  .line.warn { color: var(--warn); }
  .line.error { color: var(--danger-soft); }
  @container reader (min-height: 480px) { .dock { display: grid; } }

  footer { flex: none; display: flex; align-items: center; gap: 14px; min-height: 60px; padding: 10px 14px; }
  .now { background: var(--live-deep); }
  .now:hover:not(:disabled) { background: color-mix(in srgb, var(--live-deep), var(--live) 14%); }
  .dot.off { background: var(--muted); }
  .story { flex: 1 1 auto; min-width: 0; font-size: 14px; color: var(--soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .loaded { margin-left: -4px; color: var(--muted); font-size: 14px; white-space: nowrap; }
  .part { flex: 0 1 auto; min-width: 0; display: flex; gap: 10px; font-size: 14px; color: var(--soft); white-space: nowrap; }
  .gone { flex: none; display: flex; align-items: center; gap: 8px; color: var(--warn); }
  .gone strong { font-weight: 600; }
  .ends { flex: none; margin-left: auto; display: flex; gap: 2px; }
  /* Room for the word itself, whatever stands beside it. */
  @container reader (min-width: 370px) { .find { min-width: min-content; } }
  @container reader (max-width: 940px) { .besides { display: none; } }
  @container reader (max-width: 760px) { .jump .word { display: none; } }
  @container reader (max-width: 560px) {
    .tools { padding: 8px 10px; }
    .find { flex-basis: 140px; }
    .find.used { flex-basis: 250px; }
    .well, .dock { margin-inline: 10px; }
    footer { padding: 8px 10px; gap: 10px; min-height: 52px; }
    .story:not(.besides) { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; line-height: 18px; }
    .ends .word { display: none; }
    .ends .button { width: 36px; padding: 0; }
  }
</style>
