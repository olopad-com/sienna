<script lang="ts">
  import FolderX from '@lucide/svelte/icons/folder-x';
  import type { Hit, Item, ItemKind, ScratchFile } from '../core/types.ts';
  import Row from './Row.svelte';
  import { tick } from 'svelte';
  import { store, viewOf } from './store.svelte.ts';

  const PAGE = 120;
  const FEW = { note: 6, conversation: 6, file: 6 } as const;
  const TITLES = { note: 'Memory notes', conversation: 'Conversations', file: 'Scratchpad files' } as const;
  let shown = $state(PAGE);

  interface Group {
    kind: ItemKind;
    total: number;
    rows: Hit[];
  }
  const plain = (item: Item): Hit => ({ item, before: '', match: '', after: '', count: 0, message: null });
  const groups = $derived.by((): Group[] => {
    const { results, lists, kind } = store;
    const all: Group[] = results
      ? [{ kind: 'note', total: results.totals.note, rows: results.notes }, { kind: 'conversation', total: results.totals.conversation, rows: results.conversations }, { kind: 'file', total: results.totals.file, rows: results.files }]
      : lists
        ? [{ kind: 'note', total: lists.notes.length, rows: lists.notes.map(plain) }, { kind: 'conversation', total: lists.conversations.length, rows: lists.conversations.map(plain) }, { kind: 'file', total: lists.filesTotal ?? lists.files.length, rows: lists.files.map(plain) }]
        : [];
    return all.filter((one) => one.total && (kind === 'all' || kind === one.kind)).map((one) => ({ ...one, rows: one.rows.slice(0, kind === 'all' ? FEW[one.kind] : shown) }));
  });
  const waiting = $derived(!store.results && !store.lists);
  const counting = $derived(!store.results && store.lists?.filesTotal === null);
  const help = $derived(store.searching || store.projectId || store.kind !== 'all' ? [] : store.lost);
  const images = (rows: Hit[]): Hit[] => rows.filter((one) => (one.item as ScratchFile).look === 'image');
  const others = (rows: Hit[]): Hit[] => rows.filter((one) => (one.item as ScratchFile).look !== 'image');

  let scroller: HTMLElement | undefined = $state();
  $effect(() => {
    void [store.kind, store.projectId, store.query];
    shown = PAGE;
    scroller?.scrollTo(0, 0);
  });

  const more = (node: HTMLElement): (() => void) => {
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && (shown += PAGE), { rootMargin: '600px' });
    watch.observe(node);
    return () => watch.disconnect();
  };

  /** Tab stops once in the list: at the row last used, the one that is open, or the first. */
  let used = $state('');
  const stop = $derived.by(() => {
    const items = groups.flatMap((one) => one.rows.map((hit) => hit.item));
    const all = [...help.map((one) => one.id), ...items.map((one) => one.path)];
    return all.includes(used) ? used : (items.find((one) => store.isOpen(one))?.path ?? all[0]);
  });

  /** Puts the keyboard in the page that was just opened, once it is there. */
  async function read(): Promise<void> {
    await tick();
    for (let i = 0; i < 60; i++) {
      const title = document.querySelector<HTMLElement>('main h1');
      if (title) {
        title.tabIndex = -1;
        return title.focus();
      }
      await new Promise(requestAnimationFrame);
    }
  }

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
    next?.click();
  }
  const choose = (hit: Hit): void => store.open(viewOf(hit.item, hit.message));
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section aria-label="Results" bind:this={scroller} onkeydown={keys} onfocusin={(event) => (used = (event.target as HTMLElement).dataset.row ?? used)}>
  {#if waiting}
    {#each { length: 9 }, i (i)}<div class="wait" style:height="54px" style:margin="0 0 6px"></div>{/each}
  {/if}

  {#if help.length}
    <h2>Need attention</h2>
    {#each help.slice(0, 4) as project (project.id)}
      <button class="help" data-row={project.id} tabindex={stop === project.id ? 0 : -1} onclick={() => store.open({ at: 'project', projectId: project.id })} aria-current={store.view.at === 'project' && store.view.projectId === project.id}>
        <span class="warn"><FolderX size={20} /></span>
        <span class="words"><strong class="one-line">{store.name(project.id)}</strong><span class="one-line small">{project.memoryLink?.broken ? 'The memory it shares is gone' : 'Its folder was renamed, moved or deleted'}</span></span>
      </button>
    {/each}
    {#if help.length > 4}<p class="muted small rest">and {help.length - 4} more, marked in the list of projects</p>{/if}
  {/if}

  {#each groups as group (group.kind)}
    <h2>{TITLES[group.kind]}</h2>
    {#if group.kind === 'file'}
      {#if images(group.rows).length}
        <div class="pictures">{#each images(group.rows) as hit (hit.item.path)}<Row {hit} stop={stop === hit.item.path} onclick={() => choose(hit)} />{/each}</div>
      {/if}
      {#each others(group.rows) as hit (hit.item.path)}<Row {hit} stop={stop === hit.item.path} onclick={() => choose(hit)} />{/each}
    {:else}
      {#each group.rows as hit (hit.item.path)}<Row {hit} stop={stop === hit.item.path} onclick={() => choose(hit)} />{/each}
    {/if}
    {#if store.kind === 'all' && group.total > group.rows.length}
      <button class="button quiet all" onclick={() => (store.kind = group.kind)}>Show all {group.total.toLocaleString('en')}</button>
    {:else if store.kind !== 'all' && group.rows.length >= shown}
      <div {@attach more}></div>
    {/if}
  {/each}

  {#if !waiting && counting && (store.kind === 'file' || !groups.length)}
    {#each { length: 4 }, i (i)}<div class="wait" style:height="54px" style:margin="0 0 6px"></div>{/each}
  {:else if !waiting && !groups.length && !help.length}
    <div class="none">
      {#if store.searching}
        <strong>Nothing found for “{store.query.trim()}”</strong>
        <p class="soft">Every word has to appear. Try fewer words{store.projectId ? ', or search all projects' : ''}.</p>
        {#if store.projectId}<button class="button on-raised" onclick={() => store.within(null)}>Search all projects</button>{/if}
      {:else if store.kind === 'file'}
        <strong>No scratchpad files</strong>
        <p class="soft">Claude puts temporary work here: scripts, pictures, drafts. The system empties it now and then.</p>
      {:else}
        <strong>Nothing here yet</strong>
        <p class="soft">When Claude writes something down for this project, it appears here.</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  section { container-type: inline-size; min-width: 0; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; background: var(--surface); border-radius: 16px; padding: 14px 4px 14px 14px; }
  h2 { font-size: 14px; font-weight: 500; letter-spacing: 0; color: var(--muted); padding: 20px 12px 6px; }
  h2:first-child { padding-top: 4px; }
  .help { width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 8px; }
  .help:hover { background: var(--raised); }
  .help:focus-visible { outline-offset: -2px; }
  .help[aria-current='true'] { background: var(--chosen); }
  .help .small { color: var(--muted); }
  .help[aria-current='true'] .small { color: var(--chosen-soft); }
  .warn { color: var(--warn); display: grid; }
  .words { display: grid; min-width: 0; }
  strong { font-weight: 600; }
  .rest { padding: 6px 12px; }
  .pictures { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; padding: 0 4px 8px 12px; }
  .all { margin-top: 2px; padding: 0 12px; }
  .none { padding: 18px 14px; display: grid; gap: 8px; justify-items: start; }
</style>
