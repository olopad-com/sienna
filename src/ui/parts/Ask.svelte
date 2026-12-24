<script lang="ts">
  import { backdropDismiss } from '../backdrop-dismiss.ts';
  import { read } from '../reading-keys.ts';
  import { store, type Question } from '../store.svelte.ts';
  import Progress from './Progress.svelte';

  let { question }: { question: Question } = $props();
  let working = $state(false);
  const close = (): void => {
    if (working) return;
    const { refuse } = question; // Gone with the question.
    store.question = null;
    refuse?.();
  };
  /** The keyboard goes back to where it was, or to the title of the page that is open now. */
  const show = (dialog: HTMLDialogElement): (() => void) => {
    const before = document.activeElement;
    dialog.showModal();
    return () => {
      if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
      else void read();
    };
  };

  async function go(): Promise<void> {
    const { doing, run } = question;
    const mine = question;
    working = true;
    await (doing ? store.work(doing, run) : store.attempt(run));
    // By now, the window may be asking something else.
    if (store.question === mine) store.question = null;
  }
</script>

<dialog aria-labelledby="ask-title" {@attach show} {@attach backdropDismiss(close)} oncancel={(event) => { event.preventDefault(); close(); }}>
  <div>
    <h2 id="ask-title">{question.title}</h2>
    <p class="soft">{question.text}</p>
    <footer>
      {#if working && question.doing}<Progress />{/if}
      <button class="button on-raised" onclick={close} disabled={working}>{question.no ?? 'Cancel'}</button>
      <button class={['button', question.no ? 'on-raised' : 'danger']} onclick={go} disabled={working}>{question.yes}</button>
    </footer>
  </div>
</dialog>

<style>
  dialog { margin: auto; border: 0; padding: 0; width: min(440px, calc(100vw - 48px)); border-radius: 16px; background: var(--raised); color: var(--ink); box-shadow: var(--float); animation: rise 0.28s var(--ease); }
  dialog::backdrop { background: rgb(4 5 7 / 0.72); }
  div { padding: 24px; display: grid; gap: 10px; }
  h2 { font-size: 18px; }
  footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 12px; }
  @keyframes rise { from { transform: translateY(10px); opacity: 0.4; } }
</style>
