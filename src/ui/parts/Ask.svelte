<script lang="ts">
  import { backdropDismiss } from '../backdrop-dismiss.ts';
  import { read } from '../reading-keys.ts';
  import { store, type Question } from '../store.svelte.ts';

  let { question }: { question: Question } = $props();
  let working = $state(false);
  const close = (): void => {
    if (!working) store.question = null;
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
    working = true;
    await store.attempt(question.run);
    working = false;
    close();
  }
</script>

<dialog aria-labelledby="ask-title" {@attach show} {@attach backdropDismiss(close)} oncancel={(event) => { event.preventDefault(); close(); }}>
  <div>
    <h2 id="ask-title">{question.title}</h2>
    <p class="soft">{question.text}</p>
    <footer>
      <button class="button on-raised" onclick={close} disabled={working}>Cancel</button>
      <button class="button danger" onclick={go} disabled={working}>{question.yes}</button>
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
