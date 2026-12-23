<script lang="ts">
  import FolderX from '@lucide/svelte/icons/folder-x';
  import Link from '@lucide/svelte/icons/link-2';
  import { needsHelp, store, type Kind } from './store.svelte.ts';

  const KINDS: { kind: Kind; label: string }[] = [
    { kind: 'all', label: 'Everything' }, { kind: 'note', label: 'Memory notes' }, { kind: 'conversation', label: 'Conversations' }, { kind: 'file', label: 'Scratchpad files' },
  ];
  const totals = $derived.by((): Record<Kind, number | null> => {
    const { results, lists } = store;
    const one = store.searching && results ? results.totals : lists && { note: lists.notes.length, conversation: lists.conversations.length, file: lists.filesTotal };
    return one ? { all: one.file === null ? null : one.note + one.conversation + one.file, ...one } : { all: null, note: null, conversation: null, file: null };
  });
  const byProject = $derived(store.searching ? store.results?.byProject : undefined);
  const projects = $derived(store.projects.filter((one) => !byProject || byProject[one.id] || one.id === store.projectId));
  const size = (id: string): number => {
    if (byProject) return byProject[id] ?? 0;
    const one = store.project(id);
    return one ? one.notes + one.conversations + (one.files ?? 0) : 0;
  };
</script>

<nav aria-label="What to show">
  <ul>
    {#each KINDS as { kind, label } (kind)}
      <li><button class="row" aria-current={store.kind === kind} onclick={() => (store.kind = kind)}><span>{label}</span><span class="n">{totals[kind]?.toLocaleString('en') ?? ''}</span></button></li>
    {/each}
  </ul>
  <h2>Projects</h2>
  <ul class="projects">
    <li><button class="row" aria-current={store.projectId === null} onclick={() => store.within(null)}><span>All projects</span></button></li>
    {#each projects as project (project.id)}
      <li>
        <button class="row" aria-current={store.projectId === project.id} title={project.folder ?? project.id} onclick={() => store.within(project.id)}>
          <span class="one-line">{store.name(project.id)}</span>
          {#if needsHelp(project) && !store.quiet.has(project.id)}<span class="warn"><FolderX size={16} aria-label="Folder missing" /></span>
          {:else if project.memoryLink}<span class="muted"><Link size={16} aria-label="Shares another project’s memory" /></span>{/if}
          {#if project.running.length}<span class="open" title="Open in Claude Code now"><span class="hidden">Open in Claude Code now</span></span>{/if}
          <span class="n">{size(project.id).toLocaleString('en')}</span>
        </button>
      </li>
    {/each}
  </ul>
</nav>

<style>
  nav { min-height: 0; display: flex; flex-direction: column; margin-right: -8px; }
  ul { list-style: none; padding: 0 12px 0 0; display: grid; gap: 2px; }
  .projects { flex: 1; overflow-y: auto; scrollbar-gutter: stable; align-content: start; padding-right: 0; padding-bottom: 8px; }
  h2 { font-size: 14px; font-weight: 500; letter-spacing: 0; color: var(--muted); padding: 22px 12px 6px; }
  .row { width: 100%; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 12px; border-radius: 8px; color: var(--soft); font-weight: 500; }
  .row:focus-visible { outline-offset: -2px; }
  .row:hover { background: var(--surface); color: var(--ink); }
  .row[aria-current='true'] { background: var(--raised); color: var(--ink); font-weight: 600; }
  .n { margin-left: auto; color: var(--muted); font-size: 14px; font-weight: 400; }
  .warn { color: var(--warn); }
  .warn, .muted { display: grid; }
  .open { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--ink); }
</style>
