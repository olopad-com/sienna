<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Carry from '@lucide/svelte/icons/folder-output';
  import Reconnect from '@lucide/svelte/icons/folder-sync';
  import type { ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { SORTS } from '../../shared/sorts.ts';
  import { host, service } from '../api.svelte.ts';
  import Notes from '@lucide/svelte/icons/sticky-note';
  import { folderKind, LOST, noteKind, NOTE_TYPES, SORT_KINDS, TALK, type Kind } from '../kinds.ts';
  import Glyph from '../parts/Glyph.svelte';
  import Head from '../parts/Head.svelte';
  import { needsHelp, store, TOP } from '../store.svelte.ts';
  import { factsOf, groundOf, thumb } from '../thumbs.ts';
  import { baseName, expires, foundThere, fullDate, lasting, ofDesktop } from '../words.ts';

  let { projectId }: { projectId: string } = $props();
  const project = $derived(store.project(projectId));
  const name = $derived(store.name(projectId));
  const lost = $derived(project?.folderState === 'missing');
  const { library } = $derived(store);
  const suggestion = $derived(lost && project?.conversations ? service.suggest(projectId).then((list) => list[0]) : null);
  /** All its files, as the menu and the file browser count them: also what commands printed, and what is in packages. */
  const all = $derived(store.measured[projectId] ?? null);
  const size = $derived(all && `${all.files} ${all.bytes} ${all.newest}`);
  let kept = $state.raw<Awaited<ReturnType<typeof service.browse>> | null>(null);
  $effect(() => {
    // Sorts and pictures go on together with the number above them, also during a search.
    void [store.round, size];
    let gone = false;
    void service.browse(projectId).then((found) => !gone && (kept = found), () => undefined);
    return () => (gone = true);
  });
  const running = $derived(project?.running.length ? 'Open in Claude Code now' : '');
  const types = $derived(NOTE_TYPES.map((type) => ({ type, kind: noteKind(type), total: kept?.notes.filter((one) => one.type === type).length ?? 0 })).filter((one) => one.total));
  const sorts = $derived(SORTS.map((sort) => ({ sort, kind: SORT_KINDS[sort], total: all?.sorts[sort] ?? 0 })).filter((one) => one.total));
  const pictures = $derived((kept?.pictures ?? []).filter((one) => factsOf(one) !== 'broken'));
  /** Where its files are is known once each was asked about. */
  const its = $derived(kept?.counted && all?.files ? kept : null);
  const place = $derived({ ...TOP, projectId });
  function notes(type: string | null = null): void {
    store.within(projectId);
    store.choose('note', type);
  }
  function conversations(): void {
    store.within(projectId);
    store.choose('conversation');
  }
  function look(at: ScratchFile): void {
    store.viewer = { files: pictures, at: pictures.indexOf(at) };
  }
  const shared = $derived(project?.memoryLink?.projectId ?? null);
  const first = (goes: number | null | undefined): string => (goes == null ? '' : `The first can go ${expires(goes)}.`);
  /** What deletes its conversations, and what deletes its files. */
  const fates = $derived.by(() => {
    if (!library) return { talks: '', files: '' };
    const { days, desktop, by, paused } = library.expiry;
    // Where its files are, or the next ones will be.
    const temp = library.expiry.temp.filter(({ root }, i) => (its ? its.temp.includes(root) : i === 0));
    const { talk, alone } = its?.goWith ?? { talk: true, alone: false };
    const unused = temp.reduce<number | null>((least, one) => (one.unused === null || (least !== null && least < one.unused) ? least : one.unused), null);
    const goes = (kept?.conversations ?? []).map((one) => one.goes);
    const dates = goes.filter((one) => one !== null);
    const talks = days === null ? `Claude Code deletes none of them at the moment, because it can’t make sense of ${store.tidy(paused ?? 'its settings')}.`
      : [`Deleted by Claude Code ${count(days, 'day')} after they were last used${by === null || by === project?.folder ? '' : `, because of the settings of ${store.nameOf(by)}`}.`, first(dates.length ? Math.min(...dates) : null), desktop !== undefined && (goes.length > dates.length || desktop !== null) ? ofDesktop(desktop) : ''].filter(Boolean).join(' ');
    const ways = [days !== null && talk ? 'with their conversation' : '', temp.some((one) => one.restart) ? 'when the computer restarts' : '', unused === null ? (temp.every((one) => one.known) ? '' : 'when the system clears its temp folder') : unused === 0 ? 'by the system every day' : `after ${lasting(unused)} in which nothing read or changed them`].filter(Boolean);
    const files = [
      ways.length ? `Deleted ${new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(ways)}.` : '',
      alone && days !== null ? `Saved results ${ways.length ? 'also ' : ''}go ${count(days, 'day')} after they were written.` : '',
    ].filter(Boolean);
    return { talks, files: files.length ? [...files, first(kept?.goes)].filter(Boolean).join(' ') : 'Nothing deletes them by itself.' };
  });
  const show = (path: string): void => void store.attempt(() => host.openFolder(path));
</script>

{#snippet part(kind: Kind, total: string, bytes: number | 'counting', says: string, open: (() => void) | null, button: string, chips: { kind: Kind; total: number; open: () => void }[])}
  <Glyph {kind} size={38} />
  <div class="about">
    <h2>{total}{#if bytes === 'counting'}<span class="wait"><span class="hidden">Counting</span></span>{:else if bytes}<span class="muted small">{formatBytes(bytes)}</span>{/if}{#if open}<button class="link small" onclick={open}>{button}</button>{/if}</h2>
    {#if chips.length > 1}
      <p class="chips">
        {#each chips as chip (chip.kind.word)}<button class="k-{chip.kind.tone}" onclick={chip.open}><span class="tone"><chip.kind.icon size={16} /></span>{chip.kind.word}<span class="muted">{chip.total.toLocaleString('en')}</span></button>{/each}
      </p>
    {/if}
    <p class="soft says">{says}</p>
  </div>
{/snippet}

{#if project}
  {const lame = $derived(needsHelp(project))}
  <Head large kind={lame ? LOST : folderKind('project')} title={name} live={running}>
    {#snippet meta()}<span class="path">{project.folder ? store.tidy(project.folder) : `Filed as ${project.id}`}</span>{/snippet}
    {#if !project.running.length && !project.sharedWith.length}
      <button class="button quiet icon" title="Remove everything Claude keeps for this project" aria-label="Remove everything Claude keeps for this project" onclick={() => (store.question = {
        title: `Remove everything about ${name}?`, text: `${count(project.notes, 'note')}, ${count(project.conversations, 'conversation')} and ${all ? count(all.files, 'file') : 'its files'}. The project folder itself is not touched. You can bring them back under Changes.`,
        yes: 'Remove everything', doing: 'Removing', run: () => store.remove(projectId, 'project') })}><Trash size={18} /></button>
    {/if}
  </Head>
  <article>
    {#if needsHelp(project)}
      <div class="lost k-lost">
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
      <button class="button primary" onclick={() => store.open({ at: 'carry', projectId })}>{#if lost}<Reconnect size={18} />Reconnect{:else}<Carry size={18} />Copy or move to another folder{/if}</button>
      <button class="button" onclick={() => store.open({ at: 'backup', scope: { kind: 'project', projectId } })}><Archive size={18} />Back up</button>
      {#if project.folder && !lost}<button class="button" onclick={() => show(project.folder ?? '')}><FolderOpen size={18} />Open folder</button>{/if}
      {#if lost}<button class="button quiet" onclick={() => void store.setQuiet(projectId, !store.quiet.has(projectId))}>{store.quiet.has(projectId) ? 'Remind me about this' : 'Stop reminding me'}</button>{/if}
    </div>

    {#if project.running.length}<p class="fact"><strong><span class="dot"></span>{count(project.running.length, 'open session')}</strong>{project.running.map((one) => one.name || baseName(one.cwd)).join(', ')}</p>{/if}
    {#if shared}<p class="fact"><strong>Shares its memory</strong><span>with <button class="link" onclick={() => store.open({ at: 'project', projectId: shared })}>{store.name(shared)}</button>. A note written in one appears in the other.</span></p>{/if}
    {#if project.sharedWith.length}<p class="fact"><strong>Its memory is shared</strong><span>{#each project.sharedWith as id, i (id)}{i ? ', ' : 'with '}<button class="link" onclick={() => store.open({ at: 'project', projectId: id })}>{store.name(id)}</button>{/each}. Removing notes here removes them there.</span></p>{/if}
    {#if project.memoryFrom}{const from = $derived(project.memoryFrom)}<p class="fact"><strong>Part of a larger project</strong><span>Claude reads the memory of <button class="link" onclick={() => store.open({ at: 'project', projectId: from })}>{store.name(from)}</button> here.</span></p>{/if}

    <h2 class="title">What Claude keeps</h2>
    <div class="kept">
      {@render part({ ...noteKind('project'), icon: Notes }, count(project.notes, 'memory note'), project.noteBytes, 'Read at the start of every session. They stay until you or Claude remove them.', project.notes ? () => notes() : null, 'Show notes',
        types.map((one) => ({ ...one, open: () => notes(one.type) })))}
      {@render part(TALK, count(project.conversations, 'conversation'), project.conversationBytes, fates.talks, project.conversations ? conversations : null, 'Show conversations', [])}
      {@render part(SORT_KINDS.media, all ? count(all.files, 'file') : 'Files', all?.files === 0 ? 0 : (all?.bytes ?? 'counting'),
        fates.files, all?.files ? () => store.browse({ place, show: 'folders', only: null }) : null, 'Browse files',
        sorts.map((one) => ({ ...one, open: () => store.browse(one.sort === 'media' ? { place, show: 'gallery', only: null } : { place, show: 'latest', only: one.sort }) })))}
    </div>
    {#if all?.sorts.media && !kept?.counted}
      <div class="pictures" aria-hidden="true">{#each { length: Math.min(5, all.sorts.media) }, i (i)}<span class="wait"></span>{/each}</div>
    {:else if pictures.length}
      <div class="pictures">
        {#each pictures.slice(0, 5) as one (one.path)}<button title={one.file} aria-label="Open {baseName(one.file)}" onclick={() => look(one)}><img alt="" class={groundOf(one)} {@attach thumb(one.path, one.modified)} /></button>{/each}
        {#if (kept?.images ?? 0) > 5}<button class="more" onclick={() => store.browse({ place, show: 'gallery', only: null })} aria-label="Show all pictures">+{((kept?.images ?? 0) - 5).toLocaleString('en')}</button>{/if}
      </div>
    {/if}
    <p class="muted small last">{project.lastUsed ? `Last used ${fullDate(project.lastUsed)}. ` : ''}{#if library}<button class="link" onclick={() => show(`${library.configDir}/projects/${project.id}`)}>Open the folder these are kept in</button>{/if}</p>
  </article>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 48px 86px; }
  .lost { background: var(--wash); border-radius: 12px; padding: 18px 22px; margin-bottom: 20px; display: grid; gap: 8px; max-width: 66ch; color: var(--reading); }
  .lost h2 { color: var(--warn); }
  .lost strong { font-weight: 600; color: var(--ink); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 26px; }
  .fact { display: grid; max-width: 66ch; margin-bottom: 14px; color: var(--soft); }
  .fact strong { display: flex; align-items: center; gap: 8px; color: var(--ink); font-weight: 600; }
  .title { margin: 34px 0 16px; }
  .kept { display: grid; grid-template-columns: 38px 1fr; gap: 22px 18px; max-width: 720px; }
  .about { min-width: 0; display: grid; gap: 6px; }
  .about h2 { display: flex; align-items: baseline; gap: 10px; font-size: 19px; }
  .about h2 .small { font-weight: 400; letter-spacing: 0; }
  .about h2 .wait { position: relative; width: 52px; height: 12px; border-radius: 4px; background: var(--hover); }
  .about h2 .link { margin-left: auto; font-weight: 600; }
  .says { max-width: 60ch; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0; }
  .chips button { display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 11px 0 9px; border-radius: 8px; background: var(--deep); font-size: 14px; font-weight: 500; }
  .chips button:hover { background: var(--hover); }
  .chips .tone { display: grid; }
  .chips .muted { color: var(--tone); }
  .pictures { display: flex; gap: 8px; margin: 14px 0 0 56px; max-width: 664px; }
  .pictures button { flex: 0 1 124px; min-width: 0; border-radius: 6px; }
  .pictures .wait { flex: 0 1 124px; aspect-ratio: 3 / 2; border-radius: 6px; }
  .pictures img { display: block; width: 100%; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 6px; background: var(--under, var(--well)); }
  .pictures .more { flex: 0 0 56px; background: var(--raised); color: var(--soft); font-weight: 600; text-align: center; }
  .pictures .more:hover { background: var(--hover); color: var(--ink); }
  .last { margin-top: 26px; }
  @container (max-width: 640px) { article { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 16px; padding-right: 16px; } .kept { gap: 20px 12px; } .pictures { margin-left: 0; } .about h2 { flex-wrap: wrap; } }
</style>
