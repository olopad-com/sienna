/**
 * Closes a modal on a backdrop click only when the press and the release were
 * both on the backdrop. `click` alone also fires after a drag that starts in
 * the dialog and ends outside it, because it lands on their common ancestor.
 * Every modal uses this, as `{@attach backdropDismiss(close)}`.
 */
export const backdropDismiss = (close: () => void) => (backdrop: HTMLElement): (() => void) => {
  let pressed = false;
  let released = false;
  const isBackdrop = (event: Event): boolean => event.target === backdrop;
  const down = (event: Event): void => {
    pressed = isBackdrop(event);
    released = false;
  };
  const up = (event: Event): void => {
    released = pressed && isBackdrop(event);
  };
  const click = (event: Event): void => {
    const ok = pressed && released && isBackdrop(event);
    pressed = released = false;
    if (ok) close();
  };
  backdrop.addEventListener('pointerdown', down);
  backdrop.addEventListener('pointerup', up);
  backdrop.addEventListener('click', click);
  return () => {
    backdrop.removeEventListener('pointerdown', down);
    backdrop.removeEventListener('pointerup', up);
    backdrop.removeEventListener('click', click);
  };
};
