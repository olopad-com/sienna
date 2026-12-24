/**
 * The second press of a double click counts only for what the first one was on.
 * A folder opens at the first press, and what is in its place by the second was
 * never meant: another file, a button that comes back, the backdrop of a question.
 * Pressing the same button several times, however fast, counts every time.
 */
export function onlyWhatWasMeant(page: Window): void {
  let last: EventTarget | null = null;
  let stray = false;
  const drop = (event: Event): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  page.addEventListener('click', (event) => {
    if (!event.detail) return; // From the keyboard, or passed on by a label.
    const on = event.target;
    const now = (on instanceof Element && on.closest('label, button, a, summary')) || on;
    stray = event.detail > 1 && last !== null && now !== last;
    last = now;
    if (stray) drop(event);
  }, { capture: true });
  page.addEventListener('dblclick', (event) => stray && drop(event), { capture: true });
  // On a Mac the first press on a window in the background only brings that to the front. The page hears of the second one alone.
  page.addEventListener('focus', () => (last = null));
}
