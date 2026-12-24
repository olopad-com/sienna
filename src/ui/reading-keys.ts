import { tick } from 'svelte';

/** Puts the keyboard in the page that is open, once it is there. `free`: only if it is nowhere else by then. */
export async function read(free = false): Promise<void> {
  await tick();
  for (let i = 0; i < 60; i++) {
    const title = document.querySelector<HTMLElement>('main h1');
    if (title) {
      if (free && document.activeElement !== document.body) return;
      title.tabIndex = -1;
      return title.focus();
    }
    await new Promise(requestAnimationFrame);
  }
}

/** After a page was opened with Enter its title has the focus. The keys for reading then move the text below it. `ends` is for text of which only a part is there. */
export const readingKeys = (ends?: { start: () => void; end: () => void }) => (page: HTMLElement): (() => void) => {
  const keys = (event: KeyboardEvent): void => {
    const from = event.target as HTMLElement;
    // Under a table lies its text, hidden.
    if (event.defaultPrevented || !page.checkVisibility({ visibilityProperty: true }) || event.ctrlKey || event.metaKey || event.altKey || !(from === document.body || from === page || from.tagName === 'H1')) return;
    // In a low window the page around the text scrolls, and not the text.
    const box = page.scrollHeight > page.clientHeight ? page : (page.closest('main') ?? page);
    const screen = box.clientHeight - 48;
    if (ends && event.key === 'Home') ends.start();
    else if (ends && event.key === 'End') ends.end();
    else {
      const by = { ArrowDown: 56, ArrowUp: -56, PageDown: screen, PageUp: -screen, ' ': event.shiftKey ? -screen : screen, Home: -box.scrollHeight, End: box.scrollHeight }[event.key];
      if (by === undefined) return;
      box.scrollBy(0, by);
    }
    if (box === page) page.scrollIntoView({ block: 'nearest' });
    event.preventDefault();
  };
  window.addEventListener('keydown', keys);
  return () => window.removeEventListener('keydown', keys);
};
