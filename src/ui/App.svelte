<script lang="ts">
  import { tick } from 'svelte';
  import Archive from '@lucide/svelte/icons/archive';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import Check from '@lucide/svelte/icons/check';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import History from '@lucide/svelte/icons/history';
  import Refresh from '@lucide/svelte/icons/refresh-cw';
  import SearchIcon from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { count } from '../shared/format.ts';
  import { host } from './api.svelte.ts';
  import Files from './files/Files.svelte';
  import Viewer from './files/Viewer.svelte';
  import List from './List.svelte';
  import Nav from './Nav.svelte';
  import Ask from './parts/Ask.svelte';
  import Mark from './parts/Mark.svelte';
  import Toasts from './parts/Toasts.svelte';
  import { read } from './reading-keys.ts';
  import { store } from './store.svelte.ts';
  import About from './views/About.svelte';
  import Backup from './views/Backup.svelte';
  import Carry from './views/Carry.svelte';
  import Changes from './views/Changes.svelte';
  import Conversation from './views/Conversation.svelte';
  import File from './views/File.svelte';
  import Note from './views/Note.svelte';
  import Project from './views/Project.svelte';
  import Restore from './views/Restore.svelte';
  import Start from './views/Start.svelte';

  let field: HTMLInputElement | undefined = $state();
  let main: HTMLElement | undefined = $state();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { view } = $derived(store);
  const found = $derived(store.results && store.results.totals.note + store.results.totals.conversation + store.results.totals.file);
  const places = $derived(Object.keys(store.results?.byProject ?? {}).length);
  /** What is being read, as long as that takes. */
  const reading = $derived.by(() => {
    const { counting, lists, sum, indexed, renewing } = store;
    if (!store.library) return store.broken ? '' : 'looking for projects';
    if (counting) return `counting files, ${counting.done} of ${count(counting.total, 'project')}`;
    if (renewing === 'reading') return 'reading everything again';
    if (lists?.counted === false) return sum?.files ? `looking at ${count(sum.files, 'file')}` : '';
    return indexed.done < indexed.total ? `reading conversations, ${indexed.done} of ${indexed.total}` : '';
  });
  const wide = $derived(store.inFiles && view.at === 'files');
  const HINTS = { all: 'Find anything Claude wrote down', note: 'Find a memory note', conversation: 'Find what was said or done', file: 'Find a file by its name' } as const;

  // In a low window it is this that scrolls, and it stays when the page in it changes.
  $effect.pre(() => {
    void view;
    main?.scrollTo(0, 0);
  });
  // The button that led here may have gone with its page. The keyboard then goes on at the title.
  $effect(() => {
    void view;
    if (view.at !== 'files' && view.at !== 'start' && document.activeElement === document.body && !store.question && !store.viewer && !store.listing) void read(true);
  });

  void store.start().catch((error: Error) => (store.broken = error.message));

  function typed(): void {
    store.listing = true;
    clearTimeout(timer);
    timer = setTimeout(() => void store.attempt(() => store.look()), store.searching ? 90 : 0);
  }
  function clear(): void {
    store.query = '';
    typed();
    field?.focus();
  }
  function keys(event: KeyboardEvent): void {
    if (event.key === 'F5' || (event.key.toLowerCase() === 'r' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey)) {
      event.preventDefault();
      return void (event.repeat || store.renew());
    }
    if (event.defaultPrevented || store.viewer) return;
    const typing = event.target instanceof HTMLInputElement;
    // Ctrl+F searches the text that is open, when there is one; it says so by taking the key first.
    if ((event.key.toLowerCase() === 'k' || event.key.toLowerCase() === 'f') && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      field?.focus();
      field?.select();
    } else if (event.key === '/' && !typing) {
      event.preventDefault();
      field?.focus();
    } else if (event.key === 'ArrowLeft' && event.altKey) {
      event.preventDefault();
      if (store.trail.length) store.back();
    }
  }
  function fieldKeys(event: KeyboardEvent): void {
    if (event.key === 'Escape' && store.query) clear();
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      store.listing = true;
      void tick().then(() => document.querySelector<HTMLElement>('[data-row]')?.focus());
    }
  }
</script>

<svelte:window onkeydown={keys} />

<div class={['app', { mac: store.info?.platform === 'darwin' }]}>
  <header>
    <button class="name" onclick={() => store.open({ at: 'about' })} title="About Sienna"><Mark />Sienna</button>
    {#if store.update.state === 'ready'}
      <button class="button quiet update" title="Close Sienna and open it again as version {store.update.version}" onclick={() => void store.attempt(() => host.restart())}><span class="link">Restart to update</span></button>
    {:else if store.update.state === 'newer'}
      <button class="button quiet update" title="Open the download page" onclick={() => void store.attempt(() => host.openLink('update'))}><span class="link">Version {store.update.version} is available</span></button>
    {/if}
    <span class="space"></span>
    <button class="button quiet icon renew" title="Read everything again (F5)" aria-label="Read everything again" onclick={() => void store.renew()}>
      {#if store.renewing === 'done'}<Check size={18} color="var(--live)" />{:else}<span class={{ turns: reading !== '' }}><Refresh size={18} /></span>{/if}
    </button>
    <button class="button quiet" title="Changes" onclick={() => store.open({ at: 'changes' })}><History size={18} /><span class="label">Changes</span></button>
    <button class="button" title="Restore" onclick={() => void store.restore()}><ArchiveRestore size={18} /><span class="label">Restore</span></button>
    <button class="button" title="Back up everything" onclick={() => store.open({ at: 'backup', scope: { kind: 'everything' } })}><Archive size={18} /><span class="label">Back up everything</span></button>
  </header>

  <search class="field">
    <SearchIcon size={22} color="var(--muted)" />
    {#if store.projectId}
      <button class="within" onclick={() => { store.within(null); field?.focus(); }} title="Search all projects"><FolderIcon size={16} /><span class="one-line">{store.name(store.projectId)}</span><X size={14} /></button>
    {/if}
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:this={field} bind:value={store.query} oninput={typed} onkeydown={fieldKeys} autofocus aria-label="Search" placeholder={HINTS[store.kind]} />
    <span class="muted small" role="status">
      {#if store.searching && found !== null}{count(found, 'result')}{places > 1 && !store.projectId ? ` in ${places} projects` : ''}{/if}
      {#if reading}{store.searching && found !== null ? ' so far, ' : ''}{reading}{/if}
    </span>
    {#if store.query}<button class="button quiet icon" aria-label="Clear the search" onclick={clear}><X size={18} /></button>
    {:else}<kbd class="muted small" aria-hidden="true">{store.info?.platform === 'darwin' ? '⌘K' : 'Ctrl K'}</kbd>{/if}
  </search>

  <div class={['columns', { wide, files: store.inFiles, listing: store.listing && !store.inFiles }]}>
    <Nav />
    {#if store.inFiles}<Files beside={!wide} />{:else}<List />{/if}
    {#if !wide}<main bind:this={main}>
      {#key view}
        {#if view.at === 'project'}<Project projectId={view.projectId} />
        {:else if view.at === 'note'}<Note {...view} />
        {:else if view.at === 'conversation'}<Conversation {...view} />
        {:else if view.at === 'file'}<File {...view} />
        {:else if view.at === 'files'}<Files />
        {:else if view.at === 'carry'}<Carry projectId={view.projectId} />
        {:else if view.at === 'backup'}<Backup scope={view.scope} />
        {:else if view.at === 'restore'}<Restore file={view.file} />
        {:else if view.at === 'changes'}<Changes />
        {:else if view.at === 'about'}<About />
        {:else}<Start />{/if}
      {/key}
    </main>{/if}
  </div>
</div>
{#if store.viewer}<Viewer {...store.viewer} />{/if}
<Toasts />
{#key store.question}{#if store.question}<Ask question={store.question} />{/if}{/key}

<style>
  .app { position: relative; height: 100%; display: flex; flex-direction: column; overflow: clip; }
  header { flex: none; height: 56px; display: flex; align-items: center; gap: 8px; padding: 0 20px; width: env(titlebar-area-width, 100%); margin-left: env(titlebar-area-x, 0); -webkit-app-region: drag; }
  header button { -webkit-app-region: no-drag; }
  .mac header { padding-left: 84px; width: 100%; margin-left: 0; }
  .name { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; letter-spacing: -0.02em; padding: 4px 8px; margin-left: -8px; border-radius: 8px; }
  .name:hover { background: var(--raised); }
  .space { flex: 1; }
  .renew span { display: grid; }
  .turns { animation: turn 1.1s linear infinite; }
  @keyframes turn { to { rotate: 1turn; } }
  .field { flex: none; display: flex; align-items: center; gap: 14px; height: 64px; margin: 4px 20px 16px; padding: 0 14px 0 22px; background: var(--surface); border-radius: 16px; }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  input { flex: 1; min-width: 0; height: 100%; background: none; border: 0; outline: 0; font-size: 21px; letter-spacing: -0.02em; }
  input::placeholder { color: var(--muted); }
  .within { flex: none; display: flex; align-items: center; gap: 6px; padding: 5px 8px 5px 12px; border-radius: 8px; background: var(--chosen); color: var(--accent-hover); font-weight: 600; max-width: 260px; }
  kbd { font: inherit; font-size: 13px; padding: 4px 9px; margin-right: 6px; border-radius: 6px; background: var(--raised); }
  .within:hover { color: var(--ink); }
  .columns { flex: 1; min-height: 0; display: grid; grid-template-columns: 224px minmax(320px, 30fr) minmax(0, 52fr); gap: 16px; padding: 0 20px 20px; }
  .files { grid-template-columns: 224px minmax(280px, 24fr) minmax(0, 60fr); }
  .wide { grid-template-columns: 224px minmax(0, 1fr); }
  main { min-width: 0; min-height: 0; background: var(--page); border-radius: 16px; box-shadow: var(--cast); overflow: hidden; display: flex; flex-direction: column; }
  main { container-type: inline-size; }
  @media (max-width: 1140px) { .columns { grid-template-columns: 196px 288px minmax(0, 1fr); gap: 12px; } .files { grid-template-columns: 196px 252px minmax(0, 1fr); } .wide { grid-template-columns: 196px minmax(0, 1fr); } }
  @media (max-width: 1000px) { .columns { grid-template-columns: 180px 256px minmax(0, 1fr); } .files { grid-template-columns: 180px 216px minmax(0, 1fr); } .wide { grid-template-columns: 180px minmax(0, 1fr); } .columns { padding: 0 12px 12px; gap: 10px; } .field { margin: 4px 12px 12px; } header { padding: 0 12px; } }
  /* No room for both, as with a large zoom: the list and the page take turns in one place. Both stay laid out, so neither loses where it was. */
  @media (max-width: 860px) {
    .columns, .files { grid-template-columns: 180px minmax(0, 1fr); }
    .columns > :global(section), main { grid-area: 1 / 2; }
    .columns:not(.wide, .listing) > :global(section), .listing main { visibility: hidden; }
  }
  /* In a low window a page scrolls as a whole. What scrolls by itself keeps a height to read at. */
  @media (max-height: 600px) {
    main, .wide > :global(section) { overflow-y: auto; }
    main > :global(:is(article, .note, .plain)) { flex: 1 0 auto; overflow: visible; }
    main > :global(:is(section, .split, .well, iframe)), .wide > :global(section > :is(.table, .scroll)) { flex-shrink: 0; min-height: 260px; }
  }
  header { container-type: inline-size; }
  @container (max-width: 560px) { .label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } }
  @container (max-width: 760px) { .update ~ .button .label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } }
</style>
