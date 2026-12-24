<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import { tick, untrack } from 'svelte';
  import type { Outcome, RestoredProject, RestorePreview } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import Head from '../parts/Head.svelte';
  import Check from '../parts/Check.svelte';
  import Choice from '../parts/Choice.svelte';
  import Progress from '../parts/Progress.svelte';
  import { store } from '../store.svelte.ts';
  import { baseName, dateOnly } from '../words.ts';

  let { file }: { file: string } = $props();
  let preview = $state.raw<RestorePreview | null>(null);
  let error = $state('');
  let mode = $state<'add' | 'replace'>('add');
  let personal = $state(false);
  let settings = $state(false);
  let working = $state(false);
  let outcome = $state.raw<Outcome | null>(null);
  let title: HTMLElement | undefined = $state();
  const targets = new SvelteMap<string, { folder: string | null; include: boolean }>();
  const PLATFORMS: Record<string, string> = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' };

  untrack(() => service.previewRestore(file)).then((found) => {
    for (const one of found.projects) targets.set(one.id, { folder: one.suggestedFolder, include: one.suggestedFolder !== null });
    preview = found;
  }, (caught: Error) => (error = caught.message));

  const chosen = $derived([...targets].filter(([, one]) => one.include && one.folder !== null));
  /** What the folder settings of the chosen projects would let Claude Code run. */
  const runs = $derived((preview?.projects ?? []).filter((one) => targets.get(one.id)?.include).flatMap((one) => one.programs.map((program) => ({ ...program, project: one.name }))));
  const leftOut = $derived(runs.length > 0 && !settings);
  const possible = $derived([...targets].filter(([, one]) => one.folder !== null));
  const selectAll = (include: boolean): void => {
    for (const [id, one] of possible) targets.set(id, { ...one, include });
  };
  const written = (one: RestoredProject): string =>
    [one.notes && count(one.notes, 'note'), one.conversations && count(one.conversations, 'conversation'), one.scratchpadFiles && count(one.scratchpadFiles, 'scratchpad file'), one.left && `${one.left.toLocaleString('en')} left out`].filter(Boolean).join(', ') || (one.written ? 'Settings, links or its list of notes' : 'Complete already');
  const included = (id: string, include: boolean): void => {
    const target = targets.get(id);
    if (!target) return;
    targets.set(id, { ...target, include });
    if (include && target.folder === null) void choose(id);
  };
  async function choose(id: string): Promise<void> {
    const folder = await store.attempt(() => host.chooseFolder('Choose the folder this project is in now', store.library?.homeDir));
    const target = targets.get(id);
    if (target) targets.set(id, folder ? { folder, include: true } : { ...target, include: target.include && target.folder !== null });
  }
  async function go(): Promise<void> {
    working = true;
    const result = await store.change(`Restoring ${baseName(file)}`, () => service.restore({ file, mode, personal, settings: settings && runs.length > 0, targets: chosen.map(([projectId, one]) => ({ projectId, folder: one.folder ?? '', include: true })) }));
    working = false;
    if (!result) return;
    await store.refresh();
    outcome = result;
    await tick();
    title?.focus();
  }
</script>

<Head large bind:heading={title} kind={{ tone: 'other', icon: ArchiveRestore }} title={error ? 'This backup can’t be read' : (outcome?.title ?? `Restore ${baseName(file)}`)} />
{#if error}
  <article><p class="soft lead">{error}</p><button class="button" onclick={() => { store.back(); void store.restore(); }}>Choose another file</button></article>
{:else if outcome}
  {const { activityId, title: what, detail, restored = [] } = $derived(outcome)}
  {const only = $derived(restored.length === 1 ? store.project(restored[0]?.id ?? '') : undefined)}
  <article>
    <p class="soft lead">{detail}.{leftOut ? ' MCP servers and allowed tools were not restored, because that box was not ticked.' : ''}</p>
    <ul class="results">
      {#each restored as one, i (i)}
        <li>
          <span><strong>{one.name}</strong><span class="muted small">{written(one)}</span></span>
          <span class="path soft">{store.tidy(one.folder)}</span>
          {#if store.project(one.id) && !only}<button class="link" aria-label="Open {one.name}" onclick={() => store.open({ at: 'project', projectId: one.id })}>Open</button>{/if}
        </li>
      {/each}
    </ul>
  </article>
  <footer>
    {#if only}<button class="button primary" onclick={() => { store.trail = []; store.open({ at: 'project', projectId: only.id }); }}>Open {only.name}</button>
    {:else}<button class="button primary" onclick={() => store.back()}>Done</button>{/if}
    {#if activityId}<button class="button on-raised" onclick={async () => (await store.undo(activityId, what)) && store.back()}>Undo</button>{/if}
  </footer>
{:else if preview}
  {const { manifest } = $derived(preview)}
  <article>
    <p class="soft lead">Made on {dateOnly(Date.parse(manifest.created))} on {PLATFORMS[manifest.platform] ?? 'another computer'}, {count(manifest.files, 'file')}, {formatBytes(manifest.bytes)} before compression.</p>

    <h2>If something is already here</h2>
    <Choice bind:value={mode} label="If something is already here" options={[
      { value: 'add', label: 'Add what is missing', detail: 'Nothing here is changed. A note that differs is added beside the one you have.' },
      { value: 'replace', label: 'Go back to the backup', detail: 'What is here is set aside first, and Undo brings it back.' },
    ]} />

    <div class="head">
      <h2>{preview.projects.length === 1 ? 'Where it goes' : 'What to restore, and where'}</h2>
      {#if possible.length > 1}
        <button class="link" onclick={() => selectAll(chosen.length < possible.length)}>{chosen.length < possible.length ? 'Select all' : 'Select none'}</button>
      {/if}
    </div>
    <ul>
      {#each preview.projects as project (project.id)}
        {const target = $derived(targets.get(project.id))}
        <li>
          <Check bind:checked={() => target?.include ?? false, (value) => included(project.id, value)} label={project.name}
            detail={[project.notes && count(project.notes, 'note'), project.sessions.length && count(project.sessions.length, 'conversation'), project.scratchpadFiles && count(project.scratchpadFiles, 'scratchpad file')].filter(Boolean).join(', ') || 'Shares another project’s memory'} />
          <div class="to">
            {#if target?.folder}<span class="path">{store.tidy(target.folder)}</span>{:else}<span class="muted">Its folder was {project.folder ?? 'unknown'}</span>{/if}
            <button class="link" onclick={() => void choose(project.id)}>{target?.folder ? 'Change' : 'Choose a folder'}</button>
            {#if target?.folder === project.suggestedFolder && project.suggestedFolder}
              <span class="muted small">{[!project.folderExists && 'This folder doesn’t exist yet. Claude will know the project once it does.', project.here.notes + project.here.conversations > 0 && `Already here: ${[project.here.notes && count(project.here.notes, 'note'), project.here.conversations && count(project.here.conversations, 'conversation')].filter(Boolean).join(' and ')}.`].filter(Boolean).join(' ')}</span>
            {/if}
          </div>
        </li>
      {/each}
    </ul>

    {#if runs.length}
      <div class="personal">
        <Check bind:checked={settings} label="MCP servers and allowed tools" detail="Claude Code runs these. Only restore them from a backup you made yourself." />
        <ul class="runs">
          {#each runs as one, i (i)}<li><span>{one.what}<span class="muted small">{one.project}</span></span><code>{one.runs}{#each one.with as more (more)}<span class="more">{more}</span>{/each}</code></li>{/each}
        </ul>
      </div>
    {/if}
    {#if manifest.personal.length}
      <div class="personal"><Check bind:checked={personal} label="Your own instructions and settings" detail="Settings can contain programs that Claude Code runs. Only restore them from a backup you made yourself." /></div>
    {/if}
  </article>
  <footer>
    {#if working}<Progress />{:else}
      <button class="button primary" disabled={!chosen.length && !personal} onclick={() => void go()}>{!chosen.length ? (personal ? 'Restore settings' : 'Choose a project first') : `Restore ${chosen.length === 1 ? (preview.projects.find((one) => one.id === chosen[0]?.[0])?.name ?? '') : count(chosen.length, 'project')}`}</button>
      <button class="button quiet" onclick={() => store.back()}>Cancel</button>
      <span class="muted small">{mode === 'add' ? 'Only adds what is missing' : 'Replaces what is here now'}{leftOut ? ', without MCP servers and allowed tools' : ''}. You can undo it under Changes.</span>
    {/if}
  </footer>
{:else}
  <article aria-busy="true"><div class="wait" style:height="34px" style:width="60%"></div><div class="wait" style:height="180px" style:margin-top="24px"></div></article>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 28px 86px; }
  .lead { margin: 0 0 8px; max-width: 62ch; }
  h2 { margin: 26px 0 8px; }
  .head { display: flex; align-items: baseline; gap: 14px; }
  ul { list-style: none; padding: 0; margin: 0 -14px; }
  li { display: grid; grid-template-columns: minmax(200px, 5fr) 7fr; gap: 12px; align-items: start; border-radius: 8px; }
  .results { margin: 20px 0 0; display: grid; gap: 4px; }
  .results li { grid-template-columns: minmax(180px, 5fr) 6fr auto; gap: 4px 16px; align-items: baseline; padding: 10px 16px; background: var(--raised); }
  .results span { min-width: 0; }
  .results .link { color: var(--accent-hover); }
  .results strong { display: block; font-weight: 600; }
  .to { padding: 11px 14px 11px 0; display: flex; flex-wrap: wrap; gap: 0 12px; }
  .to .small { flex-basis: 100%; }
  .personal { margin: 16px -14px 0; }
  .personal :global(.words) { max-width: 62ch; }
  .runs { margin: 0 14px 0 46px; display: grid; gap: 4px; }
  .runs li { grid-template-columns: minmax(170px, 4fr) 8fr; align-items: baseline; gap: 4px 16px; padding: 8px 14px; background: var(--raised); }
  .runs .small, .more { display: block; }
  .runs code { font: 14px/1.5 var(--mono); color: var(--soft); overflow-wrap: anywhere; }
  footer { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 70px; padding: 14px 40px 20px 86px; background: var(--surface); }
  footer .quiet { margin-right: 6px; }
  footer .primary { white-space: normal; overflow-wrap: anywhere; padding-block: 6px; }
  @container (max-width: 640px) { article, footer { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { .runs { margin-left: 14px; } .runs li { grid-template-columns: 1fr; } .results li { grid-template-columns: 1fr auto; } .results .path { grid-row: 2; grid-column: 1 / -1; } li { grid-template-columns: 1fr; gap: 0; } .to { padding: 0 14px 12px 46px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } footer { padding-left: 20px; padding-right: 20px; } footer .quiet { margin-right: 0; } }
</style>
