import { tick, untrack } from 'svelte';
import { between } from './justify.ts';

/** Rows are drawn this far outside of what is seen. */
const MARGIN = 700;
const STEP = 160;
const PAUSE = 700;

/** Where someone was in a list, kept while Sienna runs. */
export class Spot {
  /** The row at the top edge, and how far it had gone. */
  key = '';
  offset = 0;
  /** The row or picture last used. */
  used = $state('');
  /** All of that row was in sight, and it has to stay so. */
  near = false;
  /** A row to go to, as soon as the list has it. */
  sought = '';
}
const spots = new Map<string, Spot>();
export function spotOf(id: string): Spot {
  const spot = spots.get(id) ?? new Spot();
  spots.set(id, spot);
  return spot;
}

export interface LongRow {
  key: string;
  height: number;
  /** What the keyboard can stand on in this row; each element carries its own as `data-row`. */
  stops: string[];
  /** To jump to by typing. */
  text?: string;
}
interface Source<R> {
  rows: R[];
  spot: Spot;
  /** Where the Tab key arrives when nothing was used yet. */
  first?: string;
}

/** A list of any length, of which only the rows near the window are in the page. It is one tab stop. */
export class Long<R extends LongRow> {
  width = $state(0);
  #height = $state(0);
  #top = $state(0);
  #node = $state.raw<HTMLElement | null>(null);
  #source: () => Source<R>;
  #last: Spot | null = null;
  #typed = '';
  #typing = 0;
  /** Before the rows changed: whether the keyboard was on one of them, and which there were. */
  #held = false;
  #before: string[] = [];

  #now = $derived.by(() => this.#source());
  #tops = $derived.by(() => {
    let sum = 0;
    return [0, ...this.#now.rows.map((one) => (sum += one.height))];
  });
  #stops = $derived(this.#now.rows.flatMap((one) => one.stops));
  #rowOf = $derived(new Map(this.#now.rows.flatMap((one, i) => [one.key, ...one.stops].map((key) => [key, i] as const))));
  total = $derived(this.#tops.at(-1) ?? 0);
  /** The one stop for the Tab key. */
  stop = $derived.by(() => {
    const { spot, first } = this.#now;
    return this.#rowOf.has(spot.used) ? spot.used : first !== undefined && this.#rowOf.has(first) ? first : (this.#stops[0] ?? '');
  });
  /** The rows in sight and near it: from this one up to, but not with, that one. */
  span = $derived.by(() => (this.#now.rows.length ? between(this.#tops, this.#top - MARGIN, this.#top + this.#height + STEP + MARGIN) : ([0, 0] as const)));
  /** The rows to draw, each with its place. */
  drawn = $derived.by(() => {
    const { rows } = this.#now;
    if (!rows.length) return [];
    const [from, to] = this.span;
    const list = rows.slice(from, to).map((row, i) => ({ row, index: from + i, top: this.#tops[from + i] ?? 0 }));
    // The row with the keyboard stays, or the keyboard would lose its place.
    const held = this.#rowOf.get(this.stop) ?? -1;
    const row = held < from || held >= to ? rows[held] : undefined;
    if (row) list.splice(held < from ? 0 : list.length, 0, { row, index: held, top: this.#tops[held] ?? 0 });
    return list;
  });

  constructor(source: () => Source<R>) {
    this.#source = source;
    $effect.pre(() => {
      void this.#now;
      this.#held = this.#node?.contains(document.activeElement) ?? false;
    });
    // Whatever changes, what is at the top edge stays there, and the row used last in sight if it was.
    $effect(() => {
      const { spot, rows } = this.#now;
      void this.#height;
      const [node, tops, rowOf] = [this.#node, this.#tops, this.#rowOf];
      if (!node || !rows.length) return;
      let over = false;
      untrack(() => {
        const row = spot.key ? rowOf.get(spot.key) : undefined;
        const fresh = spot !== this.#last;
        const to = row !== undefined ? (tops[row] ?? 0) + spot.offset : spot.key && !fresh ? node.scrollTop : 0;
        const settle = (): void => {
          this.#last = spot;
          this.#read();
          this.#settle(fresh);
        };
        if (Math.abs(node.scrollTop - to) > 1) node.scrollTop = to;
        if (!fresh || Math.abs(node.scrollTop - to) <= 1) return settle();
        // New in the page, it is not as high yet as its rows ask for, and can't be scrolled that far.
        void tick().then(() => {
          if (over) return;
          node.scrollTop = to;
          settle();
        });
      });
      return () => (over = true);
    });
  }

  /** For the element that scrolls. */
  watch = (node: HTMLElement): (() => void) => {
    const measure = (): void => {
      const { paddingLeft, paddingRight } = getComputedStyle(node);
      this.width = Math.floor(node.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
      this.#height = node.clientHeight;
    };
    const read = (): void => untrack(() => {
      this.#read();
      this.#look();
    });
    const watch = new ResizeObserver(measure);
    measure();
    this.#node = node;
    watch.observe(node);
    node.addEventListener('scroll', read, { passive: true });
    return () => {
      watch.disconnect();
      node.removeEventListener('scroll', read);
      this.#node = null;
      this.#last = null;
    };
  };

  #read(): void {
    const { rows, spot } = this.#now;
    if (!this.#node || !rows.length || spot !== this.#last) return;
    const { scrollTop } = this.#node;
    this.#top = Math.floor(scrollTop / STEP) * STEP;
    // Only a person who scrolls gets something else to hold on to, not rows that fall into place.
    const held = this.#rowOf.get(spot.key);
    if (scrollTop >= 1 && held !== undefined && Math.abs(scrollTop - (this.#tops[held] ?? 0) - spot.offset) <= 1) return;
    let [row] = between(this.#tops, scrollTop, scrollTop);
    // What is mostly above the edge is not what someone looks at. Should that row get lower, all the others would move.
    const [top = 0, bottom = 0] = [this.#tops[row], this.#tops[row + 1]];
    if (row + 1 < rows.length && scrollTop - top > (bottom - top) / 2) row++;
    const one = scrollTop < 1 ? undefined : rows[row];
    // In rows of another length, the picture that was at the top stays the one to hold on to.
    if (!one || !one.stops.includes(spot.key)) spot.key = one ? (one.stops[0] ?? one.key) : '';
    spot.offset = one ? scrollTop - (this.#tops[row] ?? 0) : 0;
  }
  #look(): void {
    const { spot } = this.#now;
    const row = this.#rowOf.get(spot.used);
    if (!this.#node || spot !== this.#last) return;
    const { scrollTop } = this.#node;
    // By the height of before: when the list has just got lower, the row comes into sight again.
    spot.near = row !== undefined && (this.#tops[row] ?? 0) > scrollTop - 1 && (this.#tops[row + 1] ?? 0) < scrollTop + this.#height + 1;
  }
  #settle(fresh: boolean): void {
    const { spot } = this.#now;
    // Its row is gone from the disk: the next one takes its place.
    const at = fresh || this.has(spot.used) ? -1 : this.#before.indexOf(spot.used);
    if (at >= 0) spot.used = this.#before.slice(at).find((one) => this.has(one)) ?? this.#before.slice(0, at).findLast((one) => this.has(one)) ?? '';
    this.#before = this.#stops;
    const found = this.has(spot.sought);
    if (found) [spot.used, spot.near, spot.sought] = [spot.sought, true, ''];
    if (spot.near) this.reveal(spot.used);
    // A row that is taken away, or moved because its file was written again, loses the keyboard.
    if (found || fresh || (this.#held && document.activeElement === document.body)) this.#take();
  }
  /** Takes the keyboard when what had it is gone. */
  #take(): void {
    void tick().then(() => {
      const { activeElement: held } = document;
      if (held && held !== document.body && !this.#node?.contains(held)) return;
      if (!document.querySelector('dialog[open]')) this.#focus(this.stop);
    });
  }
  #focus(key: string): void {
    this.#node?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  has(key: string): boolean {
    return this.#rowOf.has(key);
  }
  /** Scrolls no further than it takes to see all of it. */
  reveal(key: string): void {
    const row = this.#rowOf.get(key);
    if (row === undefined || !this.#node) return;
    const [top, bottom, seen] = [this.#tops[row] ?? 0, this.#tops[row + 1] ?? 0, this.#node.clientHeight];
    if (top < this.#node.scrollTop) this.#node.scrollTop = row === 0 ? 0 : top - 8;
    else if (bottom > this.#node.scrollTop + seen) this.#node.scrollTop = bottom - seen + 8;
    this.#read();
  }
  /** With the first and the last one comes what stands above and below them: no key leads there. */
  #edge(key: string): void {
    const [node, row] = [this.#node, this.#rowOf.get(key)];
    if (!node || row === undefined) return;
    const [top, bottom] = [this.#tops[row] ?? 0, this.#tops[row + 1] ?? 0];
    if (key === this.#stops[0] && bottom <= node.clientHeight) node.scrollTop = 0;
    else if (key === this.#stops.at(-1)) node.scrollTop = Math.max(node.scrollTop, Math.min(node.scrollHeight - node.clientHeight, top - 8));
    this.#read();
  }
  /** What is open beside it comes into sight, now or when the list is there. */
  seek(key: string): void {
    untrack(() => {
      this.#now.spot.sought = key;
      if (this.#now.spot === this.#last) this.#settle(false);
    });
  }
  /** What was beside it is closed: the row used last is in sight as before, and has the keyboard. */
  back(): void {
    untrack(() => {
      if (this.#now.spot === this.#last) this.#settle(true);
    });
  }
  /** Puts the keyboard there. */
  async go(key: string): Promise<void> {
    [this.#now.spot.used, this.#now.spot.sought] = [key, ''];
    this.reveal(key);
    this.#edge(key);
    await tick();
    this.#focus(key);
    // In a low window the page around the list scrolls too. Only a key may move it, not a new look at the disk.
    if (this.#node?.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: 'nearest' });
  }
  used(event: FocusEvent): void {
    this.mark((event.target as HTMLElement).dataset.row ?? '');
    untrack(() => this.#look());
  }
  /** The keyboard will be there when it comes to the list. */
  mark(key: string): void {
    untrack(() => {
      if (this.has(key)) this.#now.spot.used = key;
    });
  }

  /** Where a key leads: arrows, Home, End, a page, or the letters of a name. Null when it is not for the list. */
  next(event: KeyboardEvent): string | null {
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    const at = this.#stops.indexOf(this.stop);
    const page = Math.max(1, Math.floor(this.#height / (this.#now.rows[0]?.height || 44)) - 1);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: Infinity, PageDown: at + page, PageUp: at - page }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      return event.key === 'ArrowUp' && at <= 0 ? null : (this.#stops[Math.max(0, Math.min(to, this.#stops.length - 1))] ?? null);
    }
    return this.#type(event);
  }
  #type(event: KeyboardEvent): string | null {
    const typing = event.timeStamp - this.#typing < PAUSE;
    if (event.key.length !== 1 || event.key === '/' || (event.key === ' ' && !typing)) return null;
    event.preventDefault();
    this.#typing = event.timeStamp;
    const letter = event.key.toLowerCase();
    this.#typed = typing ? this.#typed + letter : letter;
    const { rows } = this.#now;
    const from = this.#rowOf.get(this.stop) ?? 0;
    // The same letter again goes on to the next name that starts with it.
    const word = [...this.#typed].every((one) => one === letter) ? letter : this.#typed;
    const start = word.length > 1 ? from : from + 1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[(start + i) % rows.length];
      if (row?.text?.toLowerCase().startsWith(word)) return row.stops[0] ?? null;
    }
    return null;
  }
}
