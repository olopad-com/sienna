<script lang="ts">
  import SearchIcon from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { count } from '../shared/format.ts';
  import { host } from './api.svelte.ts';
  import List from './List.svelte';
  import Nav from './Nav.svelte';
  import Ask from './parts/Ask.svelte';
  import Mark from './parts/Mark.svelte';
  import Toasts from './parts/Toasts.svelte';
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { view } = $derived(store);
  const found = $derived(store.results && store.results.totals.note + store.results.totals.conversation + store.results.totals.file);
  const places = $derived(Object.keys(store.results?.byProject ?? {}).length);
  const reading = $derived(store.indexed.done < store.indexed.total);

  void store.start().catch((error: Error) => (store.broken = error.message));

  function typed(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void store.attempt(() => store.look()), store.searching ? 90 : 0);
  }
  function clear(): void {
    store.query = '';
    store.kind = 'all';
    typed();
    field?.focus();
  }
  function keys(event: KeyboardEvent): void {
    const typing = event.target instanceof HTMLInputElement;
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
      document.querySelector<HTMLElement>('[data-row]')?.focus();
    }
  }
</script>

<svelte:window onkeydown={keys} />

<div class={['app', { mac: store.info?.platform === 'darwin' }]}>
  <header>
    <button class="name" onclick={() => store.open({ at: 'about' })} title="About Sienna"><Mark />Sienna</button>
    {#if store.update}
      <button class="button quiet" onclick={() => void store.attempt(() => host.openLink('update'))}><span class="link">Version {store.update.version} is ready</span></button>
    {/if}
    <span class="space"></span>
    <button class="button quiet" onclick={() => store.open({ at: 'changes' })}>Changes</button>
    <button class="button" onclick={() => void store.restore()}>Restore</button>
    <button class="button" onclick={() => store.open({ at: 'backup', scope: { kind: 'everything' } })}>Back up everything</button>
  </header>

  <search class="field">
    <SearchIcon size={22} color="var(--muted)" />
    {#if store.projectId}
      <button class="within" onclick={() => { store.within(null); field?.focus(); }} title="Search all projects">in {store.name(store.projectId)}<X size={14} /></button>
    {/if}
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:this={field} bind:value={store.query} oninput={typed} onkeydown={fieldKeys} autofocus aria-label="Search" placeholder="Find anything Claude wrote down" />
    <span class="muted small" role="status">
      {#if store.searching && found !== null}{count(found, 'result')}{places > 1 && !store.projectId ? ` in ${places} projects` : ''}{/if}
      {#if reading}{store.searching ? ' so far, ' : ''}reading conversations, {store.indexed.done} of {store.indexed.total}{/if}
    </span>
    {#if store.query}<button class="button quiet icon" aria-label="Clear the search" onclick={clear}><X size={18} /></button>{/if}
  </search>

  <div class="columns">
    <Nav />
    <List />
    <main>
      {#key view}
        {#if view.at === 'project'}<Project projectId={view.projectId} />
        {:else if view.at === 'note'}<Note {...view} />
        {:else if view.at === 'conversation'}<Conversation {...view} />
        {:else if view.at === 'file'}<File {...view} />
        {:else if view.at === 'carry'}<Carry projectId={view.projectId} />
        {:else if view.at === 'backup'}<Backup scope={view.scope} />
        {:else if view.at === 'restore'}<Restore file={view.file} />
        {:else if view.at === 'changes'}<Changes />
        {:else if view.at === 'about'}<About />
        {:else}<Start />{/if}
      {/key}
    </main>
  </div>
</div>
<Toasts />
{#if store.question}<Ask question={store.question} />{/if}

<style>
  .app { height: 100%; display: flex; flex-direction: column; }
  header { flex: none; height: 56px; display: flex; align-items: center; gap: 8px; padding: 0 20px; width: env(titlebar-area-width, 100%); margin-left: env(titlebar-area-x, 0); -webkit-app-region: drag; }
  header button { -webkit-app-region: no-drag; }
  .mac header { padding-left: 84px; width: 100%; margin-left: 0; }
  .name { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; letter-spacing: -0.02em; padding: 4px 8px; margin-left: -8px; border-radius: 8px; }
  .name:hover { background: var(--raised); }
  .space { flex: 1; }
  .field { flex: none; display: flex; align-items: center; gap: 14px; height: 64px; margin: 4px 20px 16px; padding: 0 14px 0 22px; background: var(--surface); border-radius: 16px; }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  input { flex: 1; min-width: 0; height: 100%; background: none; border: 0; outline: 0; font-size: 21px; letter-spacing: -0.02em; }
  input::placeholder { color: var(--muted); }
  .within { flex: none; display: flex; align-items: center; gap: 6px; padding: 5px 8px 5px 12px; border-radius: 8px; background: var(--chosen); color: var(--accent-hover); font-weight: 600; max-width: 260px; }
  .within:hover { color: var(--ink); }
  .columns { flex: 1; min-height: 0; display: grid; grid-template-columns: 224px minmax(320px, 30fr) minmax(0, 52fr); gap: 16px; padding: 0 20px 20px; }
  main { min-width: 0; min-height: 0; background: var(--surface); border-radius: 16px; overflow: hidden; display: flex; flex-direction: column; }
  main { container-type: inline-size; }
  @media (max-width: 1140px) { .columns { grid-template-columns: 188px 296px minmax(0, 1fr); gap: 12px; } }
  @media (max-width: 1000px) { .columns { grid-template-columns: 172px 248px minmax(0, 1fr); padding: 0 12px 12px; gap: 10px; } .field { margin: 4px 12px 12px; } header { padding: 0 12px; } }
</style>
