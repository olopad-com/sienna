<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import External from '@lucide/svelte/icons/external-link';
  import Gone from '@lucide/svelte/icons/file-x';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Expand from '@lucide/svelte/icons/maximize';
  import Talk from '@lucide/svelte/icons/message-square-text';
  import type { FileRef, ScratchFile } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { isSecret } from '../../shared/secrets.ts';
  import { extensionOf, sortOf } from '../../shared/sorts.ts';
  import { fileUrl, host, service } from '../api.svelte.ts';
  import { showFound } from '../found.ts';
  import { fileKind, GONE } from '../kinds.ts';
  import { spotOf } from '../files/long.svelte.ts';
  import { keyOf, NO_PICTURE, playsElsewhere, SOUND_ONLY, UNPLAYED, UNSHOWN } from '../files/names.ts';
  import Wave from '../files/Wave.svelte';
  import Failed from '../parts/Failed.svelte';
  import Glyph from '../parts/Glyph.svelte';
  import Head from '../parts/Head.svelte';
  import Markdown from '../parts/Markdown.svelte';
  import { readingKeys } from '../reading-keys.ts';
  import Reader, { type Facts } from '../reader/Reader.svelte';
  import { placeOf, store } from '../store.svelte.ts';
  import { neighbourFinder } from '../talk.ts';
  import { groundOf, look as learn } from '../thumbs.ts';
  import { baseName, expires, fullDate, isSoon, rulesOf, savedRule, tempOf } from '../words.ts';

  let { projectId, sessionId, area, file: name, path }: FileRef = $props();

  const EVERY = 2000;
  const LIVE = 90_000;
  /** The date of a file that was written so lately may be that of its next change too, where a disk keeps coarse ones. */
  const COARSE = 4000;
  /** Longer notes are read as they are: formatting them would hold up the window. */
  const LONGEST_NOTE = 1_000_000;
  const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
  const ref = $derived({ projectId, sessionId, area, file: name, path });
  let file = $state.raw<ScratchFile | null>(null);
  let failed = $state.raw<Error | null>(null);
  let lost = $state(false);
  let now = $state(Date.now());
  let facts = $state.raw<Facts | null>(null);
  let note = $state.raw<string | null>(null);
  let source = $state(false);
  let actual = $state(false);
  let broken = $state(false);
  /** A video of which only the sound can be played, or that never had more. */
  let blind = $state(false);
  let size = $state.raw<{ width: number; height: number } | null>(null);
  let length = $state(0);
  let talk = $state.raw<string | null>(null);
  let sought = false;
  let looking = false;
  let over = false;

  /** Looks at the file again. What was read stays when it is gone. One look at a time: where they take longer than the pause between them, each would be dropped for the next, and nothing ever shown. */
  async function look(): Promise<void> {
    if (looking) return;
    looking = true;
    now = Date.now();
    try {
      const next = await service.file(ref);
      if (over) return;
      const changed = next.modified !== file?.modified || next.bytes !== file.bytes;
      if (next.look === 'markdown' && (changed || now - next.modified < COARSE)) {
        const text = next.bytes > LONGEST_NOTE ? null : ((await service.text(ref, 'start'))?.text ?? null);
        if (over) return;
        note = text;
      }
      if (changed) [broken, blind] = [false, false];
      if (JSON.stringify(next) !== JSON.stringify(file)) file = next;
      [failed, lost] = [null, false];
    } catch (error) {
      if (over) return;
      if (file) lost = true;
      else failed = error as Error;
    } finally {
      looking = false;
    }
  }
  $effect(() => {
    void store.looks;
    void look();
  });
  $effect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && void look(), EVERY);
    return () => {
      clearInterval(timer);
      over = true;
    };
  });
  $effect(() => {
    const here = store.lists?.conversations.find((one) => one.sessionId === sessionId && one.projectId === projectId);
    if (here) talk = here.title;
    if (here || sought) return;
    // While something is searched for, the list says nothing about conversations.
    sought = true;
    void service.browse(projectId).then(({ conversations }) => {
      const found = conversations.find((one) => one.sessionId === sessionId);
      if (found) store.met = found;
      talk ??= found?.title ?? null;
    }, () => undefined);
  });

  const kind = $derived(file && fileKind(file));
  const folder = $derived(name.includes('/') ? baseName(name.slice(0, name.lastIndexOf('/'))) : { scratchpad: 'the scratchpad', output: 'Command output', results: 'Saved results' }[area]);
  const shape = $derived(!file ? null : file.bundle ? 'packages' : file.link !== null ? 'link' : isSecret(name) ? 'secret' : facts?.other ? 'binary' : file.look === 'markdown' && note === null ? 'text' : file.look);
  const formatted = $derived(shape === 'markdown' && !source);
  /** Files of the same conversation, which a text can lead to. */
  let beside = $state.raw<ScratchFile[]>([]);
  let besideMark = '';
  $effect(() => {
    void store.looks;
    if (formatted) void service.sessionFiles(projectId, sessionId, besideMark).then((found) => found && ({ files: beside, mark: besideMark } = found), () => undefined);
  });
  const neighbour = $derived(neighbourFinder(beside, sessionId, folderOf(file?.path ?? '')));
  /** While its text is open, the reader hears of changes first. */
  const told = $derived(shape === 'text' || (shape === 'markdown' && source) ? facts : null);
  const gone = $derived(lost || told?.gone === true);
  const bytes = $derived(told?.bytes ?? file?.bytes ?? 0);
  const modified = $derived(Math.max(told?.modified ?? 0, file?.modified ?? 0));
  const live = $derived(file !== null && !gone && sortOf(file) === 'log' && shape === 'text' && bytes > 0 && now - modified < LIVE);
  const rules = $derived.by(() => {
    const expiry = store.library?.expiry;
    if (!expiry) return '';
    return area === 'results' ? savedRule(expiry, store.nameOf) : rulesOf({ ...expiry, temp: tempOf(expiry.temp, file?.path ?? '') }, store.nameOf, (path) => store.tidy(path));
  });
  /** Programs for these show what Sienna can’t. */
  const opens = $derived(/^(?:docx|xlsx|pptx|odt|ods|odp|pdf|html?)$/.test(extensionOf(name)) || playsElsewhere({ file: name }));
  const copy = $derived(!file ? null : formatted && note !== null ? { label: 'Copy the text', done: 'Copied', text: () => note ?? '' } : told?.copy || { label: 'Copy the path', done: 'Path copied', text: () => file?.path ?? '' });

  async function save(path: string): Promise<void> {
    await store.attempt(async () => {
      const to = await host.saveCopy(path);
      if (to) store.say({ text: 'Copy saved', detail: to, action: { label: 'Show', run: () => void store.attempt(() => host.show(to)) } });
    });
  }
  const copied = (text: string, done: string): void => void store.attempt(() => host.copy(text).then(() => store.say({ text: done })));
  const show = (one: ScratchFile): void => void store.attempt(() => (one.link === null && shape !== 'secret' ? host.show(one.path) : host.openFolder(folderOf(one.path))));
  const full = (): void => void (file && (store.viewer = { files: [file], at: 0, titles: talk === null ? {} : { [sessionId]: talk } }));
  function home(): void {
    if (file) spotOf(`folders ${keyOf(placeOf(ref))}`).sought = file.path;
    store.browse({ place: placeOf(ref), show: 'folders', only: null });
  }
  /** "0:06", "12:40". */
  const timeOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  function drawn({ currentTarget }: Event): void {
    const image = currentTarget as HTMLImageElement;
    const { naturalWidth: width, naturalHeight: height } = image;
    size = width ? { width, height } : null;
    if (file) learn(image, file.path, file.modified);
  }
  const played = (event: Event): void => {
    const media = event.currentTarget as HTMLMediaElement;
    if (Number.isFinite(media.duration)) length = media.duration;
    if (!(media instanceof HTMLVideoElement)) return;
    if (media.videoWidth) size = { width: media.videoWidth, height: media.videoHeight };
    else blind = true;
  };
</script>

{#snippet modes()}
  <span class="switch" role="group" aria-label="How to show it">
    <button aria-pressed={!source} onclick={() => (source = false)}>Formatted</button>
    <button aria-pressed={source} onclick={() => (source = true)}>Source</button>
  </span>
{/snippet}

{#snippet plain(one: ScratchFile, title: string, text: string)}
  <div class="plain">
    {#if kind}<Glyph {kind} size={64} />{/if}
    <h2>{title}</h2>
    <p class="soft">{text}</p>
    {#if blind}<audio src={fileUrl(one.path, one.modified)} controls preload="metadata" aria-label={baseName(name)}></audio>{/if}
    <div class="ways">
      {#if one.bundle}<button class="button" onclick={() => store.browse({ place: { projectId, sessionId, area, folder: name }, show: 'folders' })}><FolderOpen size={18} />Look inside</button>
      {:else if one.link !== null}<button class="button" onclick={() => copied(one.link ?? '', 'Path copied')}><Copy size={18} />Copy where it leads</button>
      {:else if shape !== 'secret'}
        {#if opens}<button class="button" onclick={() => void store.attempt(() => host.openFile(one.path))}><External size={18} />Open in its own program</button>{/if}
        <button class="button" onclick={() => void save(one.path)}><Download size={18} />Save a copy</button>
      {/if}
      <button class="button" onclick={() => show(one)}><FolderOpen size={18} />Show in folder</button>
    </div>
  </div>
{/snippet}

{#if failed}
  <Head kind={GONE} title={baseName(name)} {projectId} />
  <Failed error={failed} />
{:else if file && kind}
  <Head {kind} title={file.title ?? baseName(name)} {live} {projectId}>
    {#snippet meta()}
      {#if gone}<span class="deleted">Deleted</span>{/if}
      {#if file?.title}<span class="one-line">{baseName(name)}</span>{/if}
      {#if bytes > 0 && shape !== 'link'}<span>{formatBytes(bytes)}</span>{/if}
      {#if modified}<span class={['when', { live }]}><span>{fullDate(modified)}</span>{#if live}<strong><span class="dot beats"></span>Being written</strong>{/if}</span>{/if}
      {const due = $derived(gone ? null : (file?.goes ?? null))}
      <span class={['more', { facts: shape === 'text' || shape === 'image' || shape === 'video' || shape === 'audio', due: due !== null }]}>
        {#if due !== null}<span class={['one-line', { soon: isSoon(due, now) }]} title={rules}>Expires {expires(due, now)}</span>{/if}
        {#if told?.lines}<span>{count(told.lines, 'line')}</span>{/if}
        {#if size && !name.endsWith('.svg')}<span>{size.width} × {size.height}</span>{/if}
        {#if length}<span>{timeOf(length)}</span>{/if}
        <!-- With the keyboard on it, it comes in sight where it has no room, and the others go. -->
        <button class="place" title="Open this folder in the file browser" onclick={home} onblur={(event) => event.currentTarget.parentElement?.scrollTo(0, 0)}><FolderOpen size={15} />in {folder}</button>
      </span>
    {/snippet}
    <button class={['button quiet talk', { unknown: talk === null }]} title="Open its conversation: {talk}" onclick={() => store.open({ at: 'conversation', projectId, sessionId, message: null })}><Talk size={18} /><span class="label">Its conversation</span></button>
    {#if copy}<button class="button quiet icon" title={copy.label} aria-label={copy.label} onclick={() => copied(copy.text(), copy.done)}><Copy size={18} /></button>{/if}
    {#if file.link === null && shape !== 'secret' && !gone}
      <button class="button quiet icon" title="Save a copy" aria-label="Save a copy" onclick={() => file && void save(file.path)}><Download size={18} /></button>
      <button class="button quiet icon" title="Show in folder" aria-label="Show in folder" onclick={() => file && show(file)}><FolderOpen size={18} /></button>
    {/if}
  </Head>

  {#if shape === 'packages'}
    {@render plain(file, 'Downloaded packages', 'A folder of packages that a program fetched. It can be fetched again, so backups leave it out unless you say otherwise.')}
  {:else if shape === 'link'}
    {@render plain(file, 'A link to somewhere else', `It leads to ${store.tidy(file.link ?? '')}, outside of Claude Code’s folders. Sienna shows the link and does not follow it.`)}
  {:else if shape === 'secret'}
    {@render plain(file, 'Login details', 'This file can hold your Claude login. Sienna never opens it, and leaves it out of backups.')}
  {:else if shape === 'binary' || (shape === 'image' && broken)}
    {@render plain(file, shape === 'image' ? 'This picture can’t be shown' : 'This is not text', shape === 'image' ? UNSHOWN : 'Sienna shows text, pictures, videos, sounds and PDFs. Another program may be able to open this one.')}
  {:else if blind && !broken}
    {@render plain(file, SOUND_ONLY, NO_PICTURE)}
  {:else if broken && (shape === 'video' || shape === 'audio')}
    {@render plain(file, `This ${shape === 'video' ? 'video' : 'sound'} can’t be played here`, UNPLAYED)}
  {:else if shape === 'image'}
    <div class="tools">
      <span class="switch" role="group" aria-label="Size">
        <button aria-pressed={!actual} onclick={() => (actual = false)}>Fit</button>
        <button aria-pressed={actual} onclick={() => (actual = true)}>Actual size</button>
      </span>
      <button class="button quiet" onclick={full}><Expand size={18} />Full window</button>
    </div>
    <div class={['well', { actual }]}>
      <button class="picture" aria-label="Show {baseName(name)} in the full window" onclick={full}>
        <img src={fileUrl(file.path, file.modified)} crossorigin="anonymous" class={groundOf(file)} alt={baseName(name)} style:width={actual && size ? `${size.width}px` : null} onerror={() => (broken = true)} onload={drawn} />
      </button>
    </div>
  {:else if shape === 'video'}
    <!-- svelte-ignore a11y_media_has_caption -->
    <div class="well media"><video src={fileUrl(file.path, file.modified)} controls preload="metadata" aria-label={baseName(name)} onerror={() => (broken = true)} onloadedmetadata={played} ondurationchange={played}></video></div>
  {:else if shape === 'audio'}
    <div class="well media sound k-{kind.tone}"><div class="wave"><Wave {file} /></div><audio src={fileUrl(file.path, file.modified)} controls preload="metadata" aria-label={baseName(name)} onerror={() => (broken = true)} onloadedmetadata={played} ondurationchange={played}></audio></div>
  {:else if shape === 'pdf'}
    <iframe src={fileUrl(file.path, file.modified)} title={baseName(name)}></iframe>
  {:else if formatted && note !== null}
    <div class="tools"><span class="space"></span>{@render modes()}</div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="note" tabindex="0" role="region" aria-label="Text" {@attach showFound(store.query)} {@attach readingKeys()}>
      {#if note.trim()}<Markdown text={note} folder={folderOf(file.path)} file={neighbour} />{:else}<p class="soft">This file is empty.</p>{/if}
    </div>
  {:else}
    <Reader {file} bind:facts tools={shape === 'markdown' ? modes : undefined} />
  {/if}
  {#if gone && !(shape === 'text' || (shape === 'markdown' && source))}<footer><Gone size={18} /><strong>This file has been deleted</strong><span class="soft small">This is what was read before</span></footer>{/if}
{/if}

<style>
  @container (max-width: 900px) { .talk { width: 36px; padding: 0; } .talk .label { display: none; } }
  /* Its name comes later, or never. Until then it is not seen, but has its room: a title that wraps would move the text. */
  .unknown { visibility: hidden; }
  /* One in the place of the other, so that a log which is no longer written stays where it is. */
  .when { display: inline-grid; }
  .when > * { grid-area: 1 / 1; }
  .when strong { display: flex; align-items: center; gap: 8px; font-weight: 600; }
  .live > span { visibility: hidden; }
  .deleted, .soon { color: var(--warn); font-weight: 600; }
  /* What a file still learns about itself, such as its lines, must not move its text, and neither must the date it expires on, which moves when it is looked at: they get the room that is left in the last row, however much they say. */
  .more { --due: 0px; flex: 1 1 calc(140px + var(--due)); min-width: 0; height: 1lh; margin-left: -14px; overflow: hidden; display: flex; flex-wrap: wrap; gap: 0 14px; }
  /* As wide as "Expires from 28 Sept 2027", which is always there, if need be cut short. */
  .due { --due: 170px; margin-left: 0; }
  .facts { flex-basis: calc(196px + var(--due)); }
  @container (max-width: 700px) { .more { flex-basis: var(--due); } }
  .more:not(.due)::before { content: ''; height: 1lh; }
  .place { display: inline-flex; align-items: center; gap: 6px; border-radius: 4px; }
  .place:hover { color: var(--ink); }
  .tools { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; }
  .tools .button { margin-left: auto; }
  .space { flex: 1; }
  .well { flex: 1; min-height: 0; margin: 0 14px 14px; border-radius: 8px; background: var(--well); display: grid; place-items: center; overflow: hidden; }
  .picture { width: 100%; height: 100%; min-height: 0; padding: 20px; display: grid; place-items: center; border-radius: 8px; cursor: zoom-in; }
  .picture:focus-visible { outline-offset: -2px; }
  .picture img { max-width: 100%; max-height: 100%; min-width: 0; min-height: 0; object-fit: contain; background: var(--under, none); }
  .actual { overflow: auto; }
  .actual .picture { width: max-content; height: max-content; min-width: 100%; min-height: 100%; }
  .actual img { max-width: none; max-height: none; }
  .media { margin-top: 14px; padding: 20px; }
  video { max-width: 100%; max-height: 100%; min-height: 0; border-radius: 4px; }
  .sound { align-content: center; justify-items: center; gap: 32px; }
  .wave { width: min(560px, 100%); height: 160px; }
  audio { width: min(560px, 100%); }
  iframe { flex: 1; min-height: 0; border: 0; margin: 14px; border-radius: 8px; background: var(--well); }
  .note { flex: 1; overflow-y: auto; padding: 8px 40px 48px 34px; }
  .note:focus-visible { outline-offset: -2px; border-radius: 8px; }
  .plain { flex: 1; min-height: 0; overflow-y: auto; display: grid; align-content: center; justify-items: center; gap: 10px; padding: 32px; text-align: center; }
  .plain p { max-width: 52ch; }
  .plain h2 { margin-top: 12px; }
  .ways { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 14px; }
  footer { flex: none; display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 0 20px 6px; color: var(--warn); }
  footer strong { font-weight: 600; }
  /* Its folder has no room here, and nobody should land on it with Tab without seeing it. */
  @container (max-width: 560px) { .place { display: none; } .tools { padding: 8px 10px; } .well { margin: 0 10px 10px; } .media { margin-top: 10px; } .note { padding: 6px 20px 32px; } }
</style>
