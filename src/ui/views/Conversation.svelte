<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import Down from '@lucide/svelte/icons/arrow-down';
  import More from '@lucide/svelte/icons/ellipsis';
  import Save from '@lucide/svelte/icons/file-down';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Contents from '@lucide/svelte/icons/list';
  import Terminal from '@lucide/svelte/icons/terminal';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { tick, untrack } from 'svelte';
  import type { Ask, Message, ScratchFile, Transcript } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import { foundIn, showFound } from '../found.ts';
  import { GONE, TALK } from '../kinds.ts';
  import Asks from '../parts/Asks.svelte';
  import Failed from '../parts/Failed.svelte';
  import Head from '../parts/Head.svelte';
  import Left from '../parts/Left.svelte';
  import PictureView from '../parts/Picture.svelte';
  import Track from '../parts/Track.svelte';
  import Turn from '../parts/Turn.svelte';
  import { readingKeys } from '../reading-keys.ts';
  import { store } from '../store.svelte.ts';
  import { endsWaiting, fileFinder, fromTo, keepSame, piecesOf, spokeAt, type Picture, type Piece } from '../talk.ts';
  import { baseName, fullDate } from '../words.ts';

  /** Read at once, and how many of those parts stay at the same time. */
  const PAGE = 80;
  const MOST_PARTS = 16;
  /** Read on when this close to the end of what is there. */
  const AHEAD = 1600;
  /** With fewer messages than this there is nothing to find one's way in. */
  const WORTH_A_LIST = 3;
  /** From here on there is room for every fact beside the title. */
  const WIDE = 900;

  interface Part {
    from: number;
    to: number;
    messages: Message[];
  }

  let { projectId, sessionId, message }: { projectId: string; sessionId: string; message: number | null } = $props();
  let parts = $state.raw<Part[]>([]);
  let known = $state.raw<Pick<Transcript, 'conversation' | 'total'> | null>(null);
  let asks = $state.raw<Ask[]>([]);
  let files = $state.raw<ScratchFile[]>([]);
  let error = $state.raw<Error | null>(null);
  let busy = $state(false);
  /** Something was said since, further down. */
  let news = $state(false);
  let here = $state.raw({ first: 0, last: 0, focus: 0 });
  let arrived = $state<number | null>(null);
  let open = $state<'asks' | 'more' | null>(null);
  let looking = $state.raw<{ pictures: Picture[]; at: number } | null>(null);
  let page: HTMLElement | undefined = $state();
  let width = $state(0);
  /** Goes up when the text is replaced, so that an answer that comes late is dropped. */
  let turn = 0;
  /** How long the conversation was when the page last caught up with it. */
  let caughtUp = 0;
  let stuck = false;
  let rows: HTMLElement[] = [];
  let held: { at: number; top: number } | null = null;

  const from = $derived(parts[0]?.from ?? 0);
  const to = $derived(parts.at(-1)?.to ?? 0);
  const total = $derived(known?.total ?? 0);
  const messages = $derived(parts.flatMap((one) => one.messages));
  let before: Piece[] = [];
  const pieces = $derived((before = keepSame(piecesOf(messages, to), before)));
  const conversation = $derived(known?.conversation ?? store.lists?.conversations.find((one) => one.sessionId === sessionId && one.projectId === projectId));
  const running = $derived(known?.conversation.running === true);
  const spoke = $derived(spokeAt(messages));
  const listed = $derived(asks.length >= WORTH_A_LIST);
  const current = $derived(asks.findLastIndex((one) => one.at <= here.focus));
  const file = $derived(fileFinder(files, sessionId));

  /** Records `start` to `end`. */
  const read = (start: number, end: number): Promise<Transcript> => service.transcript(projectId, sessionId, start, end);

  /** Shows the conversation from one message on, with a little of what came before it. */
  async function enter(at: number): Promise<boolean> {
    const mine = ++turn;
    busy = true;
    try {
      const next = await Promise.all([...(at > 0 ? [read(Math.max(0, at - PAGE / 2), at)] : []), read(at, at + PAGE)]);
      if (mine !== turn) return false;
      parts = next;
      known = next.at(-1) ?? null;
      caughtUp = next[0]?.total ?? 0;
      stuck = false;
      await tick();
      return true;
    } catch (caught) {
      if (mine === turn) error = caught as Error;
      return false;
    } finally {
      if (mine === turn) busy = false;
    }
  }

  /** Changes what is above or below without moving what is being read. */
  async function holding(change: () => void): Promise<void> {
    if (!page) return change();
    const seen = page;
    const top = seen.getBoundingClientRect().top;
    const marks = rows.slice(rowAt(0), rowAt(seen.clientHeight) + 1).map((row) => ({ row, top: row.getBoundingClientRect().top }));
    seen.style.overflowAnchor = 'none';
    change();
    await tick();
    const mark = marks.find(({ row }) => row.isConnected);
    if (mark) seen.scrollTop += mark.row.getBoundingClientRect().top - mark.top - (seen.getBoundingClientRect().top - top);
    requestAnimationFrame(() => (seen.style.overflowAnchor = ''));
  }

  async function more(where: 'before' | 'after'): Promise<void> {
    const mine = turn;
    busy = true;
    try {
      const next = await (where === 'before' ? read(Math.max(0, from - PAGE), from) : read(to, to + PAGE));
      if (mine !== turn) return;
      await holding(() => {
        if (where === 'after') known = next;
        parts = where === 'before' ? [next, ...parts] : [...parts, next];
        if (parts.length > MOST_PARTS && farAway(where)) parts = where === 'before' ? parts.slice(0, -1) : parts.slice(1);
      });
      stuck = false;
    } catch (caught) {
      stuck = true;
      store.fail(caught);
    } finally {
      if (mine === turn) busy = false;
    }
    void fill();
  }
  /** Whether the part at the other end is far enough from the screen to be let go. */
  function farAway(where: 'before' | 'after'): boolean {
    const [, second] = parts;
    const row = where === 'before' ? rows.find((one) => Number(one.dataset.at) >= (parts.at(-1)?.from ?? 0)) : rows.findLast((one) => Number(one.dataset.at) < (second?.from ?? 0));
    if (!row || !page) return false;
    const [box, view] = [row.getBoundingClientRect(), page.getBoundingClientRect()];
    return where === 'before' ? box.top > view.bottom + 3 * AHEAD : box.bottom < view.top - 3 * AHEAD;
  }
  /** Reads on by itself while an end of the text is near. */
  function fill(): void {
    if (busy || stuck || !page || !parts.length) return;
    if (from > 0 && page.scrollTop < AHEAD) void more('before');
    else if (to < total && page.scrollHeight - page.scrollTop - page.clientHeight < AHEAD) void more('after');
  }

  /** The first row that reaches below a height of the page. */
  function rowAt(height: number): number {
    const y = (page?.getBoundingClientRect().top ?? 0) + height;
    let [low, high] = [0, Math.max(0, rows.length - 1)];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((rows[middle]?.getBoundingClientRect().bottom ?? 0) > y) high = middle;
      else low = middle + 1;
    }
    return low;
  }
  function placeAt(height: number): number {
    const i = rowAt(height);
    const box = rows[i]?.getBoundingClientRect();
    if (!box || !page) return from;
    const [at, next] = [Number(rows[i]?.dataset.at), Number(rows[i + 1]?.dataset.at ?? to)];
    return at + Math.max(0, Math.min(1, (page.getBoundingClientRect().top + height - box.top) / Math.max(1, box.height))) * (next - at);
  }
  const atEnd = (): boolean => page !== undefined && to >= total && page.scrollHeight - page.scrollTop - page.clientHeight < 40;
  function measure(): void {
    if (!page || !rows.length) return;
    if (held && Math.abs(held.top - page.scrollTop) > 3) held = null;
    const end = atEnd();
    if (end) news = false;
    here = { first: Math.floor(placeAt(0)), last: end ? total : Math.ceil(placeAt(page.clientHeight)), focus: held?.at ?? (end && page.scrollTop > 0 ? total : Number(rows[rowAt(110)]?.dataset.at ?? 0)) };
  }
  let frame = 0;
  function scrolled(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      measure();
      fill();
    });
  }
  $effect(() => {
    void pieces;
    rows = [...(page?.querySelectorAll<HTMLElement>('[data-at]') ?? [])];
    untrack(measure);
  });
  $effect(() => () => cancelAnimationFrame(frame));

  const rowOf = (at: number): HTMLElement | undefined => rows.find((one) => Number(one.dataset.at) === at && !one.dataset.day) ?? rows.findLast((one) => Number(one.dataset.at) <= at);
  /** The keyboard follows into the panel, and back out of it. */
  async function toggle(which: 'asks' | 'more'): Promise<void> {
    open = open === which ? null : which;
    if (!open) return;
    await tick();
    document.querySelector<HTMLElement>('main [data-panel]:is(.open, .menu) :is(input, button)')?.focus();
  }
  function shut(to: string): void {
    const inside = open && document.activeElement?.closest('[data-panel]');
    const back = inside ? document.querySelector<HTMLElement>(to) : null;
    open = null;
    back?.focus({ preventScroll: true });
  }
  /** Brings a message to the top, reading that part first when it is not there yet. */
  async function jump(at: number): Promise<void> {
    shut('main h1');
    if ((at < from || at >= to) && !(await enter(at))) return;
    const row = rowOf(at);
    if (!row || !page) return;
    page.scrollTop += row.getBoundingClientRect().top - page.getBoundingClientRect().top - 16;
    held = { at, top: page.scrollTop };
    arrived = at;
    measure();
    fill();
  }
  async function toStart(): Promise<void> {
    shut('main h1');
    if (from > 0 && !(await enter(0))) return;
    page?.scrollTo(0, 0);
    scrolled();
  }
  async function toEnd(): Promise<void> {
    shut('main h1');
    if (to < total && !(await enter(Math.max(0, total - PAGE / 2)))) return;
    page?.scrollTo(0, page.scrollHeight);
    // Pictures find their height after they are drawn.
    requestAnimationFrame(() => page?.scrollTo(0, page.scrollHeight));
    scrolled();
  }
  /** To the next or the previous thing the person said; first back to the start of the one being read. */
  function step(by: 1 | -1): void {
    const now = asks[current];
    const row = by < 0 && now && now.at >= from ? rowOf(now.at) : undefined;
    const passed = row && page && row.getBoundingClientRect().top < page.getBoundingClientRect().top - 60;
    const next = passed ? now : asks[Math.max(0, current + by)];
    if (next) void jump(next.at);
  }

  function keys(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || store.viewer || store.question || looking) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      shut('main [data-opens][aria-expanded="true"]');
    }
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const by = { n: 1, j: 1, p: -1, k: -1 }[event.key.toLowerCase()];
    if (!by) return;
    event.preventDefault();
    step(by as 1 | -1);
  }
  /** Pressing anywhere else puts the panel away; its own button does that by itself. */
  function pressed(event: PointerEvent): void {
    const target = event.target as Element;
    if (open && !target.closest('[data-panel], [data-opens]')) open = null;
  }

  async function learn(): Promise<void> {
    const [found, left] = await Promise.all([service.asks(projectId, sessionId), service.sessionFiles(projectId, sessionId)]);
    asks = found;
    files = left;
  }
  /** Reads what was said since. Someone at the end stays there; anyone else is told. */
  async function grow(): Promise<void> {
    if (busy || !known) return;
    const mine = turn;
    const now = await read(0, 0);
    if (mine !== turn || busy) return;
    if (now.total === caughtUp) return void (known = now);
    if (now.total < total) return void (await enter(0)); // Written anew.
    void learn().catch(() => undefined);
    const last = parts.at(-1);
    const stays = atEnd();
    const end = to < total ? to : Math.min(now.total, to + 2 * PAGE);
    // Steps that waited may have their answers now, so their parts are read again. The last part grows until it is long.
    const waits = (one: Part): boolean => endsWaiting(one.messages, spoke);
    const grows = (one: Part): boolean => one === last && end > to && (waits(one) || one.to - one.from <= 2 * PAGE);
    const next = await Promise.all(parts.map((one) => (grows(one) ? read(one.from, end) : waits(one) ? read(one.from, one.to) : one)));
    if (end > (next.at(-1)?.to ?? 0)) next.push(await read(to, end));
    if (mine !== turn || busy) return;
    known = now;
    caughtUp = now.total;
    if (next.some((one) => !parts.includes(one))) await holding(() => (parts = next));
    if (stays) page?.scrollTo(0, page.scrollHeight);
    else news = true;
    scrolled();
  }

  $effect(() => {
    untrack(() => {
      void enter(message ?? 0).then((done) => {
        if (!done || message === null || !page) return;
        const row = rowOf(message);
        const range = row && foundIn(row);
        const top = page.getBoundingClientRect().top;
        page.scrollTop += (range ?? row)!.getBoundingClientRect().top - top - (range ? page.clientHeight / 3 : 16);
        held = { at: message, top: page.scrollTop };
        measure();
      }).then(fill);
      void learn().catch(() => undefined);
    });
    return () => void turn++;
  });
  $effect(() => {
    void store.round;
    untrack(() => void grow().catch((caught: Error) => (error = caught)));
  });
  // While Claude works on it, a look every two seconds, or less often where looking takes long.
  $effect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout>;
    const again = async (): Promise<void> => {
      const started = performance.now();
      if (document.visibilityState === 'visible') await grow().catch(() => undefined);
      timer = setTimeout(() => void again(), Math.max(2000, (performance.now() - started) * 50));
    };
    timer = setTimeout(() => void again(), 2000);
    return () => clearTimeout(timer);
  });

  async function save(): Promise<void> {
    await store.attempt(async () => {
      const where = await host.saveAs(`${conversation?.title ?? 'Conversation'}.md`, 'markdown');
      if (!where) return;
      await service.exportConversation(projectId, sessionId, where);
      store.say({ text: 'Conversation saved', detail: baseName(where), action: { label: 'Show', run: () => void store.attempt(() => host.show(where)) } });
    });
  }
  const copy = (): Promise<void> => host.copy(`claude --resume ${sessionId}`).then(() => store.say({ text: 'Command copied', detail: `Run it in ${store.tidy(store.project(projectId)?.folder ?? 'the project folder')} to go on with this conversation.` }));
  const actions = $derived([
    { name: 'Save as Markdown', icon: Save, run: () => void save() },
    { name: 'Back up', icon: Archive, run: () => store.open({ at: 'backup', scope: { kind: 'session', projectId, sessionId } }) },
    { name: 'Show in folder', icon: FolderOpen, run: () => void store.attempt(() => host.show(conversation?.path ?? '')) },
    { name: 'Remove', icon: Trash, run: () => running ? store.fail(new Error('This conversation is open in Claude Code. Close it first.')) : (store.question = { title: 'Remove this conversation?', text: `“${conversation?.title}” and its scratchpad files. You can bring them back under Changes.`, yes: 'Remove conversation', run: () => store.remove(projectId, { session: sessionId }) }) },
  ]);
</script>

<svelte:window onkeydown={keys} onpointerdown={pressed} />

{#if error}
  <Head kind={GONE} title={conversation?.title ?? 'Conversation'} {projectId} /><Failed {error} />
{:else}
  <Head kind={width && width < (running ? WIDE : 560) ? { ...TALK, word: '' } : TALK} title={conversation?.title ?? 'Conversation'} live={running ? 'Open in Claude Code now' : ''} {projectId}>
    {#snippet meta()}
      {#if conversation}
        <span title="Last used {fullDate(conversation.modified)}">{fromTo(conversation.started, conversation.modified)}</span>
        {#if width >= WIDE}<span>{formatBytes(conversation.bytes)}</span>{/if}
        {#if known && asks.length && !(listed && (width >= 700 || width < 560))}<span>{count(asks.length, 'message')} from you</span>{/if}
      {/if}
    {/snippet}
    {#if known}
      {#if listed}<button class="button quiet narrow" data-opens aria-expanded={open === 'asks'} aria-label="Your messages" title="Your messages (N and P go through them)" onclick={() => void toggle('asks')}><Contents size={18} />{asks.length.toLocaleString('en')}</button>{/if}
      <button class="button quiet" onclick={() => void copy()} title="Copy resume command" aria-label="Copy resume command"><Terminal size={18} /><span class="label"><span class="more">Copy resume command</span><span class="less">Resume</span></span></button>
      {#each actions as { name, icon: Icon, run } (name)}<button class="button quiet icon roomy" title={name} aria-label={name} onclick={run}><Icon size={18} /></button>{/each}
      <button class="button quiet icon tight" data-opens aria-expanded={open === 'more'} aria-label="More" title="More" onclick={() => void toggle('more')}><More size={18} /></button>
    {/if}
  </Head>

  <div class={['split', { listed }]} bind:clientWidth={width}>
    {#if known && parts.length}
      <article bind:this={page} onscroll={scrolled} {@attach showFound(store.query)} {@attach readingKeys({ start: () => void toStart(), end: () => void toEnd() })}>
        <div class="column">
          {#if from === 0 && files.length}<div class="left"><Left {files} {projectId} {sessionId} /></div>{/if}
          {#if from > 0}<button class="button other" aria-disabled={busy} onclick={() => busy || void more('before')}>Show earlier messages</button>
          {:else if total > PAGE && !listed}<button class="link other" onclick={() => void toEnd()}>Go to the end</button>{/if}
          {#each pieces as piece (piece.key)}
            <div class={['piece', piece.type, { arrived: arrived === piece.at && piece.type !== 'day' }]} data-at={piece.at} data-day={piece.type === 'day' ? '' : undefined} onanimationend={() => (arrived = null)}>
              <Turn {piece} {projectId} {file} whole={piece.at === message} working={running && piece.at > spoke} onpicture={(pictures, at) => (looking = { pictures, at })} />
            </div>
          {/each}
          {#if to < total}<button class="button other" aria-disabled={busy} onclick={() => busy || void more('after')}>Show later messages</button>{/if}
          {#if !pieces.length}<p class="soft other">Nothing was said in this conversation.</p>{/if}
        </div>
      </article>
      {#if news}<button class="button new" onclick={() => void toEnd()}><Down size={18} />New messages</button>{/if}
      {#if listed}
        <Track {asks} {total} from={here.first} to={here.last} onjump={(at) => void jump(at)} />
        <aside class={{ open: open === 'asks' }} aria-label="Your messages" data-panel>
          <Asks {asks} {current} onjump={(at) => void jump(at)} onstart={() => void toStart()} onend={() => void toEnd()} />
        </aside>
      {/if}
      {#if open === 'more'}
        <div class="menu" data-panel>{#each actions as { name, icon: Icon, run } (name)}<button class="button quiet" onclick={() => { shut('main [data-opens][aria-expanded="true"]'); run(); }}><Icon size={18} />{name}</button>{/each}</div>
      {/if}
    {:else}
      <div class="loading" aria-busy="true">{#each [72, 150, 72, 220] as height, i (i)}<div class="wait" style:height="{height}px"></div>{/each}</div>
    {/if}
  </div>
{/if}
{#if looking}<PictureView pictures={looking.pictures} bind:at={looking.at} onclose={() => (looking = null)} />{/if}

<style>
  .split { position: relative; flex: 1; min-height: 0; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  .listed { grid-template-columns: minmax(0, 1fr) 12px 224px; }
  .listed > :global(.track) { margin: 12px 0; }
  aside { display: flex; flex-direction: column; min-height: 0; margin: 12px 12px 12px 10px; width: 202px; border-radius: 16px; background: var(--surface); overflow: hidden; }
  article { position: relative; min-width: 0; overflow-y: auto; padding: 18px 12px 40px 18px; }
  .column { max-width: calc(70ch + 32px); margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr); }
  .left { padding: 0 16px 14px; }
  .other { justify-self: start; margin: 4px 16px 12px; }

  .piece { padding: 0 16px 14px; min-width: 0; }
  .piece:is(.you, .summary) { padding: 14px 0 18px; }
  .piece.claude { padding-bottom: 3px; }
  .piece.steps { padding-inline: 6px; }
  .piece.day { padding: 22px 16px 4px; }
  .piece:first-child { padding-top: 0; }
  .arrived > :global(*) { border-radius: 8px; animation: arrive 1.2s var(--ease); }
  .arrived > :global(section) { border-radius: 16px 16px 16px 4px; }
  @keyframes arrive { from { background: var(--chosen); box-shadow: 0 0 0 2px var(--accent); } }

  .new { position: absolute; left: 50%; bottom: 16px; translate: -50%; background: var(--accent); color: var(--on-accent); box-shadow: var(--float); animation: up 0.28s var(--ease); }
  .listed .new { left: calc(50% - 113px); }
  .new:hover:not(:disabled) { background: var(--accent-hover); }
  @keyframes up { from { transform: translateY(12px); opacity: 0.3; } }
  .menu { position: absolute; z-index: 2; top: 8px; right: 12px; display: grid; padding: 4px; border-radius: 8px; background: var(--raised); box-shadow: var(--float); }
  .menu .button { justify-content: flex-start; }
  .menu .button:hover { background: var(--hover); }
  .loading { padding: 18px 40px; display: grid; gap: 18px; align-content: start; }

  @container (min-width: 1000px) { .listed { grid-template-columns: minmax(0, 1fr) 12px 282px; } aside { width: 260px; } .listed .new { left: calc(50% - 147px); } }
  .narrow, .tight, .less { display: none; }
  @container (max-width: 900px) { .more { display: none; } .less { display: inline; } }
  @container (max-width: 700px) {
    .narrow { display: inline-flex; }
    .listed { grid-template-columns: minmax(0, 1fr) 12px 8px; }
    .listed .new { left: 50%; }
    aside { display: none; }
    aside.open { display: flex; position: absolute; z-index: 2; top: 0; right: 24px; bottom: 0; width: min(320px, calc(100% - 48px)); margin: 8px 0; box-shadow: var(--float); animation: aside 0.24s var(--ease); }
    @keyframes aside { from { transform: translateX(16px); opacity: 0.3; } }
  }
  @container (max-width: 560px) {
    .tight { display: inline-flex; }
    .roomy { display: none; }
    article { padding: 14px 10px 32px 10px; }
  }
</style>
