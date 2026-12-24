/**
 * The second press of a double click counts only for what the first one was on.
 * A folder opens at the first press, and what is in its place by the second was
 * never meant: another file, a button that comes back, the backdrop of a question,
 * a word in the text that was opened. Pressing the same button several times,
 * however fast, counts every time, also where each page brings a new one of it:
 * `data-again` says that they are the same. All that is no button is one thing,
 * so a double click on a word chooses it.
 */
export function onlyWhatWasMeant(page: Window): void {
  /** The last press that counted, if any: its button, or null where there was none, and what was pressed. */
  let last: { button: Element | string | null; on: EventTarget | null } | null = null;
  let stray = false;
  const buttonOf = ({ target }: Event): Element | string | null => {
    const button = target instanceof Element ? target.closest<HTMLElement>('label, button, a, summary') : null;
    return button?.dataset.again ?? button;
  };
  const isStray = (event: MouseEvent): boolean => {
    if (event.detail < 2 || !last || buttonOf(event) === last.button) return false;
    // Who only just missed a button means it with the next press. Unless what was pressed is gone, such as the backdrop of a question.
    return last.button !== null || !(last.on instanceof Element && last.on.checkVisibility());
  };
  const drop = (event: Event): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // Words are chosen, and the keyboard is moved, before there is a click.
  page.addEventListener('mousedown', (event) => isStray(event) && drop(event), { capture: true });
  page.addEventListener('click', (event) => {
    if (!event.detail) return; // From the keyboard.
    stray = isStray(event);
    if (stray) drop(event);
    else last = { button: buttonOf(event), on: event.target };
  }, { capture: true });
  page.addEventListener('dblclick', (event) => stray && drop(event), { capture: true });
  // On a Mac the first press on a window in the background only brings that to the front. The page hears of the second one alone.
  page.addEventListener('focus', () => (last = null));
}
