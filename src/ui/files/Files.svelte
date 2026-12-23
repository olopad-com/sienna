<script lang="ts">
  import FolderX from '@lucide/svelte/icons/folder-x';
  import FolderEmpty from '@lucide/svelte/icons/folder-open';
  import type { Folder } from '../../core/types.ts';
  import { service } from '../api.svelte.ts';
  import { store } from '../store.svelte.ts';
  import Band from './Band.svelte';
  import Folders from './Folders.svelte';
  import Gallery from './Gallery.svelte';
  import Latest from './Latest.svelte';
  import { Live } from './live.svelte.ts';
  import { spotOf } from './long.svelte.ts';
  import { keyOf, parentOf, sameFolder } from './names.ts';
  import Nothing from './Nothing.svelte';
  import { titleOf } from './session.svelte.ts';

  /** `beside`: a narrow list, while one of its files is open next to it. */
  let { beside = false }: { beside?: boolean } = $props();

  const { place, show } = $derived(store.browsing);
  const counted = $derived(store.lists?.filesTotal !== null);
  const live = new Live(() => (void counted, { key: `folder ${keyOf(place)}`, every: show === 'folders' ? 2500 : 6000, get: () => service.folder(place) }), sameFolder);
  const folder = $derived(live.value);
  const above = $derived(parentOf(place));

  /** The way here before the disk has answered, or when it has nothing to say. */
  const trail = $derived.by((): Folder['trail'] => {
    if (folder) return folder.trail;
    const way: Folder['trail'] = [];
    for (let at: typeof above = place; at; at = parentOf(at)) {
      const name = at.projectId === null ? 'All projects' : at.sessionId === null ? store.name(at.projectId) : at.folder.split('/').at(-1) || (at.area === 'output' ? 'Command output' : at.area === 'results' ? 'Saved results' : (titleOf(at.sessionId) ?? 'Conversation'));
      way.unshift({ name, place: at });
    }
    return way;
  });

  function up(): void {
    if (!above) return;
    // The way up ends on the folder one came from.
    if (show === 'folders') spotOf(`folders ${keyOf(above)}`).sought = keyOf(place);
    store.browse({ place: above });
  }

  let section: HTMLElement | undefined = $state();
  function keys(event: KeyboardEvent): void {
    const { target } = event;
    if (event.defaultPrevented || store.viewer || !above || !(target instanceof HTMLElement) || document.querySelector('dialog[open]')) return;
    const here = target === document.body || section?.contains(target);
    if (!here || target instanceof HTMLInputElement || target.isContentEditable) return;
    if ((event.key === 'Backspace' && !event.ctrlKey && !event.metaKey) || (event.key === 'ArrowUp' && event.altKey)) {
      event.preventDefault();
      up();
    }
  }
</script>

<svelte:window onkeydown={keys} />

<section class={{ beside }} role={beside || store.searching ? undefined : 'main'} aria-label="Files" bind:this={section}>
  <div class="k-folder"><Band {trail} path={folder?.path ?? null} {beside} up={above && up} /></div>
  {#if live.error}
    {const gone = $derived(/no longer there/.test(live.error.message))}
    <Nothing icon={FolderX} title={gone ? 'This folder is gone' : 'This folder can’t be opened'} text={gone ? 'Claude removed it, or the system emptied the temp folder.' : live.error.message}>
      {#if above}<button class="button" onclick={up}>Go up one level</button>{/if}
    </Nothing>
  {:else if !folder}
    <div class="waiting" aria-label="Opening" aria-busy="true">{#each { length: 9 }, i (i)}<div class="wait"></div>{/each}</div>
  {:else if show === 'gallery'}<Gallery {folder} {beside} />
  {:else if show === 'latest'}<Latest {folder} {beside} />
  {:else if folder.folders.length || folder.files.length}<Folders {folder} {beside} />
  {:else if !folder.counted}
    <div class="waiting" aria-label="Counting the files" aria-busy="true">{#each { length: 9 }, i (i)}<div class="wait"></div>{/each}</div>
  {:else if place.projectId === null}
    <Nothing icon={FolderEmpty} title="No files yet" text="Claude puts temporary work here: scripts, pictures, drafts, and what its commands print. It shows up by itself." />
  {:else if place.sessionId === null}
    <Nothing icon={FolderEmpty} title="No files for this project" text="Claude has not put anything aside while working on it, or the system has emptied the temp folder since.">
      <button class="button" onclick={up}>Show all projects</button>
    </Nothing>
  {:else}
    <Nothing icon={FolderEmpty} title="This folder is empty" text="Whatever Claude puts here shows up by itself.">
      <button class="button" onclick={up}>Go up one level</button>
    </Nothing>
  {/if}
</section>

<style>
  section { flex: 1; container-type: inline-size; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--page); border-radius: 16px; box-shadow: var(--cast); }
  .beside { background: var(--surface); box-shadow: none; }
  .waiting { display: grid; gap: 8px; padding: 14px 16px; }
  .waiting .wait { height: 38px; }
</style>
