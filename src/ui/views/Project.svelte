<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { count, formatBytes } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import Bar from '../parts/Bar.svelte';
  import { needsHelp, store } from '../store.svelte.ts';
  import { baseName, dateOnly, foundThere, fullDate } from '../words.ts';

  let { projectId }: { projectId: string } = $props();
  const project = $derived(store.project(projectId));
  const name = $derived(store.name(projectId));
  const lost = $derived(project?.folderState === 'missing');
  const { library } = $derived(store);
  const suggestion = $derived(lost && project?.conversations ? service.suggest(projectId).then((list) => list[0]) : null);
  /** Claude Code deletes a conversation this many days after it was last used. */
  const oldest = $derived(service.browse(projectId).then(({ conversations }) => conversations.at(-1)?.modified ?? 0));
  const shared = $derived(project?.memoryLink?.projectId ?? null);
  const until = (time: number): string => {
    const at = time + (library?.retentionDays ?? 30) * 86_400_000;
    return at < Date.now() ? 'The oldest here can go any day.' : `The oldest here goes on ${dateOnly(at)}.`;
  };
  const show = (path: string): void => void store.attempt(() => host.openFolder(path));
</script>

<Bar>
  {#if project && !project.running.length && !project.sharedWith.length}
    <button class="button quiet icon" title="Remove everything Claude keeps for this project" aria-label="Remove everything Claude keeps for this project" onclick={() => (store.question = {
      title: `Remove everything about ${name}?`, text: `${count(project.notes, 'note')}, ${count(project.conversations, 'conversation')} and ${count(project.files ?? 0, 'scratchpad file')}. The project folder itself is not touched. You can bring them back under Changes.`,
      yes: 'Remove everything', run: () => store.remove(projectId, 'project') })}><Trash size={18} /></button>
  {/if}
</Bar>

{#if project}
  <article>
    <h1>{name}</h1>
    <p class="soft path place">{project.folder ? store.tidy(project.folder) : `Filed as ${project.id}`}</p>

    {#if needsHelp(project)}
      <div class="lost">
        {#if lost}
          <h2>Claude can’t find this project any more</h2>
          <p>The folder above does not exist now. If you renamed or moved it, everything Claude learned is still here, but a new session won’t see it.</p>
          {#await suggestion then found}
            {#if found}<p>It looks like <strong class="path">{store.tidy(found.folder)}</strong>: {foundThere(found.found, found.checked)}.</p>{/if}
          {/await}
        {:else}
          <h2>The memory it shares is gone</h2>
          <p>This project reads its notes from <span class="path">{store.tidy(project.memoryLink?.target ?? '')}</span>, which no longer exists.</p>
        {/if}
      </div>
    {/if}

    <div class="actions">
      <button class="button primary" onclick={() => store.open({ at: 'carry', projectId })}>{lost ? 'Reconnect' : 'Carry to another folder'}</button>
      <button class="button" onclick={() => store.open({ at: 'backup', scope: { kind: 'project', projectId } })}><Archive size={18} />Back up</button>
      {#if project.folder && !lost}<button class="button" onclick={() => show(project.folder ?? '')}><FolderOpen size={18} />Open folder</button>{/if}
      {#if lost}<button class="button quiet" onclick={() => void store.setQuiet(projectId, !store.quiet.has(projectId))}>{store.quiet.has(projectId) ? 'Remind me about this' : 'Stop reminding me'}</button>{/if}
    </div>

    {#if project.running.length}<p class="fact"><strong>Open in Claude Code now</strong>{project.running.map((one) => one.name || baseName(one.cwd)).join(', ')}</p>{/if}
    {#if shared}<p class="fact"><strong>Shares its memory</strong><span>with <button class="link" onclick={() => store.open({ at: 'project', projectId: shared })}>{store.name(shared)}</button>. A note written in one appears in the other.</span></p>{/if}
    {#if project.sharedWith.length}<p class="fact"><strong>Its memory is shared</strong><span>{#each project.sharedWith as id, i (id)}{i ? ', ' : 'with '}<button class="link" onclick={() => store.open({ at: 'project', projectId: id })}>{store.name(id)}</button>{/each}. Removing notes here removes them there.</span></p>{/if}
    {#if project.memoryFrom}{const from = $derived(project.memoryFrom)}<p class="fact"><strong>Part of a larger project</strong><span>Claude reads the memory of <button class="link" onclick={() => store.open({ at: 'project', projectId: from })}>{store.name(from)}</button> here.</span></p>{/if}

    <h2 class="kept">What Claude keeps</h2>
    <table>
      <tbody>
        <tr>
          <th scope="row">Memory notes</th>
          <td><strong>{project.notes.toLocaleString('en')}</strong><span class="muted small">{formatBytes(project.noteBytes)}</span></td>
          <td class="soft">Read at the start of every session. They stay until you or Claude remove them.</td>
        </tr>
        <tr>
          <th scope="row">Conversations</th>
          <td><strong>{project.conversations.toLocaleString('en')}</strong><span class="muted small">{formatBytes(project.conversationBytes)}</span></td>
          <td class="soft">Deleted by Claude Code {library?.retentionDays} days after they were last used. {#await oldest then time}{#if time}{until(time)}{/if}{/await}</td>
        </tr>
        <tr>
          <th scope="row">Scratchpad files</th>
          <td><strong>{project.files?.toLocaleString('en') ?? '…'}</strong><span class="muted small">{project.scratchpadBytes === null ? '' : formatBytes(project.scratchpadBytes)}</span></td>
          <td class="soft">{library?.scratchpadStore === 'memory' ? 'Kept in this computer’s memory: a restart deletes them.' : 'Kept in the temp folder, which the system empties now and then.'}</td>
        </tr>
      </tbody>
    </table>
    <p class="muted small last">{project.lastUsed ? `Last used ${fullDate(project.lastUsed)}. ` : ''}{#if library}<button class="link" onclick={() => show(`${library.configDir}/projects/${project.id}`)}>Open the folder these are kept in</button>{/if}</p>
  </article>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 12px 40px 48px 34px; }
  .place { font-size: 16px; margin: 8px 0 22px; }
  .lost { background: var(--raised); border-radius: 16px; padding: 20px 24px; margin-bottom: 20px; display: grid; gap: 8px; max-width: 66ch; color: var(--reading); }
  .lost h2 { color: var(--warn); }
  .lost strong { font-weight: 600; color: var(--ink); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 26px; }
  .fact { display: grid; max-width: 66ch; margin-bottom: 14px; color: var(--soft); }
  .fact strong { color: var(--ink); font-weight: 600; }
  .kept { margin: 34px 0 6px; }
  table { border-collapse: separate; border-spacing: 0 4px; width: 100%; max-width: 760px; }
  th, td { text-align: left; vertical-align: top; padding: 14px 20px 14px 0; background: var(--raised); }
  th { border-radius: 8px 0 0 8px; padding-left: 16px; }
  td:last-child { border-radius: 0 8px 8px 0; }
  th { font-weight: 600; white-space: nowrap; }
  td:nth-child(2) { white-space: nowrap; }
  td strong { display: block; font-size: 21px; line-height: 1.1; letter-spacing: -0.02em; }
  td:last-child { padding-right: 16px; }
  .last { margin-top: 14px; }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
