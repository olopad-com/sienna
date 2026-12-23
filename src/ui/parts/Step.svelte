<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right';
  import type { Block } from '../../core/types.ts';
  import { store } from '../store.svelte.ts';
  import Self from './Step.svelte';

  type Tool = Extract<Block, { type: 'tool' }>;
  let { tool, tools, projectId }: { tool?: Tool; tools?: Tool[]; projectId: string } = $props();
  let open = $state(false);
  const failed = $derived(tool ? tool.failed : (tools?.filter((one) => one.failed).length ?? 0) > 0);
</script>

<details bind:open>
  <summary>
    <span class="turned"><Chevron size={16} /></span>
    {#if tool}<strong>{tool.name}</strong><span class="one-line">{store.short(tool.summary, projectId)}</span>{#if failed}<span class="failed">failed</span>{/if}
    {:else}<strong>{tools?.length} steps</strong><span class="one-line">{tools?.slice(0, 4).map((one) => store.short(one.summary, projectId) || one.name).join(', ')}</span>{/if}
  </summary>
  {#if open}
    {#if tool}
      <div class="inside">
        {#if tool.input}<pre>{tool.input}</pre>{/if}
        {#if tool.result}<pre class={['result', { bad: failed }]}>{tool.result}</pre>{/if}
      </div>
    {:else}
      <div class="list">{#each tools ?? [] as one, i (i)}<Self tool={one} {projectId} />{/each}</div>
    {/if}
  {/if}
</details>

<style>
  details { max-width: calc(70ch + 40px); }
  summary { display: flex; align-items: center; gap: 8px; width: fit-content; max-width: 100%; margin-left: -8px; padding: 4px 10px 4px 8px; border-radius: 8px; color: var(--muted); font-size: 14px; cursor: pointer; list-style: none; }
  summary:hover { background: var(--hover); color: var(--soft); }
  strong { font-weight: 600; color: var(--soft); white-space: nowrap; }
  .turned { display: grid; transition: transform 0.2s var(--ease); }
  details[open] > summary .turned { transform: rotate(90deg); }
  .failed { color: var(--danger); }
  .inside { display: grid; gap: 6px; padding: 6px 0 8px 18px; }
  .list { display: grid; padding: 2px 0 6px 18px; }
  pre { font: 14px/1.5 var(--mono); background: var(--ground); border-radius: 8px; padding: 12px 14px; max-height: 380px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--soft); }
  .result { color: var(--reading); }
  .bad { color: var(--danger-soft); }
</style>
