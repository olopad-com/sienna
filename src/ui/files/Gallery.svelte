<script lang="ts">
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import Images from '@lucide/svelte/icons/images';
  import ImageSmall from '@lucide/svelte/icons/image';
  import { untrack } from 'svelte';
  import type { Below, Folder, Place, ScratchFile } from '../../core/types.ts';
  import type { Marked } from '../../shared/api.ts';
  import { count } from '../../shared/format.ts';
  import { service } from '../api.svelte.ts';
  import { fileKind, folderKind, type Kind } from '../kinds.ts';
  import { placeOf, store } from '../store.svelte.ts';
  import { factsOf } from '../thumbs.ts';
  import { baseName, fullDate } from '../words.ts';
  import Chips, { type Chip } from './Chips.svelte';
  import { justify } from './justify.ts';
  import { Live } from './live.svelte.ts';
  import { Long, spotOf, type LongRow } from './long.svelte.ts';
  import Name from './Name.svelte';
  import { captionOf, exactly, keyOf, typeOf } from './names.ts';
  import Nothing from './Nothing.svelte';
  import { LARGEST, session, SMALLEST, type Pick } from './session.svelte.ts';
  import { measureFirst, Sizes } from './sizes.svelte.ts';
  import Tile from './Tile.svelte';

  let { folder, beside }: { folder: Folder; beside: boolean } = $props();

  const GAP = 10;
  const CAPTION = 36;
  /** Beyond these, a picture would be a thread among the others. */
  const [NARROWEST, WIDEST] = [0.46, 3.4];
  const LOOKS = [{ look: 'image', word: 'Pictures' }, { look: 'video', word: 'Video' }, { look: 'audio', word: 'Sound' }, { look: 'pdf', word: 'PDF' }] as const;
  const kindOf = (look: ScratchFile['look']): Kind => fileKind({ file: '', area: 'scratchpad', look, bundle: null, link: null });

  interface Lying extends LongRow {
    /** The place of its first picture among all, and that of the first one in its group. */
    at: number;
    start: number;
  }
  interface Group extends Lying {
    place: Place;
    kind: Kind;
    name: string;
    project: string;
    modified: number;
    files: number;
  }
  interface Row extends Lying {
    tiles: { file: ScratchFile; width: number; x: number }[];
    tall: number;
  }
  type Any = Group | Row;

  const { place } = $derived(folder);
  const id = $derived(keyOf(place));
  const live = new Live(() => ({ key: `media ${id}`, every: 2000, get: (before: Marked<Below> | null) => look(JSON.parse(id), before) }), (a, b) => a.mark === b.mark);
  const sizes: Sizes = new Sizes(() => {
    const [first, end] = long.span;
    return { files, from: rows[first]?.at ?? 0, to: rows[end]?.at ?? files.length, group: rows[first]?.start ?? 0 };
  });
  const all = $derived(sizes.of(live.value?.files ?? []));
  const looks = $derived(Map.groupBy(all, (one) => one.look));
  const pick = $derived(session.pick !== 'all' && looks.has(session.pick) ? session.pick : 'all');
  const chips = $derived<Chip<Pick>[]>([{ id: 'all', word: 'All', icon: Images, files: all.length }, ...LOOKS.flatMap(({ look, word }) => ((files) => (files ? [{ ...kindOf(look), id: look, word, files }] : []))(looks.get(look)?.length))]);

  /** By conversation, or by folder inside of one; the newest first. */
  function grouped(files: ScratchFile[], { sessionId }: Place): { key: string; place: Place; files: ScratchFile[] }[] {
    const homeOf = (file: ScratchFile): Place => (sessionId === null ? { projectId: file.projectId, sessionId: file.sessionId, area: 'scratchpad', folder: '' } : placeOf(file));
    return [...Map.groupBy(files, (one) => keyOf(homeOf(one)))].map(([key, files]) => ({ key, place: homeOf(files[0]!), files }));
  }
  const groups = $derived(grouped(pick === 'all' ? all : (looks.get(pick) ?? []), place));
  async function look(at: Place, before: Marked<Below> | null): Promise<Marked<Below> | null> {
    const inSight = untrack(() => long.drawn.flatMap(({ row }) => row.stops));
    const below = await service.below(at, 'media', {}, before?.mark, inSight);
    if (below) await measureFirst(grouped(below.files, at).flatMap((one) => one.files));
    return below;
  }
  /** In the order they are seen, which is also the order of the viewer. */
  const files = $derived(groups.flatMap((one) => one.files));
  function nameOf(at: Place): string {
    if (place.sessionId === null) return live.value?.titles[at.sessionId ?? ''] ?? 'A conversation that is gone';
    if (keyOf(at) === id) return folder.trail.at(-1)?.name ?? '';
    const inner = place.folder ? at.folder.slice(place.folder.length + 1) : at.folder;
    const area = at.area === place.area ? '' : at.area === 'output' ? 'Command output' : at.area === 'results' ? 'Saved results' : '';
    return [area, ...inner.split('/')].filter(Boolean).join(' / ') || (folder.trail.at(-1)?.name ?? '');
  }

  /** `like`: the picture before it, for one that is not measured yet. Those in one folder are often alike. */
  const ratioOf = (file: ScratchFile, like: number): number => {
    if (file.look === 'audio') return 1.7;
    if (file.look === 'pdf') return 0.77;
    if (file.look === 'image' && file.size === undefined) return like;
    const facts = file.size ?? factsOf(file);
    return facts && facts !== 'broken' ? Math.min(WIDEST, Math.max(NARROWEST, facts.width / facts.height)) : 1.6;
  };
  const height = $derived(beside ? Math.min(session.height, 130) : session.height);
  const rows = $derived.by(() => {
    const list: Any[] = [];
    const plain = groups.length === 1 && groups[0]?.key === id;
    let start = 0;
    for (const { key, place: at, files } of groups) {
      if (!plain) {
        const type = typeOf(at);
        list.push({ key: `group ${key}`, at: start, start, stops: [], height: list.length ? 56 : 44, place: at, kind: folderKind(type === 'top' ? 'folder' : type), name: nameOf(at), project: place.projectId === null ? store.name(at.projectId ?? '') : '', modified: files[0]!.modified, files: files.length });
      }
      let like = 1.6;
      for (const line of justify(files.map((one) => (like = ratioOf(one, like))), long.width, height, GAP)) {
        let x = 0;
        const tiles = files.slice(line.from, line.to).map((file, i) => {
          const width = line.widths[i] ?? 0;
          const tile = { file, width, x };
          x += width + GAP;
          return tile;
        });
        list.push({ key: `row ${tiles[0]!.file.path}`, at: start + line.from, start, stops: tiles.map((one) => one.file.path), height: line.height + CAPTION, tiles, tall: line.height });
      }
      start += files.length;
    }
    return list;
  });
  const long: Long<Any> = new Long<Any>(() => ({ rows, spot: spotOf(`${live.key} ${pick}`) }));
  $effect(() => {
    if (!beside) long.back();
  });

  const view = (file: ScratchFile): void => void (store.viewer = { files, at: files.indexOf(file), titles: live.value?.titles });
  // When the viewer closes, the keyboard is on the picture that was seen last.
  let seen = '';
  $effect(() => {
    const { viewer } = store;
    if (viewer) {
      seen = viewer.files[viewer.at]?.path ?? '';
      long.mark(seen);
    } else if (seen) {
      const last = seen;
      seen = '';
      if (long.has(last)) void long.go(last);
    }
  });

  /** Up and down go to the picture that lies nearest above or below. */
  function across(step: 1 | -1): string | null {
    const lines = rows.filter((one): one is Row => 'tiles' in one);
    const at = lines.findIndex((one) => one.stops.includes(long.stop));
    const tile = lines[at]?.tiles.find((one) => one.file.path === long.stop);
    const next = lines[at + step];
    if (!tile || !next) return null;
    const middle = tile.x + tile.width / 2;
    const off = (one: Row['tiles'][number]): number => Math.max(one.x - middle, middle - one.x - one.width, 0);
    return next.tiles.reduce((best, one) => (off(one) < off(best) ? one : best)).file.path;
  }
  function keys(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || !(event.target as HTMLElement).dataset.row) return;
    const at = files.findIndex((one) => one.path === long.stop);
    const { key } = event;
    const to = key === 'ArrowDown' ? across(1) : key === 'ArrowUp' ? across(-1) : { ArrowRight: files[at + 1], ArrowLeft: files[at - 1], Home: files[0], End: files.at(-1) }[key]?.path;
    if (/^(Arrow|Home|End)/.test(key)) event.preventDefault();
    if (to) void long.go(to);
    else if (key === 'ArrowUp') document.querySelector<HTMLElement>('search input')?.focus();
  }
  const about = (file: ScratchFile): string => [baseName(file.file), fileKind(file).word, file.size && `${file.size.width} by ${file.size.height}`].filter(Boolean).join(', ');
</script>

{#if live.value && all.length}
  <div class={['tools', { beside }]}>
    <Chips label="What to show" {chips} pressed={pick} {beside} press={(id) => (session.pick = id)} />
    {#if !beside}
      <label class="size" title="Size of the pictures"><ImageSmall size={14} /><input type="range" min={SMALLEST} max={LARGEST} step="10" bind:value={session.height} aria-label="Size of the pictures" style:--done="{((session.height - SMALLEST) / (LARGEST - SMALLEST)) * 100}%" /><ImageSmall size={20} /></label>
    {/if}
  </div>
{/if}

{#if !live.value}
  <div class="waiting" aria-label="Opening" aria-busy="true">{#each [1.6, 0.8, 1.4, 2, 1.2, 1.7, 0.9, 1.5, 1.8, 1.1], i (i)}<div class="wait" style:flex-grow={[1.6, 0.8, 1.4, 2, 1.2, 1.7, 0.9, 1.5, 1.8, 1.1][i]}></div>{/each}</div>
{:else if !all.length}
  <Nothing icon={Images} title="No pictures here yet" text="Pictures, videos, sounds and PDFs that Claude makes show up here by themselves."><button class="button" onclick={() => store.browse({ show: 'folders' })}><FolderTree size={18} />Show the folders</button></Nothing>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={['scroll', { beside }]} {@attach long.watch} onkeydown={keys} onfocusin={(event) => long.used(event)}>
    <div class="all" style:height="{long.total}px">
      {#each long.drawn as { row, top } (row.key)}
        {#if 'tiles' in row}
          <div class="line" style:top="{top}px">
            {#each row.tiles as { file, width } (file.path)}
              <button class="one" data-row={file.path} tabindex={long.stop === file.path ? 0 : -1} aria-label={about(file)} aria-current={store.isOpen(file) || undefined} title="{file.file}, {fullDate(file.modified)}" style:width="{width}px" onclick={() => view(file)}>
                <span class="frame" style:height="{row.tall}px"><Tile {file} /></span>
                <span class="caption"><Name {...captionOf(baseName(file.file), width)} /></span>
              </button>
            {/each}
          </div>
        {:else}
          <h2 style:top="{top}px" style:height="{row.height}px">
            <button title="Open this folder" onclick={() => store.browse({ place: row.place, show: 'folders' })}><span class="sign k-{row.kind.tone}"><row.kind.icon size={20} /></span><span class="one-line">{row.name}</span></button>
            {#if row.project && !beside}<span class="project k-folder"><FolderIcon size={16} /><span class="one-line">{row.project}</span></span>{/if}
            {#if !beside}<span class="fact">{exactly(row.modified).split(',')[0]}</span>{/if}
            <span class="fact end">{beside ? row.files.toLocaleString('en') : count(row.files, 'item')}</span>
          </h2>
        {/if}
      {/each}
    </div>
  </div>
{/if}

<style>
  .tools { flex: none; display: flex; align-items: center; gap: 16px; padding: 12px 24px 8px 14px; }
  .tools.beside { padding: 10px 8px 4px; }
  .size { flex: none; display: flex; align-items: center; gap: 10px; color: var(--muted); }
  input { appearance: none; width: 120px; height: 20px; background: none; border-radius: 4px; cursor: pointer; }
  input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: var(--rule); }
  input::-webkit-slider-thumb { appearance: none; width: 16px; height: 16px; margin-top: -6px; border-radius: 8px; background: var(--ink); }
  input:hover::-webkit-slider-thumb { background: var(--accent-hover); }

  .scroll { flex: 1; min-height: 0; overflow: hidden auto; scrollbar-gutter: stable; padding: 6px 12px 20px 24px; }
  .scroll.beside { padding: 4px 2px 12px 12px; }
  .all { position: relative; }
  h2 { position: absolute; left: 0; right: 0; display: flex; align-items: flex-end; gap: 14px; padding-bottom: 8px; font-size: 17px; line-height: 28px; }
  h2 button { min-width: 0; display: flex; align-items: center; gap: 10px; margin-left: -6px; padding: 0 6px; border-radius: 8px; }
  h2 button:hover { background: var(--raised); }
  .sign { display: grid; color: var(--tone); }
  .sign:is(.k-folder, .k-talk) > :global(svg) { fill: var(--deep); }
  .project { flex: 0 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; }
  .project :global(svg) { color: var(--tone); }
  .project, .fact { font-size: 14px; font-weight: 400; letter-spacing: 0; color: var(--soft); }
  .fact { flex: none; color: var(--muted); }
  .end { margin-left: auto; }
  .line { position: absolute; left: 0; display: flex; gap: 10px; }
  .one { flex: none; display: grid; align-content: start; border-radius: 8px; outline: 0; }
  .frame { display: block; border-radius: 8px; }
  .one:focus-visible .frame { outline: 3px solid var(--accent); outline-offset: 2px; }
  .one[aria-current='true'] .frame { outline: 3px solid var(--accent); outline-offset: 2px; }
  /* Hovered, it is the picture that says its whole name. */
  .caption { pointer-events: none; min-width: 0; display: grid; padding: 3px 2px 0; font-size: 14px; line-height: 20px; color: var(--soft); }
  .one:is(:hover, :focus-visible, [aria-current='true']) .caption { color: var(--ink); }
  .waiting { display: flex; flex-wrap: wrap; gap: 46px 10px; padding: 24px; }
  .waiting .wait { height: 170px; min-width: 120px; }
  @media (forced-colors: active) { input::-webkit-slider-runnable-track { background: ButtonText; } input::-webkit-slider-thumb { background: Highlight; } }
  @container (max-width: 620px) { .size :global(svg) { display: none; } input { width: 76px; } }
</style>
