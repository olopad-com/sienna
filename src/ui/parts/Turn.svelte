<script lang="ts">
  import type { Block } from '../../core/types.ts';
  import Markdown from './Markdown.svelte';
  import Step from './Step.svelte';

  type Tool = Extract<Block, { type: 'tool' }>;
  let { blocks, projectId }: { blocks: Block[]; projectId: string } = $props();

  /** Claude often takes thirty steps in a row. They fold into one line until someone wants them. */
  const parts = $derived.by(() => {
    const list: (Exclude<Block, Tool> | { type: 'tools'; tools: Tool[] })[] = [];
    for (const block of blocks) {
      const last = list.at(-1);
      if (block.type !== 'tool') list.push(block);
      else if (last?.type === 'tools') last.tools.push(block);
      else list.push({ type: 'tools', tools: [block] });
    }
    return list;
  });
</script>

<div class="turn">
  {#each parts as part, i (i)}
    {#if part.type === 'text'}<Markdown text={part.text} />
    {:else if part.type === 'image'}<img src="data:{part.media};base64,{part.data}" alt="Attached to this message" />
    {:else if part.tools.length === 1 && part.tools[0]}<Step tool={part.tools[0]} {projectId} />
    {:else}<Step tools={part.tools} {projectId} />{/if}
  {/each}
</div>

<style>
  .turn { display: grid; gap: 12px; min-width: 0; }
  .turn > :global(*) { min-width: 0; }
  img { max-width: min(100%, 520px); max-height: 420px; border-radius: 8px; justify-self: start; }
</style>
