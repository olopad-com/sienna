<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Info from '@lucide/svelte/icons/info';
  import Tick from '@lucide/svelte/icons/check';
  import Warn from '@lucide/svelte/icons/triangle-alert';
  import { tick, untrack } from 'svelte';
  import type { CarryMode, CarryPlan, Outcome } from '../../core/types.ts';
  import { count } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import FolderOutput from '@lucide/svelte/icons/folder-output';
  import FolderSync from '@lucide/svelte/icons/folder-sync';
  import Head from '../parts/Head.svelte';
  import Check from '../parts/Check.svelte';
  import Choice from '../parts/Choice.svelte';
  import PathChange from '../parts/PathChange.svelte';
  import Progress from '../parts/Progress.svelte';
  import { store } from '../store.svelte.ts';
  import { baseName, foundThere, openCommand } from '../words.ts';

  let { projectId }: { projectId: string } = $props();
  // The page is about the project as it was when it opened: after a move, the old one is gone.
  const project = untrack(() => store.project(projectId));
  const name = untrack(() => store.name(projectId));
  const lost = project?.folderState === 'missing';
  let to = $state<string | null>(null);
  let mode = $state<CarryMode>(lost ? 'move' : 'copy');
  /** Null until the person says: then it depends on the folder. */
  let notes = $state<boolean | null>(null);
  let conversations = $state(true);
  let scratchpads = $state(true);
  let settings = $state(true);
  let updatePaths = $state(true);
  let plan = $state.raw<CarryPlan | null>(null);
  let outcome = $state.raw<Outcome | null>(null);
  let working = $state(false);
  let asked = 0;
  let article: HTMLElement | undefined = $state();
  let title: HTMLElement | undefined = $state();

  /** Whole projects that come along are named, up to three. */
  const load = $derived.by(() => {
    if (!plan) return project ? [project.notes && count(project.notes, 'note'), project.conversations && count(project.conversations, 'conversation'), project.files && count(project.files, 'scratchpad file')].filter((one) => typeof one === 'string') : [];
    const all = plan.lines.flatMap((one) => one.short ?? []);
    const counts = all.filter((one) => /^[\d,.]+ /.test(one));
    const projects = all.filter((one) => !counts.includes(one));
    return [...counts, ...projects.slice(0, 3), ...(projects.length > 3 ? [`${projects.length - 3} more`] : [])];
  });

  const suggestions = service.suggest(untrack(() => projectId)).then((list) => {
    if (lost && !to && list[0]) to = list[0].folder;
    return list;
  });
  const request = $derived(to === null ? null : { projectId, to, mode, conversations, scratchpads, settings, updatePaths, ...(notes === null ? {} : { notes }) });
  const stop = $derived(plan?.problems.find((one) => one.level === 'stop'));
  const withNotes = $derived(notes ?? plan?.memory !== 'linked');
  const target = $derived(to === null ? '' : baseName(to));
  const MODES: { value: CarryMode; label: string; detail: string }[] = [
    { value: 'move', label: 'Move', detail: 'The folder was renamed or moved. Everything follows it.' },
    { value: 'copy', label: 'Copy', detail: 'What you tick goes to the new folder as well. From then on, each goes its own way.' },
    { value: 'share', label: 'Share', detail: 'Two folders, one memory. What Claude learns in one, it knows in the other.' },
  ];
  const VERBS = { move: 'Move to', copy: 'Copy to', share: 'Share with' } as const;
  const DOING = { move: 'Moving', copy: 'Copying', share: 'Sharing' } as const;

  $effect(() => {
    void store.round;
    const wanted = request;
    const mine = ++asked;
    // What is there half-way through a change says nothing about it.
    if (!wanted || working || untrack(() => outcome)) return;
    service.planCarry(wanted).then((next) => mine === asked && (plan = next), (error: unknown) => store.fail(error));
  });

  async function choose(): Promise<void> {
    const start = (project?.folder ?? '').replace(/[\\/][^\\/]*$/, '');
    to = (await store.attempt(() => host.chooseFolder('Choose the folder Claude should know this in', start))) ?? to;
  }
  async function go(): Promise<void> {
    if (!request) return;
    working = true;
    const result = await store.change(`${DOING[mode]} ${name} ${mode === 'share' ? 'with' : 'to'} ${target}`, () => service.carry(request));
    if (result) {
      outcome = result;
      await tick();
      article?.scrollTo({ top: 0 });
      title?.focus();
      await store.refresh();
      if (store.projectId && !store.project(store.projectId)) store.projectId = null;
      await store.look();
    }
    working = false;
  }
  const command = $derived(openCommand(to ?? '', store.info?.platform === 'win32'));
</script>

{#if project}
  <Head large bind:heading={title} kind={{ tone: outcome ? 'folder' : lost ? 'lost' : 'folder', icon: lost ? FolderSync : FolderOutput }} title={outcome ? outcome.title : lost ? `Reconnect ${name}` : `Copy or move ${name} to another folder`} {...outcome ? {} : { projectId }} />
  <article class={{ finished: outcome }} bind:this={article}>
    <p class="soft lead">{outcome ? ((mode === 'copy' && !withNotes) || project.memoryFrom ? 'Start Claude in the new folder, and type /resume to go on with a conversation.' : 'Start Claude in the new folder and it knows what it knew.') : 'Claude files what it learns under the folder’s path. This puts it under a new one, and leaves the project’s own files alone.'}</p>

    <PathChange from={project.folder ?? project.id} {to} {load} {lost} done={outcome !== null} stays={mode === 'share'}>
      {#snippet action()}
        {#if !outcome}
          <button class="button on-raised" onclick={() => void choose()}><FolderOpen size={18} />{to ? 'Choose another folder' : 'Choose a folder'}</button>
          {#await suggestions then list}
            {#each list.filter((one) => one.folder !== to).slice(0, 2) as one (one.folder)}
              <button class="button on-raised" title={one.folder} onclick={() => (to = one.folder)}>{baseName(one.folder)}</button>
            {/each}
            {const one = $derived(list.find((each) => each.folder === to))}
            {#if one}<span class="muted small why">Suggested: {foundThere(one.found, one.checked)}</span>{/if}
          {/await}
        {:else}
          <button class="button on-raised" onclick={() => void host.copy(command).then(() => store.say({ text: 'Command copied', detail: command }))}><Copy size={18} />Copy the command that opens Claude there</button>
        {/if}
      {/snippet}
    </PathChange>

    {#if !outcome}
      <h2>How</h2>
      <Choice bind:value={mode} options={MODES} label="How" />
      {#if mode !== 'share'}
        <div class="checks">
          {#if mode === 'copy'}
            {#if project.notes && plan?.memory !== 'one'}<Check bind:checked={() => withNotes, (value) => (notes = value)} label="Memory notes" detail={plan?.memory === 'linked' ? 'Both folders read the same ones now. Tick this to give each its own.' : 'What Claude has learned about the project'} />{/if}
            <Check bind:checked={conversations} label="Conversations" detail="So you can resume them from the new folder" />
            <Check bind:checked={scratchpads} disabled={!conversations} label="Scratchpad files" detail="They belong to the conversations" />
          {/if}
          <Check bind:checked={settings} label="Folder settings" detail={mode === 'move' ? 'MCP servers, allowed tools and trust' : 'MCP servers and allowed tools'} />
          {#if plan?.notesWithOldPath}<Check bind:checked={updatePaths} label="Update the folder inside notes" detail={`${count(plan.notesWithOldPath, 'note mentions', 'notes mention')} the old path`} />{/if}
        </div>
      {/if}
    {/if}

    {#if plan && to}
      <h2>{outcome ? 'What happened' : 'What will happen'}</h2>
      <ul class="lines">
        {#each outcome?.lines ?? plan.lines as line, i (line.what)}
          <li style:--i={i}>{#if outcome}<span class="tick"><Tick size={16} strokeWidth={3} /></span>{/if}<strong>{line.what}</strong><span class="soft path">{store.short(line.detail, undefined)}</span></li>
        {/each}
      </ul>
      {#if outcome?.left}<p class="problem stop"><Warn size={18} /><span class="path">{store.short(outcome.left, undefined)}</span></p>{/if}
      {#if !outcome}
        {#each plan.problems as problem (problem.text)}
          <p class={['problem', { stop: problem.level === 'stop' }]}>{#if problem.level === 'stop'}<Warn size={18} />{:else}<Info size={18} />{/if}<span class="path">{store.short(problem.text, undefined)}</span></p>
        {/each}
      {/if}
    {/if}
  </article>
  <footer>
    {#if outcome}
      {const { activityId, projectId: next, title: what } = $derived(outcome)}
      {#if next}<button class="button primary" onclick={() => { store.trail = []; store.open({ at: 'project', projectId: next }); }}>Open {store.name(next)}</button>{/if}
      {#if activityId}<button class="button on-raised" onclick={async () => (await store.undo(activityId, what)) && store.back()}>Undo</button>{/if}
    {:else if working}
      <Progress />
    {:else}
      <button class="button primary" disabled={!to || !plan || stop !== undefined} onclick={() => void go()}>{to ? `${VERBS[mode]} ${target}` : 'Choose a folder first'}</button>
      <button class="button quiet" onclick={() => store.back()}>Cancel</button>
      {#if stop}<p class="problem stop"><Warn size={18} /><span class="path">{store.short(stop.text, undefined)}</span></p>
      {:else}<span class="muted small">You can undo this later under Changes.</span>{/if}
    {/if}
  </footer>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 28px 86px; }
  .lead { margin: 0 0 20px; max-width: 62ch; }
  .why { align-self: center; }
  h2 { margin: 22px 0 8px; }
  .checks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(270px, 100%), 1fr)); gap: 2px; margin: 8px -14px 0; }
  .lines { list-style: none; padding: 0; display: grid; gap: 4px; }
  .lines li { display: grid; grid-template-columns: minmax(170px, 34%) 1fr; gap: 2px 20px; padding: 10px 16px; background: var(--raised); border-radius: 8px; }
  .finished .lines li { grid-template-columns: 24px minmax(170px, 34%) 1fr; }
  .tick { display: grid; height: 1.5em; place-items: center start; color: var(--accent); animation: land 0.45s var(--ease) calc(var(--i) * 70ms) backwards; }
  @keyframes land { from { transform: scale(0.3); opacity: 0; } }
  strong { font-weight: 600; }
  @container (max-width: 520px) { .lines li { grid-template-columns: 1fr; } .finished .lines li { grid-template-columns: 24px 1fr; } .finished .lines li .soft { grid-column: 2; } }
  .problem { display: flex; gap: 10px; max-width: 72ch; padding: 6px 0; color: var(--soft); }
  .problem :global(svg) { margin-top: 2px; }
  .stop { color: var(--warn); }
  footer { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 70px; padding: 14px 40px 20px 86px; background: var(--surface); }
  footer .quiet { margin-right: 6px; }
  footer .primary { white-space: normal; overflow-wrap: anywhere; padding-block: 6px; }
  /* Why the button is off, beside it. */
  footer .problem { flex: 1 1 400px; min-width: 0; }
  @container (max-width: 640px) { article, footer { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } footer { padding-left: 20px; padding-right: 20px; } footer .quiet { margin-right: 0; } }
</style>
