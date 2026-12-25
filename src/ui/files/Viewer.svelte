<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Download from '@lucide/svelte/icons/download';
  import External from '@lucide/svelte/icons/external-link';
  import Gone from '@lucide/svelte/icons/file-x';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import ImageOff from '@lucide/svelte/icons/image-off';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import VideoOff from '@lucide/svelte/icons/video-off';
  import VolumeOff from '@lucide/svelte/icons/volume-off';
  import X from '@lucide/svelte/icons/x';
  import type { ScratchFile } from '../../core/types.ts';
  import { formatBytes } from '../../shared/format.ts';
  import { fileUrl, host, service } from '../api.svelte.ts';
  import { backdropDismiss } from '../backdrop-dismiss.ts';
  import { fileKind, TALK } from '../kinds.ts';
  import Toasts from '../parts/Toasts.svelte';
  import { read } from '../reading-keys.ts';
  import { placeOf, refOf, store } from '../store.svelte.ts';
  import { factsOf } from '../thumbs.ts';
  import { baseName, fullDate } from '../words.ts';
  import Filmstrip from './Filmstrip.svelte';
  import { spotOf } from './long.svelte.ts';
  import Name from './Name.svelte';
  import { keyOf, lasting, NO_PICTURE, pixels, playsElsewhere, SOUND_ONLY, UNPLAYED, UNSHOWN } from './names.ts';
  import { titleOf } from './session.svelte.ts';
  import { sizeOf } from './sizes.svelte.ts';
  import { soundOf } from './sound.ts';
  import Wave from './Wave.svelte';
  import { fitScale, held, otherScale, zoomed, type Lie, type Size } from './zoom.ts';

  /** Pictures, videos, sounds and PDFs over the whole window, one after the other. */
  let { files, at, titles }: { files: ScratchFile[]; at: number; titles?: Record<string, string> | undefined } = $props();

  /** A drag shorter than this is a click. */
  const SLIP = 5;
  const SLOW = 200;
  const MARGIN = 24;
  const EVERY = 2000;
  const NOUNS: Partial<Record<ScratchFile['look'], string>> = { image: 'picture', video: 'video', audio: 'sound' };

  const file = $derived(files[at] ?? files[0]!);
  const kind = $derived(fileKind(file));
  const facts = $derived(factsOf(file));
  const behind = $derived(facts !== 'broken' ? facts?.behind : null);
  const vector = $derived(/\.svg$/i.test(file.file));
  const title = $derived(titles?.[file.sessionId] ?? titleOf(file.sessionId));

  /* It may be drawn again, finished or deleted while it is on screen. */
  let lost = $state(false);
  /** The player has nothing it can play. */
  let broken = $state(false);
  /** A video of which only the sound can be played. */
  let blind = $state(false);
  $effect(() => {
    const one = file;
    let over = false;
    const look = async (): Promise<void> => {
      const next = await service.file(refOf(one)).catch((error: Error) => (/no longer there/.test(error.message) ? null : one));
      if (over) return;
      // A drawing has no size of its own to go by, and only the gallery measures it.
      if (next && (lost || next.modified !== one.modified || next.bytes !== one.bytes)) store.viewer = { files: files.with(at, { ...next, size: vector ? (one.size ?? null) : null }), at, titles };
      lost = next === null;
    };
    [lost, broken, blind] = [false, false, false];
    void look();
    const timer = setInterval(() => document.visibilityState === 'visible' && void look(), EVERY);
    return () => {
      over = true;
      clearInterval(timer);
    };
  });

  /* Which picture is in the window. The one before stays until the next can be painted. */
  interface Shown {
    file: ScratchFile;
    size: Size;
  }
  let shown = $state.raw<Shown | null>(null);
  let going = $state<'well' | 'slowly' | 'wrong'>('well');
  let turn = 0;
  /** The next ones, read before anyone asks. */
  const near = new Set<HTMLImageElement>();
  const load = (one: ScratchFile): HTMLImageElement => {
    const image = new Image();
    image.src = fileUrl(one.path, one.modified);
    return image;
  };
  $effect(() => {
    const mine = ++turn;
    const one = file;
    if (one.look !== 'image') {
      [shown, going] = [null, 'well'];
      return;
    }
    const slow = setTimeout(() => shown?.file.path !== one.path && ([shown, going] = [null, 'slowly']), SLOW);
    const image = load(one);
    const drawing = /\.svg$/i.test(one.file);
    Promise.all([drawing ? sizeOf(one) : null, image.decode()]).then(
      ([said]) => {
        if (mine !== turn) return;
        clearTimeout(slow);
        const size = said ?? { width: image.naturalWidth, height: image.naturalHeight };
        // Drawn again in the same size, it stays as large and where it was.
        if (shown?.file.path !== one.path || shown.size.width !== size.width || shown.size.height !== size.height) [free, gliding] = [null, false];
        [shown, going] = [{ file: one, size }, 'well'];
        near.clear();
        for (const next of [files[at - 1], files[at + 1]]) if (next?.look === 'image') near.add(load(next));
      },
      () => {
        clearTimeout(slow);
        if (mine === turn) [shown, going] = [null, 'wrong'];
      },
    );
    return () => {
      clearTimeout(slow);
      turn++; // Closed before it could be shown, there is nothing left to show it in.
    };
  });

  /* Zooming and moving. Without a lie of its own, the picture fits the window. */
  let stage: HTMLElement | undefined = $state();
  let room = $state.raw<Size>({ width: 0, height: 0 });
  let free = $state.raw<Lie | null>(null);
  let gliding = $state(false);
  let grabbed = $state(false);
  let pointer: { x: number; y: number } | null = null;
  const fit = $derived(shown && room.width ? fitScale(shown.size, { width: room.width - MARGIN * 2, height: room.height - MARGIN * 2 }, /\.svg$/i.test(shown.file.file)) : 1);
  const lie = $derived(shown ? held(free ?? { scale: fit, x: 0, y: 0 }, shown.size, room) : null);
  const measure = (node: HTMLElement): (() => void) => {
    const watch = new ResizeObserver(() => (room = { width: node.clientWidth, height: node.clientHeight }));
    watch.observe(node);
    return () => watch.disconnect();
  };
  function zoom(to: number, around = pointer ?? { x: room.width / 2, y: room.height / 2 }, glide = true): void {
    if (!shown || !lie) return;
    const next = zoomed(lie, to, around, shown.size, room, fit);
    gliding = glide;
    free = Math.abs(next.scale - fit) < fit * 0.004 ? null : next;
  }
  const toggle = (): void => {
    if (!shown) return;
    if (free) [gliding, free] = [true, null];
    else zoom(otherScale(shown.size, room, fit));
  };
  const placed = (event: MouseEvent): { x: number; y: number } => {
    const { left, top } = stage!.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  /** While it is held, a picture hands its clicks to the stage. */
  function twice(event: MouseEvent): void {
    if (!shown || !lie || (event.target as HTMLElement).closest('button')) return;
    const { x, y } = placed(event);
    if (x >= lie.x && y >= lie.y && x <= lie.x + shown.size.width * lie.scale && y <= lie.y + shown.size.height * lie.scale) toggle();
  }
  const wheel = (node: HTMLElement): (() => void) => {
    const turned = (event: WheelEvent): void => {
      if (!shown || !lie) return;
      event.preventDefault();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      // Two fingers spread on a touchpad arrive as a turn of the wheel with Ctrl.
      zoom(lie.scale * Math.exp(-Math.max(-240, Math.min(240, event.deltaY * lines)) * (event.ctrlKey ? 0.01 : 0.0022)), placed(event), false);
    };
    node.addEventListener('wheel', turned, { passive: false });
    return () => node.removeEventListener('wheel', turned);
  };

  let drag: { x: number; y: number; from: Lie } | null = null;
  let moved = false;
  function press(event: PointerEvent): void {
    moved = false;
    if (event.button !== 0 || !free || !lie || (event.target as HTMLElement).closest('button')) return;
    stage?.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, from: lie };
    [grabbed, gliding] = [true, false];
  }
  function move(event: PointerEvent): void {
    pointer = placed(event);
    if (!drag || !shown) return;
    const [x, y] = [event.clientX - drag.x, event.clientY - drag.y];
    if (Math.hypot(x, y) > SLIP) moved = true;
    free = held({ scale: drag.from.scale, x: drag.from.x + x, y: drag.from.y + y }, shown.size, room);
  }
  const drop = (): void => void ([drag, grabbed] = [null, false]);
  function push(x: number, y: number): void {
    if (shown && lie) [gliding, free] = [true, held({ scale: lie.scale, x: lie.x + x * room.width * 0.25, y: lie.y + y * room.height * 0.25 }, shown.size, room)];
  }

  const close = (): void => void (store.viewer = null);
  const go = (to: number): void => {
    if (to !== at && files[to]) store.viewer = { files, at: to, titles };
  };
  function keys(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    // Inside a player the keys are for the player.
    if (event.ctrlKey || event.metaKey || event.altKey || target.closest('video, audio')) return;
    const work = {
      ArrowLeft: () => (event.shiftKey ? push(1, 0) : go(at - 1)), ArrowRight: () => (event.shiftKey ? push(-1, 0) : go(at + 1)), ArrowUp: () => free && push(0, 1), ArrowDown: () => free && push(0, -1),
      Home: () => go(0), End: () => go(files.length - 1), '+': () => lie && zoom(lie.scale * 1.4), '=': () => lie && zoom(lie.scale * 1.4), '-': () => lie && zoom(lie.scale / 1.4), '0': toggle,
    }[event.key];
    if (!work) return;
    event.preventDefault();
    work();
  }

  /** The keyboard goes back to where it was. */
  const show = (dialog: HTMLDialogElement): (() => void) => {
    const before = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.stage')?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
    };
  };

  async function save(): Promise<void> {
    await store.attempt(async () => {
      const to = await host.saveCopy(file.path);
      if (to) store.say({ text: 'Copy saved', detail: to, action: { label: 'Show', run: () => void store.attempt(() => host.show(to)) } });
    });
  }
  const talk = (): void => {
    store.open({ at: 'conversation', projectId: file.projectId, sessionId: file.sessionId, message: null });
    close();
    void read();
  };
  function folder(): void {
    const place = placeOf(file);
    spotOf(`folders ${keyOf(place)}`).sought = file.path;
    store.browse({ place, show: 'folders', only: null });
    close();
  }

  const length = $derived(file.look === 'audio' ? soundOf(file)?.seconds : facts !== 'broken' ? facts?.seconds : null);
  const size = $derived(shown?.file.path === file.path ? shown.size : (file.size ?? (facts !== 'broken' ? facts : null)));
  const about = $derived([length ? lasting(length) : '', size && !vector ? pixels(size) : '', formatBytes(file.bytes), fullDate(file.modified)].filter(Boolean));
  /** With the mouse beside a PDF that was clicked, the keys are for the viewer again. One that was still loading has lost them. */
  const leave = ({ target }: PointerEvent): void => {
    const { activeElement: held } = document;
    if (held === document.body || (held instanceof HTMLIFrameElement && target !== held)) stage?.focus();
  };
</script>

{#snippet card(Icon: typeof X, title: string, text: string)}
  <div class="card">
    {#if lost}<Gone size={34} strokeWidth={1.5} /><h3>This {NOUNS[file.look]} has been deleted</h3>
    {:else}
      <Icon size={34} strokeWidth={1.5} /><h3>{title}</h3><p>{text}</p>
      {#if blind}<audio controls preload="metadata" src={fileUrl(file.path, file.modified)}></audio>{/if}
      {#if playsElsewhere(file)}<button class="button" onclick={() => void store.attempt(() => host.openFile(file.path))}><External size={18} />Open in its own program</button>{/if}
    {/if}
  </div>
{/snippet}

<!-- A button that had the keyboard can go with its picture. -->
<svelte:window onkeydown={(event) => event.target === document.body && keys(event)} />
<dialog aria-label="{baseName(file.file)}, {at + 1} of {files.length}" {@attach show} oncancel={(event) => { event.preventDefault(); close(); }} onkeydown={keys} onpointermove={leave}>
  <header class={['k-' + kind.tone, { mac: store.info?.platform === 'darwin' }]}>
    <div class="what">
      <h2><Name text={baseName(file.file)} /></h2>
      <p>
        <strong class="tone">{kind.word}</strong>
        {#if lost}<span class="deleted">Deleted</span>{/if}
        {#each about as fact (fact)}<span class="fact">{fact}</span>{/each}
        <span class="from k-folder"><FolderIcon size={14} />{store.name(file.projectId)}</span>
        {#if title}<span class="from k-talk"><TALK.icon size={14} /><span class="one-line">{title}</span></span>{/if}
      </p>
    </div>
    {#if files.length > 1}<span class="count" role="status">{at + 1} of {files.length.toLocaleString('en')}</span>{/if}
    {#if file.look === 'image' && going !== 'wrong' && facts !== 'broken'}
      <div class="zoom" role="group" aria-label="Zoom">
        <button class="button quiet icon" aria-label="Smaller" title="Smaller (-)" disabled={!lie || lie.scale <= Math.min(fit, 1)} onclick={() => lie && zoom(lie.scale / 1.4, { x: room.width / 2, y: room.height / 2 })}><Minus size={18} /></button>
        <button class="button quiet scale" title={free ? 'Fit to the window (0)' : 'Another size (0)'} onclick={() => { pointer = null; toggle(); }}>{lie ? Math.round(lie.scale * 100) : 100}%</button>
        <button class="button quiet icon" aria-label="Larger" title="Larger (+)" onclick={() => lie && zoom(lie.scale * 1.4, { x: room.width / 2, y: room.height / 2 })}><Plus size={18} /></button>
      </div>
    {/if}
    <div class="actions">
      {#if title}<button class="button quiet" aria-label="Open its conversation" title="Open its conversation" onclick={talk}><TALK.icon size={18} /><span class="label">Its conversation</span></button>{/if}
      <button class="button quiet" aria-label="Open in its folder" title="Open in its folder" onclick={folder}><FolderInput size={18} /><span class="label">Its folder</span></button>
      {#if !lost}
        <button class="button quiet icon" aria-label="Save a copy" title="Save a copy" onclick={() => void save()}><Download size={18} /></button>
        <button class="button quiet icon" aria-label="Show in the system’s file manager" title="Show in the system’s file manager" onclick={() => void store.attempt(() => host.show(file.path))}><FolderOpen size={18} /></button>
      {/if}
    </div>
    <button class="button icon" aria-label="Close" title="Close (Esc)" onclick={close}><X size={18} /></button>
  </header>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={['stage', { free: free !== null, grabbed }]} tabindex="-1" bind:this={stage} {@attach measure} {@attach wheel} {@attach backdropDismiss(() => { if (!moved) close(); })} onpointerdown={press} onpointermove={move} onpointerleave={() => (pointer = null)} onpointerup={drop} onpointercancel={drop} ondblclick={twice}>
    {#if file.look === 'image'}
      {#if shown && lie && facts !== 'broken'}
        <img class={['picture', behind, { gliding, pixels: !vector && lie.scale >= 4 }]} src={fileUrl(shown.file.path, shown.file.modified)} alt={baseName(shown.file.file)} draggable="false" decoding="sync" style:width="{shown.size.width}px" style:height="{shown.size.height}px" style:transform="translate({lie.x}px, {lie.y}px) scale({lie.scale})" style:--cell="{16 / lie.scale}px" />
      {:else if going === 'wrong' || facts === 'broken'}{@render card(ImageOff, 'This picture can’t be shown', UNSHOWN)}
      {:else if going === 'slowly'}<p class="opening">Opening</p>{/if}
    {:else if blind}{@render card(VideoOff, SOUND_ONLY, NO_PICTURE)}
    {:else if broken}{@render card(file.look === 'video' ? VideoOff : VolumeOff, `This ${NOUNS[file.look]} can’t be played here`, UNPLAYED)}
    {:else}
      {#key file.path}
        {#if file.look === 'video'}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video controls preload="metadata" src={fileUrl(file.path, file.modified)} onerror={() => (broken = true)} onloadedmetadata={({ currentTarget }) => (blind = !(currentTarget as HTMLVideoElement).videoWidth)}></video>
        {:else if file.look === 'audio'}
          <div class="card sound k-{kind.tone}"><div class="wave"><Wave {file} /></div><audio controls preload="metadata" src={fileUrl(file.path, file.modified)} onerror={() => (broken = true)}></audio></div>
        {:else}<iframe src="{fileUrl(file.path, file.modified)}#navpanes=0" title={baseName(file.file)}></iframe>{/if}
      {/key}
    {/if}
    {#if files.length > 1}
      <button class="button step before" aria-label="Previous" title="Previous (left arrow)" disabled={at === 0} onclick={() => go(at - 1)}><ChevronLeft size={22} /></button>
      <button class="button step after" aria-label="Next" title="Next (right arrow)" disabled={at === files.length - 1} onclick={() => go(at + 1)}><ChevronRight size={22} /></button>
    {/if}
  </div>
  {#if files.length > 1}<Filmstrip {files} {at} {go} />{/if}
  <Toasts />
</dialog>

<style>
  dialog { container-type: inline-size; position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: var(--ground); color: var(--ink); animation: appear 0.18s var(--ease); }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: var(--ground); }
  header { flex: none; display: flex; align-items: center; gap: 16px; min-height: 64px; padding: 8px calc(var(--window-buttons) + 12px) 8px calc(env(titlebar-area-x, 0px) + 20px); background: var(--surface); -webkit-app-region: no-drag; }
  .mac { padding-left: 84px; }
  .what { flex: 1; min-width: 0; }
  h2 { font-size: 17px; line-height: 24px; }
  header p { display: flex; gap: 0 14px; font-size: 14px; color: var(--soft); white-space: nowrap; overflow: hidden; }
  header strong { font-weight: 600; }
  .deleted { color: var(--warn); font-weight: 600; }
  .from { display: flex; align-items: center; gap: 6px; }
  .from:last-child { min-width: 60px; }
  .from :global(svg) { color: var(--tone); }
  .count { flex: none; font-size: 14px; color: var(--soft); }
  .zoom, .actions { flex: none; display: flex; align-items: center; }
  .zoom { padding: 2px; border-radius: 8px; background: var(--ground); }
  .zoom .button { min-height: 32px; }
  .zoom .icon { width: 32px; }
  .scale { width: 58px; padding: 0; font-size: 14px; }
  .button.quiet:disabled { background: none; }

  .stage { position: relative; flex: 1; min-height: 0; display: grid; place-items: center; overflow: hidden; outline: 0; touch-action: none; }
  .picture { position: absolute; left: 0; top: 0; max-width: none; transform-origin: 0 0; user-select: none; cursor: zoom-in; }
  .gliding { transition: transform 0.2s var(--ease); }
  .pixels { image-rendering: pixelated; }
  .free, .free .picture { cursor: grab; }
  .grabbed, .grabbed .picture { cursor: grabbing; }
  /* What is see-through shows squares, as large as ever at any size. */
  .light, .dark { --one: var(--document); --two: color-mix(in srgb, var(--document) 88%, var(--ground)); background: repeating-conic-gradient(var(--one) 0 25%, var(--two) 0 50%) 0 0 / var(--cell) var(--cell); }
  .dark { --one: var(--raised); --two: var(--hover); }
  video { max-width: calc(100% - 48px); max-height: calc(100% - 32px); border-radius: 8px; background: var(--ground); }
  video:focus-visible { outline-offset: 4px; }
  iframe { width: min(1100px, calc(100% - 144px)); height: calc(100% - 24px); border: 0; border-radius: 8px; background: var(--raised); }
  .card { width: min(560px, calc(100% - 160px)); display: grid; justify-items: center; gap: 10px; padding: 32px; border-radius: 16px; background: var(--surface); color: var(--muted); text-align: center; }
  .card h3 { color: var(--ink); }
  .card .button { margin-top: 8px; }
  .sound { gap: 24px; background: var(--deep); }
  .wave { width: 100%; height: 170px; }
  audio { width: 100%; }
  .opening { color: var(--muted); }
  .step { position: absolute; top: calc(50% - 32px); width: 44px; height: 64px; padding: 0; background: color-mix(in srgb, var(--raised) 86%, transparent); }
  .step:hover:not(:disabled) { background: var(--hover); }
  .step:disabled { display: none; }
  .before { left: 16px; }
  .after { right: 16px; }
  @keyframes appear { from { opacity: 0; } }
  @container (max-width: 1240px) { .label { display: none; } .actions .button { width: 36px; padding: 0; } }
  @container (max-width: 1020px) { header { gap: 10px; } .from, .fact:nth-of-type(n + 4) { display: none; } }
</style>
