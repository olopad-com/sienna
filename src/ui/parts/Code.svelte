<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import { host } from '../api.svelte.ts';
  import { colourCode } from '../languages.ts';
  import { store } from '../store.svelte.ts';
  import type { Line } from '../talk.ts';

  /** What went into a step or came out of it. Long ones scroll in place. */
  let { label, text, language = null, numbers, lines, bad = false }: {
    label: string;
    /** Also what is copied. */
    text: string;
    language?: string | null;
    /** The numbers of its lines, when it is part of a file. */
    numbers?: string[];
    /** What was taken away and put in, instead of the text. */
    lines?: Line[];
    bad?: boolean;
  } = $props();
  const SAYS = { '+': 'Added: ', '-': 'Removed: ', ' ': '' } as const;
</script>

<figure class={{ bad }} {@attach colourCode}>
  <figcaption>{label}<button class="button quiet icon" aria-label="Copy: {label}" title="Copy" onclick={() => void host.copy(text).then(() => store.say({ text: 'Copied' }))}><Copy size={16} /></button></figcaption>
  <div class="scroll">
    {#if lines}
      <pre class="lines">{#each lines as line, i (i)}<span class={{ added: line.sign === '+', gone: line.sign === '-' }}><span class="hidden">{SAYS[line.sign]}</span><i aria-hidden="true">{line.sign === '-' ? '−' : line.sign}</i>{line.text}{'\n'}</span>{/each}</pre>
    {:else}
      {#if numbers}<pre class="numbers" aria-hidden="true">{numbers.join('\n')}</pre>{/if}
      {#key text}<pre class={{ wrap: !numbers }}><code class={language && `language-${language}`}>{text}</code></pre>{/key}
    {/if}
  </div>
</figure>

<style>
  figure { min-width: 0; }
  figcaption { display: flex; align-items: center; justify-content: space-between; min-height: 30px; color: var(--muted); font-size: 14px; font-weight: 500; }
  figcaption .button { width: 28px; min-height: 28px; border-radius: 4px; }
  .scroll { display: flex; max-height: 360px; overflow: auto; border-radius: 4px; background: var(--ground); color: var(--reading); }
  pre { flex: 1; min-width: 0; padding: 10px 12px; font: 14px/1.5 var(--mono); tab-size: 4; }
  code { font: inherit; }
  .wrap { white-space: pre-wrap; overflow-wrap: anywhere; }
  .numbers { flex: none; position: sticky; left: 0; padding-right: 4px; text-align: right; color: var(--muted); background: var(--ground); user-select: none; }
  .numbers + pre { overflow: visible; }
  .lines { padding-inline: 0; min-width: max-content; }
  .lines > span { display: block; padding: 0 12px 0 0; }
  i { display: inline-block; width: 26px; text-align: center; font-style: normal; color: var(--muted); user-select: none; }
  .added { background: var(--code-wash); }
  .added i { color: var(--code); }
  .gone { background: var(--danger-deep); }
  .gone i { color: var(--danger-soft); }
  .bad .scroll { color: var(--danger-soft); }
</style>
