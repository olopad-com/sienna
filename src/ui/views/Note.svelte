<script lang="ts" module>
  import type { Note } from '../../core/types.ts';
  import { service } from '../api.svelte.ts';

  /** Reading every note of a very large project to find who links here would take too long. */
  const MOST_READ = 80;
  const texts = new Map<string, Promise<string>>();
  /** The text of a note, read once for as long as it stays the same. */
  const textOf = (note: Note): Promise<string> => {
    const key = `${note.modified} ${note.bytes} ${note.path}`;
    let text = texts.get(key);
    // What could not be read just now is asked for again.
    if (!text) texts.set(key, (text = service.note(note.projectId, note.file).then(({ body }) => body, () => (texts.delete(key), ''))));
    return text;
  };
</script>

<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import Source from '@lucide/svelte/icons/code-xml';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Formatted from '@lucide/svelte/icons/book-open-text';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { host } from '../api.svelte.ts';
  import { showFound } from '../found.ts';
  import { GONE, noteKind } from '../kinds.ts';
  import { colourCode } from '../languages.ts';
  import { linkedIn, noteNamed, readIndex, withoutTitle } from '../markdown.ts';
  import Failed from '../parts/Failed.svelte';
  import Head from '../parts/Head.svelte';
  import Markdown from '../parts/Markdown.svelte';
  import NoteRows from '../parts/NoteRows.svelte';
  import { readingKeys } from '../reading-keys.ts';
  import { store } from '../store.svelte.ts';
  import { fullDate } from '../words.ts';

  let { projectId, file }: { projectId: string; file: string } = $props();
  let shown = $state.raw<{ note: Note; body: string; source: string; notes: Note[] } | null>(null);
  let pointing = $state.raw<Note[]>([]);
  let error = $state.raw<Error | null>(null);
  let raw = $state(false);
  let asked = 0;

  // Read again with every look at the disk; what is on screen stays until there is a new text.
  $effect(() => {
    void store.looks;
    const mine = ++asked;
    void Promise.all([service.note(projectId, file), service.browse(projectId)]).then(([{ note, body, source }, { notes }]) => {
      if (mine !== asked) return;
      const next = { note, body, source, notes };
      if (JSON.stringify(next) !== JSON.stringify(shown)) shown = next;
      error = null;
      void pointsHere(note, notes).then((found) => mine === asked && (pointing = found));
    }, (caught: Error) => mine === asked && (error = caught));
    return () => void asked++;
  });
  async function pointsHere(note: Note, notes: Note[]): Promise<Note[]> {
    if (note.type === 'index' || notes.length >= MOST_READ) return [];
    const others = notes.filter((one) => one.file !== note.file && one.type !== 'index');
    const bodies = await Promise.all(others.map(textOf));
    return others.filter((_, i) => linkedIn(bodies[i] ?? '', notes).some((one) => one.file === note.file));
  }

  /** The words alone, to see whether two texts say the same. */
  const flat = (text: string): string => text.replace(/[\s*_`]+/g, ' ').trim().toLowerCase();
  const kind = $derived(noteKind(shown?.note.type ?? ''));
  const isIndex = $derived(shown?.note.type === 'index');
  const others = $derived(shown?.notes.filter((one) => one.file !== shown?.note.file) ?? []);
  const linked = $derived(shown && !isIndex ? linkedIn(shown.body, others) : []);
  const from = $derived(pointing.filter((one) => !linked.some((other) => other.file === one.file)));
  const lead = $derived(shown && !isIndex && shown.note.summary && !flat(shown.body).includes(flat(shown.note.summary)) ? shown.note.summary : '');
  const index = $derived(shown && isIndex ? readIndex(shown.body) : []);
  /** Notes nobody put on the list. */
  const unlisted = $derived.by(() => {
    const listed = index.flatMap((part) => (part.type === 'notes' ? part.notes : [])).map((one) => noteNamed(others, one.file));
    return isIndex ? others.filter((one) => !listed.includes(one)) : [];
  });
  const rowsOf = (notes: Note[]): { note: Note; title: string; says: string }[] => notes.map((note) => ({ note, title: note.title, says: note.summary }));
</script>

{#if error}
  <Head kind={GONE} title={shown?.note.title ?? file} {projectId} /><Failed {error} />
{:else if shown}
  {const { note, body, source } = $derived(shown)}
  <Head {kind} title={note.title} {projectId} large>
    {#snippet meta()}<span>Written {fullDate(note.modified)}</span>{/snippet}
    <div class="switch" role="group" aria-label="How to show it">
      <button aria-pressed={!raw} title="Formatted" onclick={() => (raw = false)}><Formatted size={16} /><span class="label">Formatted</span></button>
      <button aria-pressed={raw} title="Source" onclick={() => (raw = true)}><Source size={16} /><span class="label">Source</span></button>
    </div>
    <button class="button quiet icon" title="Copy the text" aria-label="Copy the text" onclick={() => void host.copy(raw ? source : body.trim()).then(() => store.say({ text: 'Copied' }))}><Copy size={18} /></button>
    <button class="button quiet icon" title="Show in folder" aria-label="Show in folder" onclick={() => void store.attempt(() => host.show(note.path))}><FolderOpen size={18} /></button>
    <button class="button quiet icon" title="Remove" aria-label="Remove" onclick={() => (store.question = {
      title: 'Remove this note?', text: `Claude will no longer know “${note.title}”. You can bring it back under Changes.`, yes: 'Remove note', doing: 'Removing', run: () => store.remove(projectId, { note: note.file }) })}><Trash size={18} /></button>
  </Head>
  {#key raw}
    <article class="k-{kind.tone}" {@attach showFound(store.query)} {@attach readingKeys()}>
      {#if raw}
        <pre class="source" {@attach colourCode}><code class="language-markdown">{source}</code></pre>
      {:else}
        {#if lead}<p class="lead">{lead}</p>{/if}
        {#if isIndex}
          {#each index as part, i (i)}
            {#if part.type === 'text'}<div class="between"><Markdown text={part.text} notes={others} memory /></div>
            {:else}<NoteRows wide rows={part.notes.map((one) => ({ note: noteNamed(others, one.file), title: one.title, says: one.hook }))} />{/if}
          {/each}
          {#if !index.length}<p class="soft">The list is empty.</p>{/if}
          {#if unlisted.length}<section><h2>Not on this list</h2><NoteRows wide rows={rowsOf(unlisted)} /></section>{/if}
        {:else}
          <Markdown text={withoutTitle(body, note.title)} folder={note.path.replace(/[\\/][^\\/]*$/, '')} notes={others} memory />
          {#if linked.length}<section><h2>Linked notes</h2><NoteRows rows={rowsOf(linked)} /></section>{/if}
          {#if from.length}<section><h2>Notes that link here</h2><NoteRows rows={rowsOf(from)} /></section>{/if}
        {/if}
      {/if}
    </article>
  {/key}
{:else}
  <div class="loading" aria-busy="true"><div class="wait" style:height="96px"></div><div class="wait" style:height="180px"></div></div>
{/if}

<style>
  article { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 26px 40px 48px 86px; }
  .lead { max-width: 56ch; margin-bottom: 18px; color: var(--ink); font-size: 19px; line-height: 1.4; letter-spacing: -0.01em; text-wrap: pretty; }
  article > :global(ul) { max-width: calc(70ch + 20px); }
  /* Its rows reach a little further out than their words. */
  section { max-width: calc(70ch + 20px); margin: 36px -10px 0; padding: 0 10px; }
  h2 { font-size: 17px; margin-bottom: 6px; }
  .between { padding: 10px 0 6px; }
  .between:first-child { padding-top: 0; }
  .source { max-width: 86ch; padding: 16px 18px; border-radius: 8px; background: var(--well); color: var(--reading); font: 14px/1.6 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  code { font: inherit; }
  .loading { padding: 20px; display: grid; gap: 18px; }
  @container (max-width: 700px) { article { padding-left: 34px; padding-right: 28px; } }
  @container (max-width: 520px) { article { padding: 20px 20px 36px; } }
</style>
