<script lang="ts">
  import FilesIcon from '@lucide/svelte/icons/files';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import SearchIcon from '@lucide/svelte/icons/search';
  import SearchX from '@lucide/svelte/icons/search-x';
  import X from '@lucide/svelte/icons/x';
  import type { Folder, ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { SORTS, type FileSort } from '../../shared/sorts.ts';
  import { service } from '../api.svelte.ts';
  import { fileKind, SORT_KINDS, TALK, type Kind } from '../kinds.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import { baseName, byPeriod, fullDate, when } from '../words.ts';
  import Chips, { type Chip } from './Chips.svelte';
  import { Live } from './live.svelte.ts';
  import { Long, spotOf, type LongRow } from './long.svelte.ts';
  import Name from './Name.svelte';
  import { beingWritten, exactly, keyOf, sameFiles, sameTitles } from './names.ts';
  import Nothing from './Nothing.svelte';
  import { read } from '../reading-keys.ts';
  import { session } from './session.svelte.ts';
  import Small from './Small.svelte';

  let { folder, beside }: { folder: Folder; beside: boolean } = $props();

  interface Heading extends LongRow {
    name: string;
    files: number;
  }
  interface Row extends LongRow {
    file: ScratchFile;
    kind: Kind;
    name: string;
    real: string;
    live: boolean;
  }
  type Any = Heading | Row;

  const { place } = $derived(folder);
  const { only } = $derived(store.browsing);
  const id = $derived(keyOf(place));
  const counted = $derived(folder.counted);
  const contains = $derived(session.contains.trim());
  const live = new Live(() => (void counted, { key: `all ${id} ${only ?? ''} ${contains}`, every: 6000, get: () => service.below(JSON.parse(id), 'all', { only, contains }) }), (a, b) => a.total === b.total && a.packages === b.packages && a.counted === b.counted && sameFiles(a.files, b.files) && sameTitles(a.titles, b.titles));
  const files = $derived(live.value?.files ?? []);
  const sorts = $derived(live.value?.sorts);
  const chips = $derived<Chip<FileSort | 'all'>[]>([
    { id: 'all', word: 'All', icon: FilesIcon, files: sorts ? Object.values(sorts).reduce((sum, one) => sum + one, 0) : 0 },
    ...SORTS.filter((sort) => sorts?.[sort] || sort === only).map((sort) => ({ id: sort, ...SORT_KINDS[sort], files: sorts?.[sort] ?? 0 })),
  ]);

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 5000);
    return () => clearInterval(timer);
  });
  const rows = $derived(
    byPeriod(files, (one) => one.modified).flatMap(({ name, rows }): Any[] => [
      { key: `period ${name}`, stops: [], height: 46, name, files: rows.length },
      ...rows.map((file): Row => {
        const real = baseName(file.file);
        return { key: file.path, stops: [file.path], height: beside ? 54 : 44, text: file.title ?? real, file, kind: fileKind(file), name: file.title ?? real, real: file.title ? real : '', live: beingWritten(file, now) };
      }),
    ]),
  );
  const open = $derived(store.view.at === 'file' ? files.find((one) => store.isOpen(one))?.path : undefined);
  const long = new Long<Any>(() => ({ rows, spot: spotOf(live.key), first: open }));
  $effect(() => {
    if (!beside) long.back();
    else if (open) long.seek(open);
  });

  const choose = (file: ScratchFile, walking = false): void => {
    if (file.link === null) store.open(viewOf(file), walking);
  };
  function keys(event: KeyboardEvent): void {
    if (event.altKey) return;
    if (event.key === 'Enter' && beside && long.stop === open) {
      event.preventDefault();
      return void read();
    }
    const to = long.next(event);
    if (to === null) return void (event.key === 'ArrowUp' && document.querySelector<HTMLElement>('search input')?.focus());
    void long.go(to);
    const file = files.find((one) => one.path === to);
    // Away from a page that is not one of these, it is a step: Back has to lead there again.
    if (beside && file && event.key.length > 1) choose(file, open !== undefined);
  }
  let field: HTMLInputElement | undefined = $state();
  function fieldKeys(event: KeyboardEvent): void {
    if (event.key === 'Escape' && session.contains) {
      event.preventDefault();
      session.contains = '';
    } else if (event.key === 'ArrowDown' && long.stop) {
      event.preventDefault();
      void long.go(long.stop);
    }
  }
  const inner = (file: ScratchFile): string => {
    const folder = file.file.includes('/') ? file.file.slice(0, file.file.lastIndexOf('/')) : '';
    return place.folder && folder.startsWith(place.folder) ? folder.slice(place.folder.length + 1) : folder;
  };
  const talk = (file: ScratchFile): string => live.value?.titles[file.sessionId] ?? 'A conversation that is gone';
</script>

<div class={['tools', { beside }]}>
  <Chips label="Which files" {chips} pressed={only ?? 'all'} {beside} press={(id) => store.browse({ only: id === 'all' || id === only ? null : id })} />
  <label class="field"><SearchIcon size={16} color="var(--muted)" /><input bind:this={field} bind:value={session.contains} onkeydown={fieldKeys} aria-label="Name contains" placeholder="Name contains" />{#if session.contains}<button aria-label="Clear" onclick={() => { session.contains = ''; field?.focus(); }}><X size={16} /></button>{/if}</label>
</div>

{#if !live.value || (!live.value.counted && !files.length)}
  <div class="waiting" aria-label="Opening" aria-busy="true">{#each { length: 9 }, i (i)}<div class="wait"></div>{/each}</div>
{:else if !files.length}
  {#if contains}<Nothing icon={SearchX} title="No file is called that" text="Every word has to be in its name, or in the name of a folder it is in."><button class="button" onclick={() => (session.contains = '')}>Show all names</button></Nothing>
  {:else if only}<Nothing icon={SORT_KINDS[only].icon} title="None of these here" text="There are no {SORT_KINDS[only].word.toLowerCase()} below this place."><button class="button" onclick={() => store.browse({ only: null })}>Show all files</button></Nothing>
  {:else if folder.files.length || folder.folders.some((one) => one.files !== 0)}<Nothing icon={FilesIcon} title="Nothing to list here yet" text="New files show up by themselves. Downloaded packages are left out, and can be looked at folder by folder."><button class="button" onclick={() => store.browse({ show: 'folders' })}>Show the folders</button></Nothing>
  {:else}<Nothing icon={FilesIcon} title="No files here yet" text="Whatever Claude puts here shows up by itself, the newest first." />{/if}
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={['scroll', { beside, inside: place.sessionId !== null }]} {@attach long.watch} onkeydown={keys} onfocusin={(event) => long.used(event)}>
    <div class="all" role="list" aria-label="Files, the newest first" style:height="{long.total}px">
      {#each long.drawn as { row, top } (row.key)}
        {#if 'file' in row}
          {const { file, kind } = $derived(row)}
          <div class={['row', 'k-' + kind.tone, { chosen: row.key === open, off: file.link !== null }]} role="listitem" style:top="{top}px" style:height="{row.height}px">
            <button data-row={row.key} tabindex={long.stop === row.key ? 0 : -1} aria-current={row.key === open || undefined} aria-disabled={file.link !== null || undefined} title={file.link === null ? file.file : `${file.file} leads to ${store.tidy(file.link)}, not followed`} onclick={() => choose(file)}>
              <Small {file} {kind} size={beside ? 26 : 28} now={beside && row.live} />
              <span class="words"><span class="title"><Name text={row.name} keep={file.title ? 0 : undefined} />{#if row.real && !beside}<span class="real one-line">{row.real}</span>{/if}</span>{#if beside}<span class={['one-line', 'below', { live: row.live }]}>{row.live ? 'Being written' : place.sessionId === null ? talk(file) : inner(file) || kind.word}</span>{/if}</span>
            </button>
            {#if !beside}
              <span class="where" style:--title="{talk(file).length}ch">
                {#if place.projectId === null}<span class="k-folder project"><FolderIcon size={16} /><span class="one-line">{store.name(file.projectId)}</span></span>{/if}
                {#if place.sessionId === null}<span class="k-talk talk"><TALK.icon size={16} /><span class="one-line">{talk(file)}</span></span>
                {:else}<span class="one-line">{inner(file)}</span>{/if}
              </span>
              <span class="kind tone one-line">{kind.word}</span>
              <span class="size">{formatBytes(file.bytes)}</span>
              <span class="changed" title={fullDate(file.modified)}>{#if row.live}<span class="live"><span class="dot beats"></span>Being written</span>{:else}<span class="long">{exactly(file.modified)}</span><span class="short">{when(file.modified)}</span>{/if}</span>
            {/if}
          </div>
        {:else}
          <h2 class="period" style:top="{top}px" style:height="{row.height}px">{row.name}<span class="n">{row.files.toLocaleString('en')}</span></h2>
        {/if}
      {/each}
    </div>
    {#if live.value.total > live.value.files.length}<p class="rest">These are the newest {live.value.files.length.toLocaleString('en')} of {live.value.total.toLocaleString('en')} files. The filters above look through all of them.</p>{/if}
    {#if live.value.packages && only === null && !contains}<p class="rest">{count(live.value.packages, 'file')} of downloaded packages {live.value.packages === 1 ? 'is' : 'are'} not listed.</p>{/if}
  </div>
{/if}

<style>
  .tools { flex: none; display: flex; align-items: center; gap: 12px; padding: 12px 20px 8px; }
  .tools.beside { flex-direction: column; align-items: stretch; padding: 10px 10px 6px; gap: 8px; }
  .field { flex: none; width: 200px; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 6px 0 12px; border-radius: 8px; background: var(--well); }
  .beside .field { width: auto; }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .field input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; }
  .field input::placeholder { color: var(--muted); }
  .field button { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 4px; color: var(--soft); }
  .field button:hover { background: var(--raised); color: var(--ink); }

  .scroll { flex: 1; min-height: 0; overflow: hidden auto; scrollbar-gutter: stable; padding: 0 4px 16px 16px; }
  .all { position: relative; }
  .period { position: absolute; left: 12px; right: 0; display: flex; align-items: last baseline; gap: 8px; padding-bottom: 8px; font-size: 17px; line-height: 22px; }
  .period .n { color: var(--muted); font-size: 14px; font-weight: 400; letter-spacing: 0; }
  .scroll { --where: minmax(0, 0.9fr); }
  /* In one conversation there is only a folder to name. */
  .inside { --where: minmax(0, 0.35fr); }
  .row { --cols: minmax(0, 1fr) var(--where) 150px 84px 144px; --behind: var(--page); position: absolute; left: 0; right: 0; display: grid; grid-template-columns: var(--cols); align-items: center; gap: 0 20px; padding: 0 12px; border-radius: 8px; color: var(--soft); }
  .row::after { content: ''; position: absolute; inset: auto 0 0; height: 1px; background: var(--raised); }
  .row:hover { background: var(--raised); --behind: var(--raised); }
  .chosen, .chosen:hover { background: var(--chosen); --behind: var(--chosen); }
  .row > button { min-width: 0; height: 100%; display: flex; align-items: center; gap: 14px; font-weight: 600; color: var(--ink); outline: 0; }
  .row > button::before { content: ''; position: absolute; inset: 0; border-radius: 8px; }
  .row > button:focus-visible::before { outline: 2px solid var(--accent); outline-offset: -2px; }
  .off > button { cursor: default; color: var(--soft); }
  .words { min-width: 0; display: grid; }
  .title { display: flex; align-items: baseline; gap: 12px; min-width: 0; }
  .real { flex: 0 100 auto; min-width: 48px; font-size: 14px; font-weight: 400; color: var(--muted); }
  .below { font-size: 14px; font-weight: 400; color: var(--muted); }
  .below.live { color: var(--live); font-weight: 600; }
  .chosen .below:not(.live) { color: var(--chosen-soft); }
  .where, .where > span { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .where { gap: 16px; font-size: 14px; }
  .where > .one-line { display: block; }
  /* The name of a project is short, and stays whole up to there, or as far as a short title leaves room. A long title gives way. */
  .where .project { flex: 0 1 auto; max-width: max(60%, 100% - 39px - var(--title)); }
  .where .talk { flex: 1 1 0; }
  .where :global(svg) { flex: none; color: var(--tone); fill: var(--deep); }
  .kind { font-size: 14px; font-weight: 600; }
  .size { text-align: right; white-space: nowrap; }
  .changed { white-space: nowrap; font-size: 14px; }
  .changed .live { display: flex; align-items: center; gap: 8px; font-weight: 600; }
  .short { display: none; }
  .rest { padding: 20px 12px 8px; font-size: 14px; color: var(--muted); }
  .waiting { display: grid; gap: 8px; padding: 14px 16px; }
  .waiting .wait { height: 38px; }

  .scroll.beside { padding: 0 0 12px 8px; }
  .beside .row { --cols: minmax(0, 1fr); --behind: var(--surface); padding: 0 8px; }
  .beside .row::after { display: none; }
  .beside .row > button { gap: 10px; font-weight: 500; }
  .beside .chosen > button { font-weight: 600; }
  .beside .period { left: 8px; }
  /* The title below the project has more room than beside it. */
  @container (max-width: 1200px) { .where { flex-direction: column; align-items: stretch; gap: 0; line-height: 19px; } .where .project { max-width: none; } .where .talk { flex: none; } }
  @container (max-width: 960px) { .row { --cols: minmax(0, 1fr) var(--where) 84px 112px; } .kind, .long, .real { display: none; } .short { display: inline; } .scroll:not(.beside) { padding-left: 8px; } }
  /* As narrow as a page: where it is goes under the name. */
  @container (max-width: 620px) {
    .tools:not(.beside) { flex-direction: column; align-items: stretch; gap: 8px; }
    .tools:not(.beside) .field { width: auto; }
    .scroll:not(.beside) .row { --cols: minmax(0, 1fr) 112px; grid-template-rows: 20px 18px; align-content: center; }
    .scroll:not(.beside) .row > button { grid-area: 1 / 1 / 3 / 2; }
    .scroll:not(.beside) .row:has(.where .one-line:not(:empty)) .words { align-self: flex-start; margin-top: -1px; }
    .where { grid-area: 2 / 1; align-self: start; margin-top: -3px; flex-direction: row; gap: 10px; margin-left: 54px; }
    .where .project { max-width: max(60%, 100% - 33px - var(--title)); }
    .where .talk { flex: 1 1 0; }
    .changed { grid-area: 1 / 2 / 3 / 3; }
    .size { display: none; }
  }
  /* Where only a few letters of the title would be left, the project has the line to itself. */
  @container (max-width: 500px) { .where .project { max-width: none; } .project + .talk { display: none; } }
  @container (max-width: 330px) { .scroll:not(.beside) .row { --cols: minmax(0, 1fr); } .changed { display: none; } }
</style>
