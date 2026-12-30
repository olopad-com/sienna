<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import type { Folder, FolderRow, ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { fileKind, folderKind, type Kind } from '../kinds.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import { factsOf, thumb } from '../thumbs.ts';
  import { baseName, expires, fullDate, isSoon, when } from '../words.ts';
  import { Long, spotOf, type LongRow } from './long.svelte.ts';
  import Name from './Name.svelte';
  import { beingWritten, exactly, keyOf, lasting, pixels, sorted, type Column } from './names.ts';
  import { read } from '../reading-keys.ts';
  import { session } from './session.svelte.ts';
  import Small from './Small.svelte';
  import { listen, soundOf } from './sound.ts';
  import Weight from './Weight.svelte';

  let { folder, beside }: { folder: Folder; beside: boolean } = $props();

  interface Row extends LongRow {
    rank: number;
    name: string;
    /** In small next to its name: what it is, the name on the disk, or where a link leads. */
    about: string;
    kind: Kind;
    word: string;
    bytes: number | null;
    modified: number;
    goes: number | null;
    due: number | null;
    inner?: FolderRow;
    file?: ScratchFile;
    live: '' | 'Being written' | 'Open now';
  }
  const COLUMNS: { by: Column; word: string }[] = [{ by: 'name', word: 'Name' }, { by: 'kind', word: 'Kind' }, { by: 'size', word: 'Size' }, { by: 'changed', word: 'Changed' }, { by: 'expires', word: 'Expires' }];
  const RANKS: Partial<Record<FolderRow['type'], number>> = { output: 0, results: 1 };

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 5000);
    return () => clearInterval(timer);
  });

  /** Projects and conversations, above the folders themselves. */
  const upper = $derived(folder.place.sessionId === null);
  const sorting = $derived(session.sorting[upper ? 'upper' : 'inside']);
  // Looking at a file moves its date, also when it is Sienna who draws a small picture of it. For the rest of the day the order stays, for whoever goes through it from the top.
  const firstDates = new Map<string, number>();
  let datesFor = '';
  function dueOf(key: string, goes: number | null): number | null {
    const list = `${keyOf(folder.place)} ${sorting.by} ${sorting.down} ${new Date(now).toDateString()}`;
    if (datesFor !== list) firstDates.clear();
    datesFor = list;
    if (goes !== null && !firstDates.has(key)) firstDates.set(key, goes);
    return firstDates.get(key) ?? null;
  }
  const rows = $derived.by(() => {
    const list: Omit<Row, 'height' | 'due'>[] = [
      ...folder.folders.map((inner) => {
        const kind = folderKind(inner.type);
        const { bytes, modified, goes } = inner;
        const name = inner.type === 'project' ? store.name(inner.place.projectId ?? '') : inner.name;
        const key = keyOf(inner.place);
        return { key, stops: [key], text: name, rank: RANKS[inner.type] ?? 2, name, about: kind.about ?? '', kind, word: kind.word, bytes, modified, goes, inner, live: inner.running ? ('Open now' as const) : ('' as const) };
      }),
      ...folder.files.map((file) => {
        const kind = fileKind(file);
        const real = baseName(file.file);
        const { path: key, bytes, modified, goes } = file;
        const about = file.link !== null ? `leads to ${store.tidy(file.link)}` : file.title ? real : '';
        return { key, stops: [key], text: file.title ?? real, rank: 3, name: file.title ?? real, about, kind, word: kind.word, bytes: file.link === null ? bytes : null, modified, goes, file, live: beingWritten(file, now) ? ('Being written' as const) : ('' as const) };
      }),
    ];
    return sorted(list.map((one) => ({ ...one, due: dueOf(one.key, one.goes) })), sorting).map((one): Row => ({ ...one, height: beside ? (one.live || one.file?.link != null ? 56 : 40) : upper ? 54 : 44 }));
  });
  const open = $derived(rows.find((one) => one.file && store.isOpen(one.file))?.key);
  const long = new Long<Row>(() => ({ rows, spot: spotOf(`folders ${keyOf(folder.place)}`), first: open }));
  // The one that was just opened stays in sight when the list gets narrow, and when it gets wide again.
  $effect(() => {
    if (!beside) long.back();
    else if (open) long.seek(open);
  });

  const sort = (by: Column): void => void (session.sorting[upper ? 'upper' : 'inside'] = { by, down: sorting.by === by ? !sorting.down : by === 'size' || by === 'changed' });

  function choose({ inner, file }: Row, walking = false): void {
    if (inner) store.browse({ place: inner.place });
    else if (file && file.link === null) store.open(viewOf(file), walking);
  }
  function keys(event: KeyboardEvent): void {
    if (event.altKey) return;
    const at = rows.find((one) => one.key === long.stop);
    if (event.key === 'Enter' && beside && at?.key === open) {
      event.preventDefault();
      return void read();
    }
    if (event.key === 'ArrowUp' && rows[0]?.key === long.stop) {
      event.preventDefault();
      return document.querySelector<HTMLElement>('search input')?.focus();
    }
    const to = long.next(event);
    if (to === null) return;
    void long.go(to);
    const row = rows.find((one) => one.key === to);
    // Beside a page, the arrow keys open what they land on.
    if (beside && row?.file && event.key.length > 1) choose(row, true);
  }

  /** What there is to know about it at a glance, next to its kind. */
  function detail({ inner, file }: Row): string {
    if (inner) return inner.files ? count(inner.files, 'file') : inner.files === 0 ? 'empty' : folder.counted ? '' : 'Counting';
    if (!file) return '';
    if (file.link !== null) return 'not followed';
    if (file.look === 'audio') return ((seconds) => (seconds ? lasting(seconds) : ''))(soundOf(file)?.seconds);
    const facts = factsOf(file);
    if (!facts || facts === 'broken') return '';
    return [facts.seconds ? lasting(facts.seconds) : '', file.file.endsWith('.svg') ? '' : pixels(facts)].filter(Boolean).join(', ');
  }
  const until = ({ goes, inner }: Row): string => (goes === null ? (inner && !inner.files ? '' : 'Nothing says when it goes') : `${inner ? 'The first file in it can go' : 'It can go'} from ${fullDate(goes)} on`);
  const hear = (file: ScratchFile | undefined) => (): void => {
    if (file?.look === 'audio') listen(file);
  };
</script>

<!-- A table, of which only the rows near the window are there. -->
<div class={['table', { beside, upper, expiring: sorting.by === 'expires', kinds: sorting.by === 'kind', sizes: sorting.by === 'size' }]} role="table" aria-label="What is in {folder.trail.at(-1)?.name ?? 'here'}" aria-rowcount={rows.length + 1}>
  {#if !beside}
    <div class="heads" role="row">
      {#each COLUMNS as { by, word } (by)}
        <span class={by} role="columnheader" aria-sort={sorting.by !== by ? 'none' : sorting.down ? 'descending' : 'ascending'}>
          <button onclick={() => sort(by)}>{word}{#if sorting.by === by}{#if sorting.down}<ArrowDown size={16} />{:else}<ArrowUp size={16} />{/if}{/if}</button>
        </span>
      {/each}
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroll" {@attach long.watch} onkeydown={keys} onfocusin={(event) => long.used(event)}>
    <div class="all" role="rowgroup" style:height="{long.total}px">
      {#each long.drawn as { row, top, index } (row.key)}
        <div class={['row', 'k-' + row.kind.tone, { chosen: row.key === open, off: row.file?.link != null, last: index === rows.length - 1 }]} role="row" aria-rowindex={index + 2} style:top="{top}px" style:height="{row.height}px" {@attach hear(row.file)}>
          <div class="name" role="cell">
            <button data-row={row.key} tabindex={long.stop === row.key ? 0 : -1} aria-current={row.key === open || undefined} aria-disabled={row.file?.link != null || undefined} onclick={() => choose(row)}>
              <Small file={row.file} kind={row.kind} size={upper && !beside ? 34 : beside ? 26 : 28} now={beside && row.live !== ''} />
              <span class="words"><span class="title"><Name text={row.name} keep={row.file?.title || row.inner?.type === 'session' ? 0 : undefined} />{#if row.about && !beside}<span class="about one-line" title={row.about}>{row.about}</span>{/if}</span>{#if beside && row.live}<span class="live small">{row.live}</span>{:else if beside && row.file?.link != null}<span class="about one-line" title={row.about}>{row.about}</span>{/if}</span>
            </button>
            {#if row.inner?.pictures.length && !beside}
              <span class="glimpse" aria-hidden="true">{#each row.inner.pictures as one (one.path)}{const facts = $derived(factsOf(one))}{#if facts !== 'broken'}<img alt="" class={facts?.behind} {@attach thumb(one.path, one.modified)} />{/if}{/each}</span>
            {/if}
          </div>
          {#if !beside}<div class="kind" role="cell" title={row.word}><span class="tone">{row.word}</span> <span class="detail one-line">{detail(row)}</span></div>{/if}
          <div class="size" role="cell">{#if row.bytes !== null && row.inner?.files !== 0}{formatBytes(row.bytes)}{:else if row.inner && !folder.counted}<span class="wait"></span>{/if}</div>
          {#if !beside}
            <div class="changed" role="cell" title={upper && !folder.counted ? undefined : fullDate(row.modified)}>
              {#if upper && !folder.counted}<span class="wait"></span>
              {:else if row.live}<span class="live"><span class="dot beats"></span>{row.live}</span>{#if row.file}<button class="button follow" tabindex="-1" onclick={() => choose(row)}><ArrowDownToLine size={16} />Follow</button>{/if}
              {:else}<span class="long">{exactly(row.modified)}</span><span class="short">{when(row.modified)}</span>{/if}
            </div>
            <div class={['expires', { soon: isSoon(row.goes, now) }]} role="cell" title={until(row)}>{#if row.goes !== null}{expires(row.goes, now)}{:else if row.inner && !folder.counted}<span class="wait"></span>{/if}</div>
          {/if}
        </div>
      {/each}
    </div>
  </div>
</div>
{#if !beside}<Weight {folder} />{/if}

<style>
  .table { --cols: minmax(0, 1fr) minmax(0, 230px) 92px 218px 146px; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .heads, .row { display: grid; grid-template-columns: var(--cols); align-items: center; }
  .heads { flex: none; height: 40px; padding: 0 16px; font-size: 14px; color: var(--muted); }
  .heads > span { padding: 0 12px; }
  .heads button { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; border-radius: 4px; font-weight: 500; }
  .heads button:hover, .heads [aria-sort$='ending'] { color: var(--ink); }
  .heads [aria-sort$='ending'] button { font-weight: 600; }
  .heads :global(svg) { color: var(--accent); }
  .heads .size { display: grid; justify-content: end; }
  .scroll { flex: 1; min-height: 0; overflow: hidden auto; scrollbar-gutter: stable; padding: 0 4px 12px 16px; }
  .all { position: relative; }
  .row { position: absolute; left: 0; right: 0; border-radius: 8px; color: var(--soft); --behind: var(--page); }
  .row::after { content: ''; position: absolute; inset: auto 0 0; height: 1px; background: var(--raised); }
  .last::after, .chosen::after { display: none; }
  .row:hover { background: var(--raised); --behind: var(--raised); }
  .chosen, .chosen:hover { background: var(--chosen); --behind: var(--chosen); }
  .row > div { min-width: 0; padding: 0 12px; }
  .row .name { height: 100%; display: flex; align-items: center; gap: 12px; }
  .row .name > button { flex: 1 1 auto; min-width: 0; height: 100%; display: flex; align-items: center; gap: 14px; font-weight: 600; color: var(--ink); outline: 0; }
  /* The whole row is the button. */
  .row .name > button::before { content: ''; position: absolute; inset: 0; border-radius: 8px; }
  .row .name > button:focus-visible::before { outline: 2px solid var(--accent); outline-offset: -2px; }
  .off .name > button { cursor: default; }
  .k-asleep .name > button, .off .name > button { color: var(--soft); font-weight: 500; }
  .words { min-width: 0; display: grid; }
  .title { display: flex; align-items: baseline; gap: 12px; min-width: 0; }
  .about { flex: 0 100 auto; min-width: 48px; font-size: 14px; font-weight: 400; color: var(--muted); }
  /* The name comes first: pictures that have no room beside it wrap out of sight. */
  .glimpse { flex: 0 1000000 auto; height: 28px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; overflow: hidden; pointer-events: none; }
  .upper .glimpse { height: 36px; }
  /* The first in a row never wraps, so that is not a picture. */
  .glimpse::before { content: ''; height: 100%; }
  .glimpse img { width: 42px; height: 28px; object-fit: cover; border-radius: 4px; background: var(--raised); }
  .upper .glimpse img { width: 52px; height: 36px; }
  .glimpse .light { background: var(--document); }
  /* What has no room beside the word goes below it. */
  .kind { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 10px; max-height: 40px; overflow: hidden; line-height: 20px; white-space: nowrap; }
  .kind .tone { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
  .k-asleep .kind .tone { font-weight: 500; }
  .detail { flex: 0 1 auto; font-size: 14px; color: var(--muted); }
  .size { text-align: right; white-space: nowrap; }
  .expires { white-space: nowrap; font-size: 14px; }
  .expires::first-letter { text-transform: uppercase; }
  .soon { color: var(--warn); font-weight: 600; }
  .wait { display: inline-block; width: 52px; height: 12px; border-radius: 4px; background: var(--hover); }
  .changed { display: flex; align-items: center; gap: 8px; white-space: nowrap; font-size: 14px; }
  .changed .live { display: flex; align-items: center; gap: 8px; font-weight: 600; }
  .follow { position: relative; min-height: 32px; margin-left: auto; padding: 0 12px 0 10px; font-size: 14px; }
  .row:hover .follow { background: var(--hover); }
  .short { display: none; }

  .beside { --cols: minmax(0, 1fr) auto; }
  .beside .scroll { padding: 8px 0 12px 8px; }
  .beside .row::after { display: none; }
  .beside .row { --behind: var(--surface); }
  .beside .row:hover { --behind: var(--raised); }
  .beside .chosen, .beside .chosen:hover { --behind: var(--chosen); }
  .beside .row > div { padding: 0 8px; }
  .beside .name > button { gap: 10px; font-weight: 500; }
  .beside .chosen .name > button { font-weight: 600; }
  .beside .size { padding-left: 0; font-size: 14px; color: var(--muted); }
  .beside .chosen .size { color: var(--chosen-soft); }

  @container (min-width: 1400px) { .table:not(.beside) { --cols: minmax(0, 1.5fr) minmax(0, 1fr) 120px 280px 170px; } }
  @container (max-width: 1060px) {
    .table:not(.beside) { --cols: minmax(0, 1fr) minmax(0, 176px) 98px 132px 146px; }
    .long, .follow { display: none; }
    .kind .tone { white-space: normal; }
    .short { display: inline; }
    .heads, .table:not(.beside) .scroll { padding-left: 8px; }
    .table:not(.beside) .row:not(.off) .about { display: none; }
    .table:not(.beside) .off .title { display: grid; gap: 0; line-height: 19px; }
  }
  /* What the list is sorted by stays in sight. */
  @container (max-width: 812px) {
    .table:not(.beside) { --cols: minmax(0, 1fr) 98px 124px 146px; }
    .kinds:not(.beside) { --cols: minmax(0, 1fr) minmax(0, 176px) 98px 124px; }
    .table:not(.beside, .kinds) .kind, .kinds .expires { display: none; }
  }
  @container (max-width: 620px) {
    .table:not(.beside) { --cols: minmax(0, 1fr) 98px 146px; }
    .kinds:not(.beside) { --cols: minmax(0, 1fr) minmax(0, 150px) 98px; }
    .glimpse, :is(.expiring, .kinds) .changed, .table:not(.expiring) .expires { display: none; }
  }
  /* That a file is being written says as much: its date has just moved. Only files can be followed. */
  @container (min-width: 331px) and (max-width: 620px) {
    .expiring .row:has(.follow) .expires { display: none; }
    .expiring .row:has(.follow) .changed { display: flex; }
  }
  @container (max-width: 430px) {
    .table:not(.beside) { --cols: minmax(0, 1fr) 146px; }
    .table:not(.beside, .sizes) .size, .sizes .changed { display: none; }
  }
  @container (max-width: 330px) {
    .table:not(.beside) { --cols: minmax(0, 1fr); }
    .table:not(.beside) :is(.kind, .size, .changed, .expires) { display: none; }
  }
  @container (max-width: 260px) { .beside .size { display: none; } .beside { --cols: minmax(0, 1fr); } }
</style>
