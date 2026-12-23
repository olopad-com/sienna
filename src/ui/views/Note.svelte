<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { host, service } from '../api.svelte.ts';
  import Bar from '../parts/Bar.svelte';
  import Failed from '../parts/Failed.svelte';
  import Markdown from '../parts/Markdown.svelte';
  import { showFound } from '../found.ts';
  import { store } from '../store.svelte.ts';
  import { fullDate, TYPE_NAMES } from '../words.ts';

  let { projectId, file }: { projectId: string; file: string } = $props();
  const loaded = $derived((void store.round, service.note(projectId, file)));

  /** `[[name]]` or `name.md`, as notes refer to each other. */
  function follow(name: string): void {
    const wanted = name.replace(/\.md$/, '').replace(/^\.\//, '').toLowerCase();
    void store.attempt(async () => {
      const { notes } = await service.browse(projectId);
      const note = notes.find((one) => one.file.replace(/\.md$/, '').toLowerCase() === wanted);
      if (note) store.open({ at: 'note', projectId, file: note.file });
      else store.say({ text: 'That note does not exist', detail: `Claude refers to “${name}”, but has not written it.` });
    });
  }
  const copied = (text: string): Promise<void> => host.copy(text).then(() => store.say({ text: 'Copied' }));
</script>

{#await loaded}
  <Bar {projectId} />
{:then { note, body }}
  <Bar {projectId}>
    <button class="button quiet icon" title="Copy the text" aria-label="Copy the text" onclick={() => void copied(body)}><Copy size={18} /></button>
    <button class="button quiet icon" title="Show in folder" aria-label="Show in folder" onclick={() => void store.attempt(() => host.show(note.path))}><FolderOpen size={18} /></button>
    <button class="button quiet icon" title="Remove" aria-label="Remove" onclick={() => (store.question = {
      title: 'Remove this note?', text: `Claude will no longer know “${note.title}”. You can bring it back under Changes.`, yes: 'Remove note', run: () => store.remove(projectId, { note: note.file }) })}><Trash size={18} /></button>
  </Bar>
  <article {@attach showFound(store.query)}>
    <h1>{note.title}</h1>
    <p class="muted small about">{TYPE_NAMES[note.type] ?? 'Memory note'}, written {fullDate(note.modified)}</p>
    {#if note.summary && !body.includes(note.summary)}<p class="summary">{note.summary}</p>{/if}
    <Markdown text={body} onnote={follow} />
  </article>
{:catch error}
  <Bar {projectId} /><Failed {error} />
{/await}

<style>
  article { flex: 1; overflow-y: auto; padding: 12px 40px 48px 34px; }
  .about { margin: 8px 0 20px; }
  .summary { color: var(--soft); font-size: 18px; line-height: 1.45; margin-bottom: 20px; max-width: 60ch; }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
