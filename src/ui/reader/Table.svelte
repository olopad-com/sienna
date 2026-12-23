<script lang="ts">
  import { readingKeys } from '../reading-keys.ts';
  import { cellsOf, isNumber, rowsOf, separatorOf } from './csv.ts';
  import { firstFrom, patternOf } from './find.ts';
  import type { Reading } from './reading.svelte.ts';

  /** A table as a table. Only the rows on screen are drawn, so a long one costs no more than a short one. */
  let { reading, count = $bindable(0) }: { reading: Reading; count?: number } = $props();

  const ROW = 32;
  const SPARE = 6;
  /** A browser can't scroll much further than this. */
  const MOST = 900_000;
  let box: HTMLElement | undefined = $state();
  let height = $state(0);
  let top = $state(0);

  const text = $derived((void reading.version, reading.text()));
  const separator = $derived(separatorOf(text, reading.file.file));
  const rows = $derived(rowsOf(text, separator, true, reading.atEnd));
  const cells = (row: number): string[] => cellsOf(text.slice(rows[row] ?? 0, rows[row + 1] ?? text.length), separator);
  /** The names of the columns are in the first row of the file, which may not be loaded. */
  const named = $derived(reading.from === 0 && rows.length > 0);
  const skip = $derived(named ? 1 : 0);
  const total = $derived(Math.max(0, Math.min(MOST, rows.length - skip)));
  $effect(() => {
    count = total;
  });
  const sample = $derived(Array.from({ length: Math.min(200, total) }, (_, i) => cells(skip + (i < 100 ? i : Math.floor((i / 200) * total)))));
  const names = $derived.by(() => {
    const head = cells(0);
    // Some rows have more cells than the first.
    const most = Math.max(head.length, ...sample.map((row) => row.findLastIndex((cell) => cell !== '') + 1));
    return Array.from({ length: most }, (_, i) => (named ? head[i] : undefined) ?? `Column ${i + 1}`);
  });
  const columns = $derived(names.map((name, i) => {
    const values = sample.map((row) => row[i] ?? '').filter(Boolean);
    return { number: values.length > 0 && values.every(isNumber), wide: Math.min(46, Math.max(5, name.length, ...values.map((value) => value.length))) };
  }));
  const grid = $derived(`${String(total).length + 4}ch ${columns.map(({ wide }) => `calc(${wide + 1}ch + 28px)`).join(' ')} 1fr`);
  const first = $derived(Math.max(0, Math.floor(top / ROW) - SPARE));
  const seen = $derived(Array.from({ length: Math.max(0, Math.min(total - first, Math.ceil(height / ROW) + SPARE * 2)) }, (_, i) => first + i));
  const pattern = $derived(patternOf(reading.query));
  const rowNow = $derived(reading.now === null ? -1 : firstFrom(rows, reading.now + 1) - 1 - skip);

  /** The cell in pieces, every second of which is a match. */
  const pieces = (cell: string): string[] => (pattern ? cell.split(new RegExp(`(${pattern.source})`, 'giu')) : [cell]);

  $effect(() => {
    if (!box || rowNow < 0) return;
    const at = rowNow * ROW;
    if (at < box.scrollTop || at > box.scrollTop + box.clientHeight - ROW * 3) box.scrollTop = at - box.clientHeight / 2;
  });
  function scrolled(): void {
    if (!box) return;
    top = box.scrollTop;
    if (!reading.atEnd && box.scrollHeight - box.clientHeight - top < box.clientHeight * 2) reading.more('after');
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="table" role="table" aria-label="Table of {reading.file.file}" aria-rowcount={total + 1} tabindex="0" bind:this={box} bind:clientHeight={height} onscroll={scrolled} style:--grid={grid} {@attach readingKeys()}>
  <div class="row head" role="row" aria-rowindex={1}>
    <span class="no"></span>
    {#each names as name, i (i)}<span role="columnheader" class={{ number: columns[i]?.number }} title={name}>{name}</span>{/each}
  </div>
  <div class="body" style:height="{total * ROW}px">
    {#each seen as row (row)}
      <div class={['row', { now: row === rowNow }]} role="row" aria-rowindex={row + 2} style:transform="translateY({row * ROW}px)">
        <span class="no">{row + 1}</span>
        {#each cells(row + skip) as cell, i (i)}<span role="cell" class={{ number: columns[i]?.number }} title={cell.length > 40 ? cell : undefined}>{#each pieces(cell) as piece, at (at)}{#if at % 2}<mark>{piece}</mark>{:else}{piece}{/if}{/each}</span>{/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .table { position: relative; flex: 1; min-width: 0; overflow: auto; font-size: 14px; border-radius: 8px; color: var(--reading); }
  .table:focus-visible { outline-offset: -2px; }
  .row { display: grid; grid-template-columns: var(--grid); grid-auto-flow: column; grid-auto-columns: max-content; min-width: 100%; width: max-content; height: 32px; align-items: center; }
  .row > span { padding: 0 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .head { position: sticky; top: 0; z-index: 2; height: 40px; background: var(--surface); color: var(--ink); font-weight: 600; }
  .body { position: relative; min-width: max-content; }
  .body .row { position: absolute; top: 0; left: 0; }
  .body .row:nth-child(even) { background: none; }
  .body .row:hover > span { background: var(--surface); line-height: 32px; }
  .no { position: sticky; left: 0; color: var(--muted); text-align: right; background: var(--well); line-height: 32px; }
  .head .no { background: var(--surface); align-self: stretch; }
  .number { text-align: right; }
  .now > span { background: var(--chosen); color: var(--ink); line-height: 32px; }
  mark { background: color-mix(in srgb, var(--accent) 38%, transparent); color: var(--ink); border-radius: 3px; }
  .now mark { background: var(--accent); color: var(--on-accent); font-weight: 600; }
</style>
