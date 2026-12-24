<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Clock from '@lucide/svelte/icons/clock';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import Images from '@lucide/svelte/icons/images';
  import AllProjects from '@lucide/svelte/icons/layout-grid';
  import type { Folder, Place } from '../../core/types.ts';
  import { host } from '../api.svelte.ts';
  import { folderKind, type Icon, type Tone } from '../kinds.ts';
  import { store, type FileShow } from '../store.svelte.ts';
  import { keyOf, typeOf } from './names.ts';

  /** Where the file browser is, the way there, and how to look at it. */
  let { trail, path, beside, up }: { trail: Folder['trail']; path: string | null; beside: boolean; up: (() => void) | null } = $props();

  const SHOWS: { show: FileShow; word: string; icon: Icon }[] = [{ show: 'folders', word: 'Folders', icon: FolderTree }, { show: 'gallery', word: 'Gallery', icon: Images }, { show: 'latest', word: 'Latest', icon: Clock }];
  const look = (place: Place): { icon: Icon; tone: Tone } => {
    const type = typeOf(place);
    return type === 'top' ? { icon: AllProjects, tone: 'other' } : folderKind(type);
  };
  const here = $derived(trail.at(-1));
  const above = $derived(trail.at(-2));
  const scope = $derived.by(() => {
    const { projectId, sessionId } = here?.place ?? {};
    if (!projectId) return null;
    return sessionId ? ({ kind: 'session', projectId, sessionId } as const) : ({ kind: 'project', projectId } as const);
  });

  /** Room for the way: the parts in the middle go into a menu first, and then all of them. */
  let room = $state(0);
  const MOST = 230;
  const pen = new OffscreenCanvas(1, 1).getContext('2d');
  const wide = (name: string, most = MOST): number => {
    if (pen) pen.font = '600 17px Switzer';
    return Math.min(most, (pen?.measureText(name).width ?? name.length * 9) + 37) + 26;
  };
  const parts = $derived(trail.slice(1, -1));
  const folded = $derived.by(() => {
    let left = room - wide(here?.name ?? '', Math.max(MOST, room * 0.5)) - 54 - parts.reduce((sum, one) => sum + wide(one.name), 0);
    let count = 0;
    while (left < 0 && count < parts.length) left += wide(parts[count++]!.name) - (count === 1 ? 54 : 0);
    return count;
  });
  const menuKeys = (event: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const list = [...(event.currentTarget as HTMLElement).querySelectorAll('button')];
    list.at((list.indexOf(document.activeElement as HTMLButtonElement) + step) % list.length)?.focus();
  };
  let menu: HTMLElement | undefined = $state();
  const go = (place: Place): void => {
    menu?.hidePopover();
    store.browse({ place });
  };
</script>

{#snippet sign(place: Place, size = 18)}{const { icon: Icon, tone } = $derived(look(place))}<span class="sign k-{tone}"><Icon {size} /></span>{/snippet}

{#snippet shows()}
  <div class="switch" role="group" aria-label="How to look at the files">
    {#each SHOWS as { show, word, icon: Icon } (show)}
      <button aria-pressed={store.browsing.show === show} title={word} onclick={() => store.browse({ show, only: null })}><Icon size={18} /><span class="word">{word}</span></button>
    {/each}
  </div>
{/snippet}

{#snippet folder({ name, place }: { name: string; place: Place })}<h2><button title="Show only this folder" onclick={() => store.browse()}>{@render sign(place)}<span class="one-line">{name}</span></button></h2>{/snippet}

{#if beside}
  <header class="compact">
    <div class="top">
      {#if above && up}<button class="up" title="Up to {above.name} (Backspace)" onclick={up}><ArrowUp size={16} color="var(--accent)" /><span class="one-line">{above.name}</span></button>{/if}
      {#if here && !above}{@render folder(here)}{/if}
      {@render shows()}
    </div>
    {#if here && above}{@render folder(here)}{/if}
  </header>
{:else}
  <header>
    <button class="button quiet icon" data-again="back" aria-label="Back" title="Back (Alt+Left)" disabled={!store.trail.length} onclick={() => store.back()}><ArrowLeft size={18} /></button>
    <nav aria-label="The way here" bind:clientWidth={room}>
      {#if trail.length > 1}
        <button class="part first" title="All projects" aria-label="All projects" onclick={() => go(trail[0]!.place)}>{@render sign(trail[0]!.place)}</button><ChevronRight size={16} />
      {/if}
      {#if folded}
        <button class="part more" aria-label="Folders in between" title="Folders in between" popovertarget="way"><Ellipsis size={18} /></button><ChevronRight size={16} />
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div id="way" class="menu" popover="auto" bind:this={menu} onkeydown={menuKeys} ontoggle={(event) => event.newState === 'open' && menu?.querySelector('button')?.focus()}>
          {#each parts.slice(0, folded) as { name, place } (keyOf(place))}<button onclick={() => go(place)}>{@render sign(place)}<span class="one-line">{name}</span></button>{/each}
        </div>
      {/if}
      {#each parts.slice(folded) as { name, place } (keyOf(place))}
        <button class="part" title={name} onclick={() => go(place)}>{@render sign(place)}<span class="one-line">{name}</span></button><ChevronRight size={16} />
      {/each}
      {#if here}<h1 title={here.name}>{@render sign(here.place, 20)}<span class="one-line">{here.name}</span></h1>{/if}
    </nav>
    {@render shows()}
    {#if path}<button class="button quiet icon" aria-label="Show in the system’s file manager" title="Show in the system’s file manager" onclick={() => void store.attempt(() => host.openFolder(path))}><FolderOpen size={18} /></button>{/if}
    {#if scope}{const what = $derived(scope.kind === 'session' ? 'Back up this conversation' : 'Back up this project')}<button class="button quiet icon" aria-label={what} title={what} onclick={() => store.open({ at: 'backup', scope })}><Archive size={18} /></button>{/if}
  </header>
{/if}

<style>
  header { flex: none; display: flex; align-items: center; gap: 4px; min-height: 60px; padding: 0 12px; background: var(--wash); }
  header :global(.button.quiet:hover:not(:disabled)) { background: rgb(255 255 255 / 0.08); }
  .button:disabled { background: none; }
  nav { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; font-size: 17px; letter-spacing: -0.015em; }
  nav > :global(svg) { color: var(--muted); }
  .part { flex: none; display: flex; align-items: center; gap: 9px; min-height: 32px; max-width: 230px; padding: 0 5px; border-radius: 8px; color: var(--soft); font-weight: 500; }
  .part:hover { background: rgb(255 255 255 / 0.08); color: var(--ink); }
  .sign { display: grid; color: var(--tone); }
  /* Others have a frame that is drawn last, which would cover what is in it. */
  .sign:is(.k-folder, .k-talk) > :global(svg) { fill: var(--deep); }
  h1 { min-width: 0; display: flex; align-items: center; gap: 9px; padding: 0 5px; font-size: 18px; line-height: 27px; letter-spacing: -0.015em; }
  .switch { flex: none; margin: 0 6px 0 12px; }
  .menu { position-area: bottom span-right; position-try-fallbacks: flip-inline; margin: 6px 0 0; max-width: 340px; padding: 6px; border: 0; border-radius: 8px; background: var(--raised); color: var(--ink); box-shadow: var(--float); font-size: 15px; letter-spacing: 0; }
  .menu button { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 12px 0 10px; border-radius: 4px; font-weight: 500; }
  .menu button:hover { background: var(--hover); }
  .menu button:focus-visible { outline-offset: -2px; }

  .compact { display: grid; gap: 4px; padding: 8px 8px 12px 14px; }
  .top { display: flex; align-items: center; gap: 4px 8px; min-width: 0; }
  /* Without room for both, the name goes below the switch, where every other folder has it. */
  .top:has(h2) { flex-wrap: wrap-reverse; }
  .up { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 32px; margin-left: -6px; padding: 0 6px; border-radius: 8px; color: var(--soft); font-size: 14px; }
  .up:hover, h2 button:hover { background: rgb(255 255 255 / 0.08); color: var(--ink); }
  .compact .switch { margin: 0 0 0 auto; }
  .compact .word { display: none; }
  .compact .switch button { width: 34px; padding: 0; justify-content: center; }
  h2 { min-width: 0; }
  h2 button { display: flex; align-items: center; gap: 9px; max-width: calc(100% + 6px); min-height: 32px; margin-left: -6px; padding: 0 8px 0 6px; border-radius: 8px; letter-spacing: -0.015em; }
  @container (max-width: 860px) { .word { display: none; } .switch button { width: 36px; padding: 0; justify-content: center; } }
  /* As narrow as a page: the way gets a line of its own. */
  @container (max-width: 560px) { header:not(.compact) { flex-wrap: wrap; padding: 8px 12px; } nav { order: 1; flex: 1 0 100%; } header:not(.compact) .switch { margin-left: auto; } }
  @container (max-width: 250px) { .compact { padding-left: 12px; } .up .one-line { display: none; } }
</style>
