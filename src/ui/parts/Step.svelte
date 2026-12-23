<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right';
  import Failure from '@lucide/svelte/icons/circle-x';
  import type { ScratchFile } from '../../core/types.ts';
  import { stepKind } from '../kinds.ts';
  import { languageOf } from '../languages.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import { changeOf, errorOf, isCommand, nameOf, numbered, optionsOf, outcomeOf, pathOf, printed, type Step } from '../talk.ts';
  import Code from './Code.svelte';

  /** One thing Claude did: what, on what, and what came of it. Open, it shows exactly what went in and out. */
  let { step, projectId, file, working = false }: { step: Step; projectId: string; file: (path: string) => ScratchFile | null; /** It has not answered yet. */ working?: boolean } = $props();
  let open = $state(false);
  const kind = $derived(stepKind(step.name));
  const name = $derived(nameOf(step));
  const path = $derived(pathOf(step));
  const own = $derived(path ? file(path) : null);
  /** The name of a file stays whole; its folder gives way. */
  const target = $derived.by(() => {
    if (!path) return { folder: '', name: step.fields.pattern || store.short(step.summary, projectId) || name.of };
    const short = own ? own.file : store.short(path, projectId);
    const at = Math.max(short.lastIndexOf('/'), short.lastIndexOf('\\')) + 1;
    return { folder: short.slice(0, at), name: short.slice(at) };
  });
  const got = $derived(outcomeOf(step));
  const error = $derived(step.failed ? errorOf(step) : '');

  const inside = $derived.by(() => {
    if (!open) return null;
    const { fields } = step;
    const all = Object.entries(fields);
    const language = path ? languageOf(path) : null;
    const change = changeOf(step);
    const asked = change
      ? { label: 'Change', text: fields.new_string ?? '', lines: change }
      : isCommand(step)
        ? { label: 'Command', text: fields.command ?? '', language: step.name === 'PowerShell' ? 'powershell' : 'shell' }
        : step.name === 'Write' && fields.content !== undefined
          ? { label: 'What it wrote', text: fields.content, language }
          : step.name === 'Read' && all.length === 1 ? null : all.length ? { label: 'What it asked for', text: all.map(([field, value]) => `${field}: ${value}`).join('\n') } : null;
    const text = printed(step.result);
    const lines = step.name === 'Read' && !step.failed ? numbered(text) : null;
    const json = /^\s*[[{]/.test(text) && /[\]}]\s*$/.test(text);
    const answer = !text.trim() ? null : { label: step.failed ? 'What went wrong' : step.name === 'Read' ? 'What it read' : 'What came back', text: lines?.code ?? text, numbers: lines?.numbers, language: step.failed ? null : step.name === 'Read' ? language : json ? 'json' : null };
    return { asked, options: optionsOf(step), answer };
  });
</script>

<details bind:open class={['k-' + kind.tone, { failed: step.failed }]}>
  <summary>
    <span class="tone sign"><kind.icon size={16} /></span>
    <strong title={step.name}>{name.name}</strong>
    <span class="target" title={path ?? step.summary}>
      {#if own}<button class="link" title="Open {own.file} in Sienna" onclick={() => store.open(viewOf(own))}><span class="folder">{target.folder}</span><span class="last">{target.name}</span></button>
      {:else}{#if target.folder}<span class="folder">{target.folder}</span>{/if}<span class="last">{target.name}</span>{/if}
    </span>
    <span class="got" title={got.says}>
      {#if working}<span class="dot beats"></span><span class="live">Working</span>{:else}{#if step.failed}<Failure size={16} />{/if}{got.text}{/if}
    </span>
    <span class="turned"><Chevron size={16} /></span>
    {#if error}<span class="error one-line" title={error}>{error}</span>{/if}
  </summary>
  {#if inside}
    <div class="inside">
      {#if inside.asked}<Code {...inside.asked} />{/if}
      {#if inside.options}<p class="soft small">{inside.options}</p>{/if}
      {#if inside.answer}<Code {...inside.answer} bad={step.failed} />{:else if !working}<p class="muted small">{step.answered ? 'Nothing came back.' : 'No answer was recorded.'}</p>{/if}
    </div>
  {/if}
</details>

<style>
  details { border-radius: 8px; }
  summary { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto auto; align-items: center; gap: 0 9px; min-height: 34px; padding: 5px 8px 5px 10px; border-radius: 8px; color: var(--soft); font-size: 14px; cursor: pointer; list-style: none; }
  summary:hover { background: var(--raised); }
  summary:focus-visible { outline-offset: -2px; }
  strong { font-weight: 600; color: var(--ink); white-space: nowrap; max-width: 22ch; overflow: hidden; text-overflow: ellipsis; }
  .sign { display: grid; }
  .target, .link { display: flex; min-width: 0; }
  .folder { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .last { flex: 0 1 auto; min-width: min(100%, 12ch); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .folder + .last { flex-shrink: 0.001; }
  .link { font-weight: 500; }
  .got { display: flex; align-items: center; gap: 6px; color: var(--muted); white-space: nowrap; }
  .turned { display: grid; color: var(--muted); transition: transform 0.2s var(--ease); }
  [open] > summary .turned { transform: rotate(90deg); }
  .failed > summary { background: var(--danger-deep); color: var(--danger-soft); }
  .failed > summary:hover { background: color-mix(in srgb, var(--danger-deep), var(--danger) 10%); }
  .failed .got { color: var(--danger-hover); font-weight: 600; }
  .error { grid-column: 3 / -1; font-family: var(--mono); font-size: 14px; line-height: 20px; color: var(--danger-soft); padding-bottom: 2px; }
  .inside { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 2px 10px 12px; }
</style>
