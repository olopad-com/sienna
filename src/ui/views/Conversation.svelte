<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import Save from '@lucide/svelte/icons/file-down';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Terminal from '@lucide/svelte/icons/terminal';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { tick, untrack } from 'svelte';
  import type { Message, ScratchFile, Transcript } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import { showFound } from '../found.ts';
  import Bar from '../parts/Bar.svelte';
  import Failed from '../parts/Failed.svelte';
  import Turn from '../parts/Turn.svelte';
  import { store, viewOf } from '../store.svelte.ts';
  import { baseName, fullDate } from '../words.ts';

  const PAGE = 80;
  let { projectId, sessionId, message }: { projectId: string; sessionId: string; message: number | null } = $props();
  let transcript = $state.raw<Transcript | null>(null);
  let messages = $state.raw<Message[]>([]);
  let range = $state.raw({ from: 0, to: 0 });
  let files = $state.raw<ScratchFile[]>([]);
  let error = $state.raw<Error | null>(null);
  let reading = $state(false);
  let page: HTMLElement | undefined = $state();

  async function read(from: number, to: number, where: 'replace' | 'before' | 'after'): Promise<void> {
    reading = true;
    try {
      const next = await service.transcript(projectId, sessionId, from, to);
      const height = page?.scrollHeight ?? 0;
      messages = where === 'replace' ? next.messages : where === 'before' ? [...next.messages, ...messages] : [...messages, ...next.messages];
      range = where === 'replace' ? { from: next.from, to: next.to } : where === 'before' ? { from: next.from, to: range.to } : { from: range.from, to: next.to };
      transcript = next;
      await tick();
      if (where === 'before' && page) page.scrollTop += page.scrollHeight - height;
    } catch (caught) {
      error = caught as Error;
    }
    reading = false;
  }

  $effect(() => {
    untrack(() => {
      const from = message === null ? 0 : Math.max(0, message - 6);
      void read(from, from + PAGE, 'replace').then(() => {
        const found = [...(CSS.highlights.get('found') ?? [])][0] as Range | undefined;
        if (message !== null && found) found.startContainer.parentElement?.scrollIntoView({ block: 'center' });
      });
      void service.sessionFiles(projectId, sessionId).then((list) => (files = list.toSorted((a, b) => Number(a.bundle !== null) - Number(b.bundle !== null))), () => undefined);
    });
  });

  async function toEnd(): Promise<void> {
    if (!transcript) return;
    if (range.to < transcript.total) await read(Math.max(0, transcript.total - PAGE), transcript.total, 'replace');
    page?.scrollTo(0, page.scrollHeight);
  }
  const resume = $derived(`claude --resume ${sessionId}`);
  async function save(): Promise<void> {
    await store.attempt(async () => {
      const to = await host.saveAs(`${transcript?.conversation.title ?? 'Conversation'}.md`, 'markdown');
      if (!to) return;
      await service.exportConversation(projectId, sessionId, to);
      store.say({ text: 'Conversation saved', detail: baseName(to), action: { label: 'Show', run: () => void store.attempt(() => host.show(to)) } });
    });
  }
  const copy = (): Promise<void> => host.copy(resume).then(() => store.say({ text: 'Command copied', detail: `Run it in ${store.tidy(store.project(projectId)?.folder ?? 'the project folder')} to go on with this conversation.` }));
  const speaker = (role: Message['role']): string => ({ user: 'You', assistant: 'Claude', summary: 'Summary of what came before' })[role];
</script>

<Bar {projectId}>
  {#if transcript}
    {const { conversation } = $derived(transcript)}
    <button class="button quiet" onclick={() => void copy()} title="Copy resume command" aria-label="Copy resume command"><Terminal size={18} /><span class="label">Copy resume command</span></button>
    <button class="button quiet icon" title="Save as Markdown" aria-label="Save as Markdown" onclick={() => void save()}><Save size={18} /></button>
    <button class="button quiet" title="Back up this conversation" onclick={() => store.open({ at: 'backup', scope: { kind: 'session', projectId, sessionId } })}><Archive size={18} />Back up</button>
    <button class="button quiet icon" title="Show in folder" aria-label="Show in folder" onclick={() => void store.attempt(() => host.show(conversation.path))}><FolderOpen size={18} /></button>
    <button class="button quiet icon" title="Remove" aria-label="Remove" onclick={() => (store.question = {
      title: 'Remove this conversation?', text: `“${conversation.title}” and its scratchpad files. You can bring them back under Changes.`, yes: 'Remove conversation', run: () => store.remove(projectId, { session: sessionId }) })}><Trash size={18} /></button>
  {/if}
</Bar>

{#if error}
  <Failed {error} />
{:else if transcript}
  {const { conversation } = $derived(transcript)}
  <article bind:this={page} {@attach showFound(store.query)}>
    <h1>{conversation.title}</h1>
    <p class="muted small about">{conversation.running ? 'Open in Claude Code now' : `Last used ${fullDate(conversation.modified)}`}, {formatBytes(conversation.bytes)}{#if transcript.total > 6}<button class="link end" onclick={() => void toEnd()}>Go to the end</button>{/if}</p>
    {#if files.length}
      <div class="files">
        {#each files.slice(0, 5) as file (file.path)}<button class="button" onclick={() => store.open(viewOf(file))}><span class="one-line">{baseName(file.file)}</span></button>{/each}
        {#if files.length > 5}<button class="button quiet" onclick={() => { store.kind = 'file'; store.query = ''; store.within(projectId); }}>All {count(files.length, 'scratchpad file')}</button>{/if}
      </div>
    {/if}
    {#if range.from > 0}<button class="button more" disabled={reading} onclick={() => void read(Math.max(0, range.from - PAGE), range.from, 'before')}>Show earlier messages</button>{/if}
    {#each messages as one, i (one.id + i)}
      <section class={{ you: one.role === 'user', summary: one.role === 'summary' }}>
        {#if messages[i - 1]?.role !== one.role}<h2>{speaker(one.role)}{#if one.time}<time>{fullDate(one.time)}</time>{/if}</h2>{/if}
        <Turn blocks={one.blocks} {projectId} />
      </section>
    {/each}
    {#if range.to < transcript.total}<button class="button more" disabled={reading} onclick={() => void read(range.to, range.to + PAGE, 'after')}>Show later messages</button>{/if}
    {#if !messages.length}<p class="soft">Nothing was said in this conversation.</p>{/if}
  </article>
{:else}
  <div class="loading" aria-busy="true"><div class="wait" style:width="62%" style:height="32px"></div>{#each [72, 150, 72, 220] as height (height + Math.random())}<div class="wait" style:height="{height}px"></div>{/each}</div>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 12px 40px 48px 34px; }
  .about { margin: 8px 0 18px; }
  .end { margin-left: 8px; }
  .files { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
  .files .button { max-width: 240px; font-weight: 500; }
  section { padding: 14px 0; }
  .you { background: var(--raised); border-radius: 16px; padding: 16px 20px; margin: 10px 0; max-width: calc(70ch + 40px); }
  .summary { color: var(--soft); }
  h2 { display: flex; align-items: baseline; gap: 10px; font-size: 15px; font-weight: 600; letter-spacing: 0; margin-bottom: 6px; }
  time { color: var(--muted); font-size: 14px; font-weight: 400; }
  .more { margin: 10px 0; }
  .loading { padding: 16px 40px 0 34px; display: grid; gap: 18px; }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
