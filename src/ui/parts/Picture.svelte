<script lang="ts">
  import Left from '@lucide/svelte/icons/chevron-left';
  import Right from '@lucide/svelte/icons/chevron-right';
  import X from '@lucide/svelte/icons/x';
  import { backdropDismiss } from '../backdrop-dismiss.ts';
  import type { Picture } from '../talk.ts';
  import { grounds } from '../thumbs.ts';

  /** Pictures inside a message, over the whole window. They are part of the conversation, not files. */
  let { pictures, at, onclose }: { pictures: Picture[]; at: number; onclose: () => void } = $props();
  const picture = $derived(pictures[at]);
  const show = (dialog: HTMLDialogElement): (() => void) => {
    const before = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => before?.focus({ preventScroll: true });
  };
  const go = (by: number): void => void (at = Math.max(0, Math.min(pictures.length - 1, at + by)));
  function keys(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') go(-1);
    else if (event.key === 'ArrowRight') go(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- At the last picture, the button that had the keyboard is switched off. -->
<svelte:window onkeydown={(event) => event.target === document.body && keys(event)} />
<dialog aria-label="Picture from the conversation" {@attach show} {@attach grounds} {@attach backdropDismiss(onclose)} oncancel={(event) => { event.preventDefault(); onclose(); }} onkeydown={keys}>
  {#if picture}<img src="data:{picture.media};base64,{picture.data}" alt="From the conversation" />{/if}
  <button class="button icon close" aria-label="Close" title="Close (Escape)" onclick={onclose}><X size={18} /></button>
  {#if pictures.length > 1}
    <div class="more">
      <button class="button quiet icon" aria-label="Previous picture" disabled={at === 0} onclick={() => go(-1)}><Left size={18} /></button>
      <span class="small">{at + 1} of {pictures.length}</span>
      <button class="button quiet icon" aria-label="Next picture" disabled={at === pictures.length - 1} onclick={() => go(1)}><Right size={18} /></button>
    </div>
  {/if}
</dialog>

<style>
  dialog { width: 100vw; height: 100vh; max-width: none; max-height: none; padding: 64px 40px; border: 0; background: color-mix(in srgb, var(--ground) 94%, transparent); color: var(--ink); display: grid; place-items: center; overflow: hidden; }
  dialog::backdrop { background: none; }
  img { max-width: 100%; max-height: 100%; min-height: 0; object-fit: contain; border-radius: 8px; background: var(--under, none); }
  /* It lies over the header, which moves the window wherever nothing says otherwise. */
  .close { position: absolute; top: 14px; right: calc(var(--window-buttons) + 16px); -webkit-app-region: no-drag; }
  .more { position: absolute; bottom: 14px; left: 50%; translate: -50%; display: flex; align-items: center; gap: 8px; padding: 2px; border-radius: 8px; background: var(--raised); }
</style>
