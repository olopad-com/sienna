<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right';
  import Failure from '@lucide/svelte/icons/circle-x';
  import { tick } from 'svelte';
  import type { ScratchFile } from '../../core/types.ts';
  import { stepKind } from '../kinds.ts';
  import { errorOf, inWords, type Step as OneStep } from '../talk.ts';
  import Step from './Step.svelte';

  /** Claude often takes thirty steps in a row. They fold into one line until someone wants them. */
  let { steps, projectId, file, working = false }: { steps: OneStep[]; projectId: string; file: (path: string) => ScratchFile | null; /** What has no answer yet is still being worked on. */ working?: boolean } = $props();
  let open = $state(false);
  const failed = $derived(steps.filter((one) => one.failed));
  let list: HTMLElement | undefined = $state();
  let shown = -1;
  /** Leads to what failed, one after the other: among a hundred steps it is hard to find. */
  async function show(event: MouseEvent): Promise<void> {
    event.preventDefault(); // Or the group would close again.
    open = true;
    await tick();
    shown = (shown + 1) % failed.length;
    const row = list?.children[steps.indexOf(failed[shown]!)];
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('summary')?.focus({ preventScroll: true });
  }
  const kinds = $derived([...new Map(steps.map((one) => [stepKind(one.name).icon, stepKind(one.name)])).values()].slice(0, 5));
</script>

<div class="steps">
  {#if steps.length === 1 && steps[0]}
    <Step step={steps[0]} {projectId} {file} working={working && !steps[0].answered} />
  {:else}
    <details bind:open>
      <summary>
        <span class="turned"><Chevron size={16} /></span>
        <strong>{steps.length} steps</strong>
        <span class="kinds" aria-hidden="true">{#each kinds as kind, i (i)}<span class="tone k-{kind.tone}"><kind.icon size={16} /></span>{/each}</span>
        <span class="one-line">{inWords(steps)}</span>
        {#if working && steps.some((one) => !one.answered)}<span class="end"><span class="dot beats"></span><span class="live">Working</span></span>{/if}
        {#if failed.length}<button class="end bad" title="Show what failed" onclick={(event) => void show(event)}><Failure size={16} />{failed.length} failed</button>{/if}
        {#if failed[0] && !open}<span class="error one-line">{errorOf(failed[0])}</span>{/if}
      </summary>
      {#if open}<div class="list" bind:this={list}>{#each steps as step, i (i)}<Step {step} {projectId} {file} working={working && !step.answered} />{/each}</div>{/if}
    </details>
  {/if}
</div>

<style>
  .steps { background: var(--well); border-radius: 8px; }
  summary { display: flex; flex-wrap: wrap; align-items: center; gap: 0 9px; min-height: 38px; padding: 7px 10px; border-radius: 8px; color: var(--soft); font-size: 14px; cursor: pointer; list-style: none; }
  summary:hover { background: var(--raised); }
  summary:focus-visible { outline-offset: -2px; }
  strong { font-weight: 600; color: var(--ink); white-space: nowrap; }
  .turned { display: grid; color: var(--muted); transition: transform 0.2s var(--ease); }
  [open] > summary .turned { transform: rotate(90deg); }
  .kinds { display: flex; gap: 5px; }
  .kinds span { display: grid; }
  summary > .one-line { flex: 1; }
  .end { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
  .bad { color: var(--danger-hover); font-weight: 600; border-radius: 4px; }
  .bad:hover { color: var(--danger-soft); text-decoration: underline; text-underline-offset: 3px; }
  summary > .error { flex: 1 0 100%; padding-left: 25px; font-family: var(--mono); font-size: 14px; line-height: 20px; color: var(--danger-soft); }
  .list { display: grid; gap: 2px; padding: 0 4px 4px; }
  .list > :global(*) { min-width: 0; }
</style>
