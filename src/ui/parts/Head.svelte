<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Folder from '@lucide/svelte/icons/folder';
  import List from '@lucide/svelte/icons/list';
  import type { Kind } from '../kinds.ts';
  import { store } from '../store.svelte.ts';
  import Glyph from './Glyph.svelte';

  /** The top of whatever is open: what it is, in its colour, its name, and what can be done with it. */
  let { kind, title, live = false, projectId, large = false, waiting = false, heading = $bindable(), meta, children }: {
    kind: Pick<Kind, 'tone' | 'icon'> & { word?: string };
    title: string;
    /** Said while it is going on, as in "Open in Claude Code now". `true` when one of the facts says it. */
    live?: string | boolean;
    projectId?: string;
    /** Two lines, for a page to read from the top. */
    large?: boolean;
    /** The buttons can't be used yet, but have their room: a title that wraps when they come would move the page. */
    waiting?: boolean;
    /** To put the keyboard there. */
    heading?: HTMLElement;
    /** Facts, each in an element of its own. */
    meta?: Snippet;
    /** Buttons. */
    children?: Snippet;
  } = $props();

  /** Words with a hyphen, as the names of most folders, are every other one. */
  const pieces = $derived(large ? title.split(/(\S+-\S+)/) : [title]);

  async function list(): Promise<void> {
    if (store.inFiles) store.browse();
    else store.choose(store.kind, store.noteType);
    await tick();
    document.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus({ preventScroll: true });
  }
</script>

{#snippet name()}
  <Glyph {kind} size={large ? 42 : 36} now={Boolean(live)} />
  <div class="words">
    <h1 {title} tabindex="-1" bind:this={heading}>{#each pieces as piece, i (i)}{#if i % 2}<span class="whole">{piece}</span>{:else}{piece}{/if}{/each}</h1>
    <p class="meta">
      {#if kind.word}<strong class="tone">{kind.word}</strong>{/if}
      {#if typeof live === 'string' && live}<span class="live">{live}</span>{/if}
      {#if projectId && !large}<button class="project" onclick={() => store.open({ at: 'project', projectId })}><Folder size={15} />{store.name(projectId)}</button>{/if}
      {@render meta?.()}
    </p>
  </div>
{/snippet}

<header class={['k-' + kind.tone, { large }]}>
  <button class="button quiet icon" data-again="back" aria-label="Back" title="Back (Alt+Left)" disabled={!store.trail.length} onclick={() => store.back()}><ArrowLeft size={18} /></button>
  <button class="button quiet icon list" aria-label="Show the list" title="Show the list" onclick={() => void list()}><List size={18} /></button>
  {#if large}
    {#if projectId}<button class="button quiet inside" onclick={() => store.open({ at: 'project', projectId })}><Folder size={18} color="var(--folder)" /><span class="one-line">{store.name(projectId)}</span></button>{/if}
  {:else}
    <div class="name">{@render name()}</div>
  {/if}
  <div class={['actions', { waiting }]}>{@render children?.()}</div>
  {#if large}<div class="name">{@render name()}</div>{/if}
</header>

<style>
  header { --behind: var(--wash); flex: none; display: flex; align-items: center; gap: 4px; padding: 12px 16px 12px 14px; background: var(--wash); }
  .large { flex-wrap: wrap; padding-bottom: 20px; }
  /* What is no kind of thing has no wash. */
  .k-other { --wash: var(--surface); }
  .large .name { flex: 1 0 100%; gap: 18px; padding: 10px 24px 0 12px; align-items: flex-start; }
  .name { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding-left: 6px; }
  /* All the room there is, also before its facts are known: with them it would be another height. */
  .words { flex: 1; min-width: 0; display: grid; gap: 1px; }
  h1 { font-size: 20px; letter-spacing: -0.02em; line-height: 1.2; text-wrap: wrap; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .large h1 { display: block; font-size: 28px; letter-spacing: -0.03em; line-height: 1.12; text-wrap: balance; }
  .whole { display: inline-block; max-width: 100%; }
  .large .words { gap: 6px; }
  .meta { display: flex; flex-wrap: wrap; gap: 0 14px; font-size: 14px; color: var(--soft); }
  .meta strong { font-weight: 600; }
  .live { font-weight: 600; }
  .project { display: inline-flex; align-items: center; gap: 6px; border-radius: 4px; }
  .project:hover { color: var(--ink); }
  .inside { min-width: 0; }
  .actions { margin-left: auto; flex: none; display: flex; align-items: center; gap: 2px; }
  .waiting { visibility: hidden; }
  header :global(.button.quiet:hover:not(:disabled)) { background: rgb(255 255 255 / 0.08); }
  .button:disabled { background: none; }
  /* Where the page stands in the place of its list. */
  .list { display: none; }
  @media (max-width: 860px) { .list { display: inline-flex; } }
  @container (max-width: 700px) { .actions :global(.label) { display: none; } .actions :global(.button:has(.label)) { width: 36px; padding: 0; } }
  @container (max-width: 520px) { header { padding-inline: 8px; } .large .name { padding-inline: 8px; gap: 12px; } .large h1 { font-size: 24px; } }
  /* Too narrow for a name between the buttons: it gets a row of its own. */
  @container (max-width: 430px) { header { flex-wrap: wrap; } .name { order: 1; flex: 1 0 100%; } }
</style>
