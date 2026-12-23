<script lang="ts" module>
  import type { Icon, Tone } from '../kinds.ts';

  export interface Chip<T> {
    id: T;
    word: string;
    icon: Icon;
    tone?: Tone;
    files: number;
  }
</script>

<script lang="ts" generics="T extends string">
  /** Which sorts of files to show, one of them pressed. Without the room for all words, only the pressed one says its own. */
  let { label, chips, pressed, beside, press }: { label: string; chips: Chip<T>[]; pressed: T; beside: boolean; press: (id: T) => void } = $props();

  let room = $state(0);
  const wordy = $derived(chips.reduce((sum, { word, files }) => sum + word.length * 8 + files.toLocaleString('en').length * 8 + 58, 0) < room);
</script>

<div class={['chips', { beside }]} role="group" aria-label={label} bind:clientWidth={room}>
  {#each chips as { id, word, icon: Icon, tone, files } (id)}
    <button class={['chip', tone && 'k-' + tone]} aria-pressed={pressed === id} title={word} onclick={() => press(id)}><Icon size={16} /><span class={wordy || (pressed === id && !beside) ? null : 'hidden'}>{word}</span><span class="n">{files.toLocaleString('en')}</span></button>
  {/each}
</div>

<style>
  .chips { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 2px; }
  .chip { position: relative; display: inline-flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 11px; border-radius: 8px; color: var(--soft); font-weight: 600; white-space: nowrap; }
  .chip :global(svg) { color: var(--tone, var(--soft)); }
  .chip:hover { background: var(--raised); color: var(--ink); }
  .chip[aria-pressed='true'] { background: var(--chosen); color: var(--ink); }
  .chip:focus-visible { outline-offset: -2px; }
  .n { font-size: 14px; font-weight: 400; color: var(--muted); }
  .chip[aria-pressed='true'] .n { color: var(--chosen-soft); }
  .beside .chip { padding: 0 8px; gap: 6px; min-height: 32px; }
  @container (max-width: 620px) { .chip { padding: 0 8px; } }
</style>
