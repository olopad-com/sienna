<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import type { ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { fileUrl, host, service } from '../api.svelte.ts';
  import { showFound } from '../found.ts';
  import Bar from '../parts/Bar.svelte';
  import Failed from '../parts/Failed.svelte';
  import Markdown from '../parts/Markdown.svelte';
  import { store } from '../store.svelte.ts';
  import { baseName, fullDate } from '../words.ts';

  let { projectId, sessionId, file: name }: { projectId: string; sessionId: string; file: string } = $props();
  const loaded = $derived((void store.round, service.file(projectId, sessionId, name)));
  let raw = $state(false);
  let whole = $state(false);
  let size = $state('');
  let broken = $state(false);

  async function save(file: ScratchFile): Promise<void> {
    await store.attempt(async () => {
      const to = await host.saveCopy(file.path);
      if (to) store.say({ text: 'Copy saved', detail: to, action: { label: 'Show', run: () => void store.attempt(() => host.show(to)) } });
    });
  }
  const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
  const openSession = (): void => store.open({ at: 'conversation', projectId, sessionId, message: null });
  const hasSession = $derived(store.lists?.conversations.some((one) => one.sessionId === sessionId) ?? false);
</script>

{#await loaded}
  <Bar {projectId} />
{:then { file, text, cut }}
  <Bar {projectId}>
    {#if file.look === 'markdown' && text !== null}<button class="button quiet" aria-pressed={raw} onclick={() => (raw = !raw)}>{raw ? 'Show formatted' : 'Show source'}</button>{/if}
    {#if file.look === 'image'}<button class="button quiet" aria-pressed={whole} onclick={() => (whole = !whole)}>{whole ? 'Fit to window' : 'Actual size'}</button>{/if}
    {#if text !== null}<button class="button quiet icon" title="Copy the text" aria-label="Copy the text" onclick={() => void host.copy(text).then(() => store.say({ text: 'Copied' }))}><Copy size={18} /></button>{/if}
    <button class="button quiet" title="Save a copy" aria-label="Save a copy" onclick={() => void save(file)}><Download size={18} /><span class="label">Save a copy</span></button>
    <button class="button quiet icon" title="Show in folder" aria-label="Show in folder" onclick={() => void store.attempt(() => host.show(file.path))}><FolderOpen size={18} /></button>
  </Bar>
  <header>
    <h1>{baseName(file.file)}</h1>
    <p class="muted small">
      {[formatBytes(file.bytes), size, fullDate(file.modified)].filter(Boolean).join(', ')}{#if file.file.includes('/')}, in {folderOf(file.file)}{/if}
      {#if hasSession}<button class="link session" onclick={openSession}>Open its conversation</button>{/if}
    </p>
  </header>
  {#if file.look === 'image' && !broken}
    <div class={['picture', { whole }]}>
      <img src={fileUrl(file.path)} alt={baseName(file.file)} onerror={() => (broken = true)} onload={(event) => { const { naturalWidth: w, naturalHeight: h } = event.currentTarget as HTMLImageElement; size = w && !file.file.endsWith('.svg') ? `${w} × ${h}` : ''; }} />
    </div>
  {:else if file.look === 'pdf'}
    <iframe src={fileUrl(file.path)} title={baseName(file.file)}></iframe>
  {:else if text !== null && file.look === 'markdown' && !raw}
    <div class="text" {@attach showFound(store.query)}><Markdown {text} folder={folderOf(file.path)} /></div>
  {:else if text !== null}
    <div class="code" {@attach showFound(store.query)}>
      <pre class="lines" aria-hidden="true">{Array.from({ length: text.replace(/\n$/, '').split('\n').length }, (_, i) => i + 1).join('\n')}</pre>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre class="content" tabindex="0">{text}</pre>
    </div>
    {#if cut}<p class="cut soft small">Only the first part of this file is shown. Save a copy to see all of it.</p>{/if}
  {:else}
    <div class="text">
      <p class="soft">{file.bundle ? `A folder of downloaded packages, ${count(file.bundle.files, 'file')}. It can be downloaded again, so backups leave it out unless you say otherwise.` : 'Sienna can’t show this kind of file. Save a copy and open it with a program that can.'}</p>
    </div>
  {/if}
{:catch error}
  <Bar {projectId} /><Failed {error} />
{/await}

<style>
  header { flex: none; padding: 12px 40px 16px 34px; display: grid; gap: 6px; }
  .picture { flex: 1; min-height: 0; margin: 0 20px 20px; border-radius: 8px; background: var(--ground); display: grid; place-items: center; overflow: hidden; }
  .picture img { max-width: 100%; max-height: 100%; min-width: 0; min-height: 0; object-fit: contain; }
  .whole { overflow: auto; place-items: start; }
  .whole img { max-width: none; max-height: none; }
  iframe { flex: 1; min-height: 0; border: 0; margin: 0 20px 20px; border-radius: 8px; background: var(--ground); }
  .session { margin-left: 8px; }
  .text { flex: 1; overflow-y: auto; padding: 4px 40px 40px 34px; }
  .code { flex: 1; min-height: 0; margin: 0 20px 20px; border-radius: 8px; background: var(--ground); overflow: auto; display: flex; align-items: flex-start; }
  .code:has(.content:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
  pre { font: 14px/1.6 var(--mono); padding: 16px; tab-size: 4; }
  .lines { position: sticky; left: 0; flex: none; text-align: right; color: var(--muted); background: var(--ground); user-select: none; padding-right: 10px; }
  .content { flex: 1; padding-left: 8px; outline: 0; color: var(--reading); }
  .cut { padding: 0 40px 20px 34px; }
  @container (max-width: 520px) { header, .text { padding-left: 20px; padding-right: 20px; } .picture, iframe, .code { margin: 0 12px 12px; } }
</style>
