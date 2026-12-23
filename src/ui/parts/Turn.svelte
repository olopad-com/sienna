<script lang="ts">
  import Stop from '@lucide/svelte/icons/circle-stop';
  import Before from '@lucide/svelte/icons/scroll-text';
  import type { ScratchFile } from '../../core/types.ts';
  import { count } from '../../shared/format.ts';
  import { clock, dayName, type Picture, type Piece } from '../talk.ts';
  import { grounds } from '../thumbs.ts';
  import { fullDate } from '../words.ts';
  import Markdown from './Markdown.svelte';
  import Steps from './Steps.svelte';

  /** One piece of a conversation. What the person wrote stands out: it is where a long one is entered again. */
  let { piece, projectId, file, whole = false, working = false, onpicture }: {
    piece: Piece;
    projectId: string;
    file: (path: string) => ScratchFile | null;
    /** Shown in full from the start, as when a search led here. */
    whole?: boolean;
    working?: boolean;
    onpicture: (pictures: Picture[], at: number) => void;
  } = $props();
  const LONG = 1400;
  const LINES = 18;
  const lines = $derived('text' in piece ? piece.text.split('\n').length : 0);
  const long = $derived('text' in piece && (piece.type === 'you' || piece.type === 'summary') && (lines > LINES || piece.text.length > LONG));
  let chosen = $state<boolean | null>(null);
  const folded = $derived(long && !(chosen ?? whole));
</script>

{#snippet pictures(list: Picture[])}
  <div class="pictures" {@attach grounds}>
    {#each list as one, i (i)}<button onclick={() => onpicture(list, i)} aria-label="Open the picture{list.length > 1 ? ` ${i + 1} of ${list.length}` : ''}"><img src="data:{one.media};base64,{one.data}" alt="" /></button>{/each}
  </div>
{/snippet}

{#if piece.type === 'day'}
  <h2 class="day">{dayName(piece.time)}</h2>
{:else if piece.type === 'you' || piece.type === 'summary'}
  <section class={[piece.type, { 'k-you': piece.type === 'you' }]}>
    <h3>{#if piece.type === 'you'}<span class="tone">You</span>{:else}<Before size={18} />Summary of what came before{/if}{#if piece.time}<time title={fullDate(piece.time)}>{clock(piece.time)}</time>{/if}</h3>
    {#if piece.text}<div class={{ folded }}><Markdown text={piece.text} breaks={piece.type === 'you'} {file} /></div>{/if}
    {#if long}<button class="button quiet all" aria-expanded={!folded} onclick={() => (chosen = folded)}>{folded ? `Show all of it${lines > LINES ? `, ${count(lines, 'line')}` : ''}` : 'Show less'}</button>{/if}
    {#if piece.pictures.length}{@render pictures(piece.pictures)}{/if}
  </section>
{:else if piece.type === 'stop'}
  <p class="stop"><Stop size={16} />You stopped Claude here{#if piece.time}<time title={fullDate(piece.time)}>{clock(piece.time)}</time>{/if}</p>
{:else if piece.type === 'claude'}
  <h3 class="claude">Claude{#if piece.time}<time title={fullDate(piece.time)}>{clock(piece.time)}</time>{/if}</h3>
{:else if piece.type === 'text'}
  <Markdown text={piece.text} {file} />
{:else if piece.type === 'steps'}
  <Steps steps={piece.steps} {projectId} {file} {working} />
{:else}
  {@render pictures(piece.pictures)}
{/if}

<style>
  h3 { display: flex; align-items: baseline; gap: 10px; font-size: 15px; font-weight: 600; letter-spacing: 0; line-height: 24px; }
  time { color: var(--muted); font-size: 14px; font-weight: 400; }
  .day { display: flex; align-items: center; gap: 14px; font-size: 14px; font-weight: 600; letter-spacing: 0; color: var(--soft); }
  .day::after { content: ''; flex: 1; height: 1px; background: var(--hover); }
  .stop { display: flex; align-items: center; gap: 8px; color: var(--soft); font-size: 14px; }
  section { padding: 12px 16px 14px; border-radius: 16px; min-width: 0; }
  .you { background: var(--wash); border-bottom-left-radius: 4px; }
  .you :global(.prose) { color: var(--ink); }
  .summary { background: var(--surface); }
  .summary h3 { align-items: center; color: var(--soft); margin-bottom: 6px; }
  .summary :global(.prose) { font-size: 15px; color: var(--soft); }
  .folded { max-height: 156px; overflow: hidden; }
  .summary .folded { max-height: 72px; }
  .all { margin: 6px 0 -4px -10px; min-height: 32px; color: var(--accent); }
  .pictures { display: flex; flex-wrap: wrap; gap: 8px; }
  .pictures button { border-radius: 8px; background: var(--well); max-width: min(100%, 420px); }
  .pictures button:hover { box-shadow: 0 0 0 2px var(--rule); }
  .pictures img { display: block; max-width: 100%; max-height: 260px; border-radius: 8px; background: var(--under, none); }
  section .pictures { margin-top: 10px; }
</style>
