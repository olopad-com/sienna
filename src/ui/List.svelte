<script lang="ts">
  import { tick } from 'svelte';
  import type { Conversation, Hit, Item, ItemKind, ScratchFile } from '../core/types.ts';
  import type { Left } from '../shared/api.ts';
  import { LOST, noteKind } from './kinds.ts';
  import Glyph from './parts/Glyph.svelte';
  import Total from './parts/Total.svelte';
  import Row from './Row.svelte';
  import { read } from './reading-keys.ts';
  import { store, viewOf } from './store.svelte.ts';
  import { byPeriod } from './words.ts';

  const PAGE = 120;
  const FEW = 6;
  const TITLES = { note: 'Memory notes', conversation: 'Conversations', file: 'Files' } as const;
  let shown = $state(PAGE);

  interface Group {
    kind: ItemKind;
    /** Null while they are being counted. */
    total: number | null;
    /** Under one heading each: the kind, or a stretch of time. */
    parts: { name: string; rows: Hit[] }[];
  }
  const plain = (item: Item): Hit => ({ item, before: '', match: '', after: '', count: 0, message: null });
  const groups = $derived.by((): Group[] => {
    const { results, lists, kind, noteType } = store;
    const list = (of: ItemKind): { total: number | null; rows: Hit[] } => {
      if (results) return { total: results.totals[of], rows: of === 'note' ? results.notes : of === 'conversation' ? results.conversations : results.files };
      if (!lists) return { total: 0, rows: [] };
      if (of === 'conversation') return { total: lists.conversations.length, rows: lists.conversations.map(plain) };
      if (of === 'file') return { total: store.sum?.files ?? null, rows: lists.files.slice(0, FEW).map(plain) };
      const notes = noteType && kind === 'note' ? lists.notes.filter((one) => one.type === noteType) : lists.notes;
      return { total: notes.length, rows: notes.map(plain) };
    };
    return (['note', 'conversation', 'file'] as const).filter((of) => kind === 'all' || kind === of).map((of): Group => {
      const { total, rows } = list(of);
      const some = rows.slice(0, kind === 'all' ? FEW : shown);
      if (results || kind === 'all') return { kind: of, total, parts: [{ name: TITLES[of], rows: some }] };
      // Claude's own lists of notes stand apart: they would break the order of time.
      const isIndex = (hit: Hit): boolean => hit.item.kind === 'note' && hit.item.type === 'index';
      const indexes = some.filter(isIndex);
      const parts = byPeriod(some.filter((hit) => !isIndex(hit)), (hit) => hit.item.modified);
      if (indexes.length) parts[isIndex(some[0]!) ? 'unshift' : 'push']({ name: 'Read first', rows: indexes });
      return { kind: of, total, parts };
    }).filter((one) => one.total !== 0);
  });
  const rowsOf = (group: Group): Hit[] => group.parts.flatMap((one) => one.rows);
  const waiting = $derived(!store.results && !store.lists);
  /** Their number is known sooner than which of them are the newest. */
  const counting = $derived(!store.results && store.lists?.counted === false);
  const help = $derived(store.searching || store.projectId || store.kind !== 'all' ? [] : store.lost);
  const elsewhere = $derived(store.results ? Object.values(store.results.totals).reduce((sum, one) => sum + one, 0) : 0);
  const isImage = (hit: Hit): boolean => (hit.item as ScratchFile).look === 'image' && hit.item.bytes > 0;

  /** What each conversation left behind, as far as the lists go. */
  const leftBy = (item: Item): Left | undefined => (item.kind === 'conversation' ? store.lists?.left[(item as Conversation).sessionId] : undefined);

  let scroller: HTMLElement | undefined = $state();
  $effect(() => {
    void [store.kind, store.noteType, store.projectId, store.query];
    shown = PAGE;
    scroller?.scrollTo(0, 0);
  });

  // It comes back in the place of a page that had the keyboard.
  $effect(() => {
    if (store.listing) void tick().then(() => document.activeElement === document.body && scroller?.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus({ preventScroll: true }));
  });

  // A row that is taken away, or moved because it was written to, loses the keyboard.
  let held = false;
  $effect.pre(() => {
    void groups;
    held = scroller?.contains(document.activeElement) ?? false;
  });
  $effect(() => {
    void groups;
    if (held && document.activeElement === document.body) scroller?.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus({ preventScroll: true });
  });

  const more = (node: HTMLElement): (() => void) => {
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && (shown += PAGE), { rootMargin: '600px' });
    watch.observe(node);
    return () => watch.disconnect();
  };

  /** Tab stops once in the list: at the row last used, the one that is open, or the first. */
  let used = $state('');
  const stop = $derived.by(() => {
    const items = groups.flatMap((one) => rowsOf(one).map((hit) => hit.item));
    const all = [...help.map((one) => one.id), ...items.map((one) => one.path)];
    return all.includes(used) ? used : (items.find((one) => store.isOpen(one))?.path ?? all[0]);
  });

  /** The arrow keys walk the list and open what they land on. Enter goes on to read it. */
  function keys(event: KeyboardEvent): void {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (event.key === 'Enter' && row) {
      event.preventDefault();
      row.click();
      return void read();
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !scroller) return;
    const rows = [...scroller.querySelectorAll<HTMLElement>('[data-row]')];
    const next = rows[rows.indexOf(document.activeElement as HTMLElement) + step];
    event.preventDefault();
    if (!next && step < 0) return document.querySelector<HTMLElement>('search input')?.focus();
    next?.focus();
    // Where the page takes the place of the list, only Enter opens it.
    if (!document.querySelector('main')?.checkVisibility({ visibilityProperty: true })) return;
    // Away from a page that is not one of these, it is a step: Back has to lead there again.
    walking = rows.some((one) => one.ariaCurrent === 'true');
    next?.click();
    walking = false;
  }
  let walking = false;
  const choose = (hit: Hit): void => store.open(viewOf(hit.item, hit.message), walking);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section aria-label="Results" bind:this={scroller} onkeydown={keys} onfocusin={(event) => (used = (event.target as HTMLElement).dataset.row ?? used)}>
  {#if waiting}
    {#each { length: 9 }, i (i)}<div class="wait" style:height="54px" style:margin="0 0 6px"></div>{/each}
  {/if}

  {#if help.length}
    <h2>Need attention</h2>
    {#each help.slice(0, 4) as project (project.id)}
      <button class="help k-lost" data-row={project.id} tabindex={stop === project.id ? 0 : -1} onclick={() => store.open({ at: 'project', projectId: project.id }, walking)} aria-current={store.view.at === 'project' && store.view.projectId === project.id}>
        <Glyph kind={LOST} />
        <span class="words"><strong class="one-line">{store.name(project.id)}</strong><span class="small">{project.memoryLink?.broken ? 'The memory it shares is gone' : 'Its folder was renamed, moved or deleted'}</span></span>
      </button>
    {/each}
    {#if help.length > 4}<p class="muted small rest">and {help.length - 4} more, marked in the list of projects</p>{/if}
  {/if}

  {#if store.noteType && !store.searching}
    <p class="only"><span class="tone k-{noteKind(store.noteType).tone}">{noteKind(store.noteType).word}</span><button class="link small" onclick={() => store.choose('note')}>Show all notes</button></p>
  {/if}
  {#each groups as group (group.kind)}
    {const rest = $derived((group.total ?? 1) - rowsOf(group).length)}
    {#each group.parts as part, i (part.name)}
      <h2>
        {part.name}
        {#if store.kind === 'all' || store.searching}<span class="n"><Total n={group.total} /></span>{/if}
        {#if !i && store.kind === 'all' && rest > 0}<button class="link small" onclick={() => store.choose(group.kind)} aria-label="Show all {TITLES[group.kind].toLowerCase()}">Show all</button>{/if}
      </h2>
      {const pictures = $derived(group.kind === 'file' ? part.rows.filter(isImage) : [])}
      {#if pictures.length}
        <div class="pictures">{#each pictures as hit (hit.item.path)}<Row {hit} picture stop={stop === hit.item.path} onclick={() => choose(hit)} />{/each}</div>
      {/if}
      {#each part.rows as hit (hit.item.path)}
        {#if !pictures.includes(hit)}<Row {hit} left={leftBy(hit.item)} stop={stop === hit.item.path} onclick={() => choose(hit)} />{/if}
      {/each}
      {#if group.kind === 'file' && counting}{#each { length: Math.min(FEW, group.total ?? FEW) }, i (i)}<div class="wait" style:height="54px" style:margin="0 0 6px"></div>{/each}{/if}
    {/each}
    {#if store.kind !== 'all' && rowsOf(group).length >= shown}<div {@attach more}></div>{/if}
  {/each}

  {#if !waiting && !groups.length && !help.length}
    <div class="none">
      {#if store.searching}
        <strong>Nothing found for “{store.query.trim()}”</strong>
        <p class="soft">Every word has to appear. Try fewer words{store.projectId ? ', or search all projects' : ''}.</p>
        {#if store.kind !== 'all' && elsewhere}<button class="button" onclick={() => store.choose('all')}>{elsewhere === 1 ? 'Show the one result among the rest' : `Show ${elsewhere.toLocaleString('en')} results among the rest`}</button>{/if}
        {#if store.projectId}<button class="button" onclick={() => store.within(null)}>Search all projects</button>{/if}
      {:else}
        <strong>Nothing here yet</strong>
        <p class="soft">When Claude writes something down for this project, it appears here.</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  section { container-type: inline-size; min-width: 0; min-height: 0; overflow: hidden auto; scrollbar-gutter: stable; background: var(--surface); border-radius: 16px; padding: 16px 2px 16px 12px; }
  h2 { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; font-size: 17px; padding: 26px 12px 8px 10px; }
  h2:first-child { padding-top: 4px; }
  h2 .n { color: var(--muted); font-size: 14px; font-weight: 400; letter-spacing: 0; }
  h2 .link { margin-left: auto; letter-spacing: 0; }
  .only { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 4px 12px 0 10px; font-weight: 600; }
  .only + :global(h2) { padding-top: 16px; }
  .help { --behind: var(--surface); width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: 8px; }
  .help:hover { background: var(--page); }
  .help:focus-visible { outline-offset: -2px; }
  .help[aria-current='true'] { background: var(--chosen); }
  .help .small { color: var(--muted); }
  .help[aria-current='true'] .small { color: var(--chosen-soft); }
  .words { display: grid; min-width: 0; }
  strong { font-weight: 600; }
  .rest { padding: 6px 10px; }
  .pictures { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 4px; padding: 0 4px 6px; }
  .none { padding: 18px 14px; display: grid; gap: 8px; justify-items: start; }
  @container (max-width: 330px) { .help { gap: 10px; padding: 9px 8px; } }
</style>
