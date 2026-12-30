<script lang="ts">
  import AllProjects from '@lucide/svelte/icons/layout-grid';
  import FilesIcon from '@lucide/svelte/icons/files';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderSymlink from '@lucide/svelte/icons/folder-symlink';
  import FolderX from '@lucide/svelte/icons/folder-x';
  import Library from '@lucide/svelte/icons/library';
  import Notes from '@lucide/svelte/icons/sticky-note';
  import type { ItemKind } from '../core/types.ts';
  import { SORTS } from '../shared/sorts.ts';
  import { noteKind, NOTE_TYPES, SORT_KINDS, TALK, type Kind as Look } from './kinds.ts';
  import Total from './parts/Total.svelte';
  import { needsHelp, store, TOP, type Kind } from './store.svelte.ts';

  const KINDS: { kind: Kind; label: string; icon: Look['icon'] }[] = [
    { kind: 'all', label: 'Everything', icon: Library }, { kind: 'note', label: 'Memory notes', icon: Notes }, { kind: 'conversation', label: 'Conversations', icon: TALK.icon }, { kind: 'file', label: 'Files', icon: FilesIcon },
  ];
  const totals = $derived.by((): Record<Kind, number | null> => {
    const { results, lists } = store;
    const one = store.searching && results ? results.totals : lists && { note: lists.notes.length, conversation: lists.conversations.length, file: store.sum?.files ?? null };
    return one ? { all: one.file === null ? null : one.note + one.conversation + one.file, ...one } : { all: null, note: null, conversation: null, file: null };
  });

  interface Part {
    look: Look;
    total: number | null;
    chosen: boolean;
    choose: () => void;
  }
  /** What the chosen kind is made of: also the key to the colours. */
  const parts = $derived.by((): Part[] => {
    const { lists, kind, noteType, browsing } = store;
    if (!lists || store.searching) return [];
    if (kind === 'note') {
      const count = (type: string): number => lists.notes.filter((one) => one.type === type).length;
      return NOTE_TYPES.map((type) => ({ look: noteKind(type), total: count(type), chosen: noteType === type, choose: () => store.choose('note', noteType === type ? null : type) }));
    }
    if (kind !== 'file') return [];
    const sorts = store.sum?.sorts;
    return SORTS.filter((sort) => sorts?.[sort] || sort !== 'other').map((sort) => {
      const change = sort === 'media' ? ({ show: 'gallery', only: null } as const) : ({ show: 'latest', only: sort } as const);
      return { look: SORT_KINDS[sort], total: sorts?.[sort] ?? null, chosen: browsing.show === change.show && browsing.only === change.only, choose: () => store.browse({ ...change, place: { ...TOP, projectId: store.projectId } }) };
    });
  });
  const inPart = $derived(parts.some((one) => one.chosen));

  const byProject = $derived(store.searching ? store.results?.byProject : undefined);
  const projects = $derived(store.projects.filter((one) => !byProject || byProject[one.id] || one.id === store.projectId));
  const size = (id: string, kind: Kind): number | null => {
    if (byProject) return byProject[id] ?? 0;
    const one = store.project(id);
    if (!one) return 0;
    const sizes: Record<ItemKind, number | null> = { note: one.notes, conversation: one.conversations, file: store.measured[id]?.files ?? null };
    return kind !== 'all' ? sizes[kind] : sizes.file === null ? null : one.notes + one.conversations + sizes.file;
  };
</script>

<nav aria-label="What to show">
  <ul>
    {#each KINDS as { kind, label, icon: Icon } (kind)}
      <li>
        <button class={['row', { part: inPart && store.kind === kind }]} aria-current={store.kind === kind} onclick={() => store.choose(kind)}><Icon size={18} /><span>{label}</span><span class="n"><Total n={totals[kind]} /></span></button>
        {#if store.kind === kind && parts.length}
          <ul class="parts">
            {#each parts as { look, total, chosen, choose } (look.word)}
              <li><button class="row k-{look.tone}" aria-current={chosen} disabled={total === 0 && !chosen} onclick={choose}><span class="tone"><look.icon size={16} /></span><span class="one-line">{look.word}</span><span class="n"><Total n={total} /></span></button></li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
  <h2>Projects</h2>
  <ul class="projects">
    <li><button class="row all" aria-current={store.projectId === null} onclick={() => store.within(null)}><AllProjects size={18} /><span>All projects</span></button></li>
    {#each projects as project (project.id)}
      {const lost = $derived(needsHelp(project) && !store.quiet.has(project.id))}
      <li>
        <button class="row" aria-current={store.projectId === project.id} title={project.folder ?? project.id} onclick={() => store.within(project.id)}>
          {#if lost}<span class="lost"><FolderX size={18} aria-label="Folder missing" /></span>
          {:else if project.memoryLink}<span class="folder"><FolderSymlink size={18} aria-label="Shares another project’s memory" /></span>
          {:else}<span class="folder"><FolderIcon size={18} /></span>{/if}
          <span class="one-line">{store.name(project.id)}</span>
          {#if project.running.length}<span class="dot" title="Open in Claude Code now"><span class="hidden">Open in Claude Code now</span></span>{/if}
          <span class="n"><Total n={size(project.id, store.kind)} /></span>
        </button>
      </li>
    {/each}
  </ul>
</nav>

<style>
  nav { min-height: 0; display: flex; flex-direction: column; margin-right: -8px; }
  ul { list-style: none; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; }
  nav > ul { padding-right: 12px; }
  nav > ul.projects { flex: 1; overflow-y: auto; scrollbar-gutter: stable; align-content: start; padding-right: 0; padding-bottom: 8px; }
  h2 { font-size: 15px; letter-spacing: 0; padding: 22px 10px 8px; }
  .row { width: 100%; display: flex; align-items: center; gap: 11px; min-height: 36px; padding: 0 10px; border-radius: 8px; color: var(--soft); font-weight: 500; }
  .row:focus-visible { outline-offset: -2px; }
  .row:hover:not(:disabled) { background: var(--surface); color: var(--ink); }
  .row[aria-current='true'], .row[aria-current='true']:not(.part, .all):hover { background: var(--raised); color: var(--ink); font-weight: 600; }
  .row[aria-current='true'] > :global(svg:first-child) { color: var(--accent); }
  /* Not a second place to be: every project is what there is without a choice. */
  .row.part, .row.all[aria-current='true']:not(:hover) { background: none; }
  .row.all[aria-current='true'] > :global(svg:first-child) { color: inherit; }
  .row:disabled { color: var(--off); }
  .row:disabled .tone { opacity: 0.5; }
  .row > span:not(.n) { min-width: 0; }
  .row > span:first-of-type:not(.tone, .folder, .lost) { white-space: nowrap; }
  .n { margin-left: auto; color: var(--muted); font-size: 14px; font-weight: 400; }
  .row:disabled .n { color: var(--off); }
  .parts { padding: 2px 0 6px 18px; gap: 1px; }
  .parts .row { min-height: 32px; font-size: 14px; gap: 9px; }
  .tone, .folder, .lost { flex: none; display: grid; }
  .folder { color: var(--folder); }
  .lost { color: var(--warn); }
  @media (max-height: 600px) { nav { overflow-y: auto; scrollbar-gutter: stable; } nav > ul { padding-right: 0; } nav > ul.projects { flex: none; overflow: visible; } }
  /* Without room to stand further in, they begin where the word above them does. */
  @media (max-width: 1140px) { .parts { padding-left: 0; } .parts .row { gap: 7px; } .parts .tone { margin-right: 6px; } }
  @media (max-width: 1000px) { .row { gap: 8px; padding: 0 8px; } .parts .row { gap: 5px; } .parts .tone { margin-right: 5px; } }
</style>
