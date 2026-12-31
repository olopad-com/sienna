/**
 * One text file, open: which part of it is loaded, what is added to it while
 * it is on screen, and where the person is in it. The editor shows; this decides.
 */
import { Compartment, EditorSelection, EditorState, type ChangeDesc, type ChangeSpec, type Extension, type StateEffect } from '@codemirror/state';
import { EditorView, type ViewUpdate } from '@codemirror/view';
import type { ScratchFile, TextPart } from '../../core/types.ts';
import { extensionOf, sortOf } from '../../shared/sorts.ts';
import { service } from '../api.svelte.ts';
import { languageOf, loadLanguage } from '../languages.ts';
import { readingKeys } from '../reading-keys.ts';
import { refOf } from '../store.svelte.ts';
import { Terminal, type Printed } from '../terminal.ts';
import { addFresh, addMarks, editorExtensions, fadeFresh, linesOf, mendMeasuring, PRESSED, setBefore, setFound, setHere, setWaiting } from './editor.ts';
import { findIn, firstFrom, MOST_FOUND, patternOf } from './find.ts';
import { looksLikeLog, problemsIn } from './levels.ts';
import { prettyJson, prettyLines } from './pretty.ts';
import { breaksIn, Stretch } from './stretch.ts';

/** How often a file that is on screen is looked at again. */
const POLL = 500;
/** The editor holds no more of a file than this. */
const MOST = 24 << 20;
/** So much more has come at once that only the end of it is worth loading. */
const FLOOD = 8 << 20;
/** Colouring code takes time with its length, and with the length of its lines. */
const LONGEST_CODE = 3_000_000;
const LONGEST_CODE_LINE = 20_000;
/** How long something stays new. */
const FRESH = 2600;
const LIVE = 90_000;
const LOOK_BACK = 20;

type Side = 'start' | 'end';
export type Problem = 'error' | 'warn';

/** Text that no program printed for a terminal: only its line ends are made alike. */
class Plain implements Pick<Terminal, 'read'> {
  #held = '';
  read(chunk: string): Printed {
    const raw = this.#held + chunk;
    this.#held = raw.endsWith('\r') ? '\r' : '';
    return { drop: 0, text: raw.slice(0, raw.length - this.#held.length).replace(/\r\n?/g, '\n'), marks: [] };
  }
}
const remembered = (name: string, first: boolean): boolean => ({ on: true, off: false })[localStorage.getItem(`reader.${name}`) ?? ''] ?? first;
const remember = (name: string, on: boolean): void => localStorage.setItem(`reader.${name}`, on ? 'on' : 'off');

export class Reading {
  readonly host = document.createElement('div');
  readonly view: EditorView;
  readonly file: ScratchFile;
  /** Opens at its end and goes on from there. */
  readonly #log: boolean;
  readonly #code: boolean;

  phase = $state<'opening' | 'open' | 'other'>('opening');
  failed = $state.raw<Error | null>(null);
  gone = $state(false);
  /** When it was written anew, for a moment. */
  anew = $state(false);
  /** Bytes of the file that are loaded, and all of them. */
  from = $state(0);
  to = $state(0);
  size = $state(0);
  modified = $state(0);
  /** Lines of the file before the loaded ones, and how many there are here. */
  before = $state(0);
  shown = $state(0);
  following = $state(false);
  paused = $state.raw<{ at: number; why: string } | null>(null);
  /** Lines that came since. */
  added = $state(0);
  /** The newest lines, to keep an eye on while reading further up. */
  last = $state.raw<string[]>([]);
  errors = $state.raw<number[]>([]);
  warnings = $state.raw<number[]>([]);
  query = $state('');
  places = $state.raw<number[]>([]);
  now = $state<number | null>(null);
  wrap = $state(true);
  /** Null when the text is not JSON on a few long lines. */
  pretty = $state<boolean | null>(null);
  chosen = $state(false);
  /** Goes up when something in the editor moved. */
  moved = $state(0);
  /** Goes up with every change of the text. */
  version = $state(0);
  /** Looking through the parts of a big file that are not loaded: how much is done. */
  looking = $state<number | null>(null);
  tick = $state(Date.now());

  whole = $derived(this.from === 0 && this.to >= this.size - 3);
  atEnd = $derived(this.to >= this.size - 3);
  live = $derived(!this.gone && this.modified > this.tick - LIVE);
  /** Worth offering to follow: a log, or whatever else grew while it was open. */
  tails = $derived.by(() => this.#log || this.grown);
  grown = $state(false);
  lines = $derived(this.atEnd && this.phase === 'open' && this.pretty !== true ? this.before + this.shown : null);

  #part: TextPart | null = null;
  #stretch = Stretch.of(0, 0, '');
  #printer: Pick<Terminal, 'read'> = new Plain();
  #printed = false;
  #levels = false;
  /** Goes up when everything is read again, so that an answer to an older question is let go. */
  #turn = 0;
  #busy = false;
  #emptied = false;
  #base = 0;
  #batch = 0;
  #top = 0;
  /** Scrolling that a jump caused says nothing about what the person wants. */
  #jumped = 0;
  #spot = -1;
  #length = 0;
  #polls = 0;
  #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #lineLook = new Compartment();
  readonly #wrapping = new Compartment();
  readonly #language = new Compartment();
  readonly #breakAnew: () => void;

  constructor(file: ScratchFile) {
    this.file = file;
    const sort = sortOf(file);
    this.#log = sort === 'log';
    this.#code = sort === 'code' || sort === 'data';
    this.modified = file.modified;
    this.size = file.bytes;
    this.wrap = remembered(this.#code ? 'wrap-code' : 'wrap', !this.#code);
    const root = this.host.attachShadow({ mode: 'open' });
    this.view = new EditorView({
      root, parent: root,
      extensions: [
        editorExtensions(`Text of ${file.file}`), this.#lineLook.of(linesOf(false)), this.#wrapping.of(this.#wrapped()), this.#language.of([]),
        EditorView.updateListener.of((update) => this.#updated(update)),
        EditorView.domEventHandlers({
          scroll: () => this.#scrolled(),
          wheel: ({ deltaY }) => {
            if (deltaY < 0 && this.#canScroll()) this.pause('you scrolled up');
            this.#jumped = 0;
          },
          keydown: (event) => this.#key(event),
        }),
      ],
    });
    this.#breakAnew = mendMeasuring(this.view);
  }

  /** Puts the text on the page and keeps it up to date until the page goes. */
  start(parent: HTMLElement): () => void {
    parent.append(this.host);
    const wake = (): void => {
      if (document.visibilityState === 'visible') void this.#poll();
    };
    document.addEventListener('visibilitychange', wake);
    void this.#open(this.#log ? 'end' : 'start', this.#log);
    // The window says so before the editor looks at its lines again, which would lose the place. The observer sees everything else.
    const resized = (): void => this.#resized();
    window.addEventListener('resize', resized);
    const sized = new ResizeObserver(resized);
    sized.observe(this.host);
    const loop = setInterval(wake, POLL);
    const quiet = readingKeys({ start: () => this.toStart(), end: () => this.follow() })(this.view.scrollDOM);
    return () => {
      quiet();
      window.removeEventListener('resize', resized);
      sized.disconnect();
      this.#turn = -1;
      clearInterval(loop);
      for (const one of this.#timers) clearTimeout(one);
      document.removeEventListener('visibilitychange', wake);
      this.view.destroy();
      this.host.remove();
    };
  }

  /* Loading */

  /** Text that was read once stays text, whatever a program puts into it. */
  async #read(side: Side): Promise<TextPart | null> {
    const ref = refOf(this.file);
    return (await service.text(ref, side)) ?? (this.#part?.to ? service.text(ref, side, this.#part.encoding) : null);
  }

  async #open(side: Side, follow: boolean): Promise<void> {
    const mine = ++this.#turn;
    this.#busy = true;
    try {
      const part = await this.#read(side);
      if (mine !== this.#turn) return;
      if (!part) return void (this.phase = 'other');
      this.#printed = this.#log || part.text.includes('\u001b') || (!this.#code && part.text.includes('\n') && /\r(?!\n)/.test(part.text));
      this.#levels = this.#log || (!this.#code && this.file.look !== 'markdown' && looksLikeLog(part.text));
      if (this.phase === 'opening') this.pretty = isOneLiner(this.file, part) ? remembered('pretty', true) : null;
      this.#fill(part, part.linesBefore ?? 0, follow ? 'end' : side);
      void this.#colour(part.text);
      this.failed = null;
      this.phase = 'open';
      [this.following, this.paused] = [follow, null];
      this.#wait();
    } catch (error) {
      if (mine !== this.#turn) return;
      if (this.phase === 'opening') this.failed = error as Error;
      else this.gone = true;
    } finally {
      if (mine === this.#turn) this.#busy = false;
    }
  }

  async #colour(text: string): Promise<void> {
    const name = languageOf(this.file.file);
    const fits = name && !this.#levels && !this.#printed && text.length <= LONGEST_CODE && (this.pretty === true || longestLine(text) <= LONGEST_CODE_LINE);
    const mine = this.#turn;
    const language = fits ? await loadLanguage(name).catch(() => null) : null;
    if (mine === this.#turn) this.view.dispatch({ effects: this.#language.reconfigure(language ?? []) });
  }

  /** Shows a part in place of all that was there. */
  #fill(part: TextPart, before: number, at: Side | StateEffect<unknown> | null, { text, marks } = this.#print(part), same = 0): void {
    this.#know(part);
    this.#stretch = Stretch.of(part.from, part.to, text);
    const places = this.#pattern ? findIn(text, this.#pattern) : [];
    const problems = this.#levels ? problemsIn(text) : { errors: [], warnings: [] };
    [this.errors, this.warnings, this.places, this.now, this.#spot] = [problems.errors, problems.warnings, places, same ? this.now : null, -1];
    this.#show({ from: same, to: this.#length, insert: text.slice(same) }, [
      addMarks.of({ at: 0, marks, anew: true }), setBefore.of(before), setHere.of(null), this.#lineLook.reconfigure(linesOf(this.#levels)),
      ...(at === 'end' ? [this.#bottom(text.length)] : at === 'start' ? [EditorView.scrollIntoView(0, { y: 'start', yMargin: 20 })] : []),
    ], before, typeof at === 'string' ? null : at);
    this.#base = this.before + this.shown;
    this.added = 0;
  }
  /** Would be shown as pretty, but is not JSON: perhaps not all of it is written yet. */
  #half = false;
  /** The text of a whole new part, as it is to be read. */
  #print(part: TextPart): Printed {
    this.#printer = this.#newPrinter();
    const printed = this.#printer.read(part.text);
    if (part.from > 0 || part.to < part.size - 3) [this.pretty, this.#half] = [null, false];
    if (this.#half) [this.pretty, this.#half] = [true, false];
    if (this.pretty !== true) return printed;
    const pretty = extensionOf(this.file.file) === 'jsonl' ? prettyLines(printed.text) : prettyJson(printed.text);
    if (pretty === null) [this.pretty, this.#half] = [null, true];
    return { ...printed, text: pretty ?? printed.text };
  }
  /** The rest of it has come: shown as it would have been from the start. A longer one is not made pretty either when it is opened. */
  #complete(): void {
    if (!this.#part || !this.whole || this.size > 4 << 20) return;
    const old = this.text();
    const text = prettyJson(old);
    if (text === null) return;
    [this.pretty, this.#half] = [true, false];
    this.#fill({ ...this.#part, from: 0 }, 0, this.following ? 'end' : this.#keepPlace(old, text), { drop: 0, text, marks: [] });
    void this.#colour(text);
  }
  readonly #newPrinter = (): Pick<Terminal, 'read'> => (this.#printed ? new Terminal() : new Plain());
  #know(part: TextPart): void {
    this.#part = part;
    [this.size, this.modified] = [part.size, part.modified];
  }

  /** Every change of the text goes through here, together with all that is known about it. */
  #show(changes: ChangeSpec, effects: StateEffect<unknown>[], before: number, place: StateEffect<unknown> | null = null): void {
    const change = this.view.state.changes(changes);
    this.#length = change.newLength;
    this.#waited = this.#waits;
    this.view.dispatch({ changes: change, effects: [...effects, this.#foundNow(), setWaiting.of(this.#waited)] });
    // On its own: together with a change the editor takes a place for one in the text as it was before, and cuts it off at its end.
    if (place) this.#putBack(place);
    const { doc } = this.view.state;
    [this.from, this.to, this.before] = [this.#stretch.from, this.#stretch.to, before];
    this.shown = doc.lines - (doc.line(doc.lines).length ? 0 : 1);
    this.last = this.#levels || this.#log ? lastLines(this.view.state, 3) : [];
    this.version++;
  }
  readonly #foundNow = (): StateEffect<unknown> => setFound.of({ places: this.places, length: this.query.length, now: this.now });
  #bottom(length: number): StateEffect<unknown> {
    return EditorView.scrollIntoView(length, { y: 'end', yMargin: 60 });
  }
  get #waits(): boolean {
    return this.#log && this.following && this.live && this.#length > 0;
  }

  /** More of the file, right after what is loaded. */
  #append(part: TextPart, scrolled = false): void {
    const at = part.text.lastIndexOf('\n') + 1;
    if (at && at < part.text.length && this.#stretch.isLong && !part.text.includes('\ufffd', at)) {
      // The start of a long log can only be let go where a line ends, and some programs never stop there.
      const rest = part.text.slice(at);
      const to = part.to - (part.encoding === 'utf-8' ? new TextEncoder().encode(rest).length : rest.length * (part.encoding === 'windows-1252' ? 1 : 2));
      this.#append({ ...part, to, text: part.text.slice(0, at) }, scrolled);
      part = { ...part, from: to, text: rest };
    }
    const { drop, text, marks } = this.#printer.read(part.text);
    this.#know(part);
    this.#stretch.add(part.to, text, drop);
    const { doc } = this.view.state;
    const from = doc.length - drop;
    const line = doc.lineAt(from);
    const back = doc.line(Math.max(1, line.number - LOOK_BACK)).from;
    const upTo = (list: number[]): number[] => (list.length && (list.at(-1) ?? 0) >= line.from ? list.slice(0, firstFrom(list, line.from)) : list);
    const tail = doc.sliceString(back, from) + text;
    const more = (list: number[], found: number[]): number[] => {
      const add = found.filter((at) => at + back >= line.from).map((at) => at + back);
      return add.length ? [...upTo(list), ...add] : upTo(list);
    };
    if (this.#levels) {
      const { errors, warnings } = problemsIn(tail);
      [this.errors, this.warnings] = [more(this.errors, errors), more(this.warnings, warnings)];
    }
    if (this.#pattern && this.places.length < MOST_FOUND) this.places = more(this.places, findIn(tail, this.#pattern, line.from - back));
    const cut = this.following || scrolled ? this.#stretch.cutStart(MOST) : { length: 0, breaks: 0 };
    const effects: StateEffect<unknown>[] = [addMarks.of({ at: from, marks, anew: false })];
    const { snapshot } = this;
    // Pressed together, or soon to be, every line changes its place with each new one. And from the very end the editor goes along to the new end by itself.
    const { scrollTop, scrollHeight, clientHeight } = this.view.scrollDOM;
    if (!this.following && !scrolled && (this.view.contentHeight >= PRESSED / 2 || scrollHeight - clientHeight - scrollTop < 6)) effects.push(this.#stay());
    if (this.following && text) {
      const batch = ++this.#batch;
      effects.push(addFresh.of({ from: line.length ? (text.startsWith('\n') ? from + 1 : line.from) : from, to: from + text.length, batch }));
      this.#later(() => this.view.dispatch({ effects: fadeFresh.of(batch) }), FRESH);
    }
    this.#show([{ from, to: doc.length, insert: text }], effects, this.before);
    if (cut.length) this.#cutStart(cut);
    if (scrolled) this.#putBack(snapshot(-cut.length));
    // What was there before and is only loaded now is not new.
    if (scrolled && !this.added) this.#base = this.before + this.shown;
    if (!this.following) this.added = Math.max(0, this.before + this.shown - this.#base);
  }
  #cutStart({ length, breaks }: { length: number; breaks: number }): void {
    this.#shift(-length);
    this.#show({ from: 0, to: length }, [setBefore.of(this.before + breaks)], this.before + breaks);
  }

  /** The part before the loaded one, without moving what is on screen. */
  #prepend(part: TextPart): void {
    const { text, marks } = this.#newPrinter().read(part.text);
    this.#stretch.put(part.from, text);
    const { snapshot } = this;
    // The end is what someone who follows is looking at, and new lines go right behind it.
    const cut = this.following ? 0 : this.#stretch.cutEnd(MOST);
    // What follows now begins with a line of its own.
    if (cut) this.#printer = this.#newPrinter();
    const before = part.from === 0 ? 0 : Math.max(0, this.before - breaksIn(text));
    const problems = this.#levels ? problemsIn(text) : { errors: [], warnings: [] };
    const places = this.#pattern ? findIn(text, this.#pattern) : [];
    const end = this.#length - cut;
    const upTo = (list: number[]): number[] => (cut ? list.slice(0, firstFrom(list, end)) : list);
    [this.errors, this.warnings, this.places] = [upTo(this.errors), upTo(this.warnings), upTo(this.places)];
    this.#shift(text.length);
    [this.errors, this.warnings, this.places] = [[...problems.errors, ...this.errors], [...problems.warnings, ...this.warnings], [...places, ...this.places].slice(0, MOST_FOUND)];
    this.#show([{ from: 0, insert: text }, { from: end, to: this.#length }], [addMarks.of({ at: 0, marks, anew: false }), setBefore.of(before)], before, snapshot(text.length));
  }
  /** Positions of everything known, after a change at the very start. */
  #shift(by: number): void {
    const move = (list: number[]): number[] => (by < 0 ? list.slice(firstFrom(list, -by)) : list).map((at) => at + by);
    [this.errors, this.warnings, this.places] = [move(this.errors), move(this.warnings), move(this.places)];
    if (this.now !== null) this.now = this.now + by < 0 ? null : this.now + by;
    if (this.#spot >= 0) this.#spot = Math.max(-1, this.#spot + by);
    if (this.#began !== null) this.#began = Math.max(0, this.#began + by);
    if (this.#left !== null) this.#left = Math.max(0, this.#left + by);
  }
  /** Remembers which line is at the top, to put it back there once the text above it has changed by so much. */
  get snapshot(): (by: number) => StateEffect<unknown> {
    const now = this.#here();
    // The editor's own way of moving it along would leave the first line where new text is put in front of it.
    return (by) => now.map({ empty: false, mapPos: (at: number) => Math.max(0, at + by) } as unknown as ChangeDesc) ?? now;
  }

  /**
   * At once, not in the next frame, which a slow computer draws late. Until then the text stands somewhere else: a turn of the wheel would be lost,
   * and one more part would be fetched and put in front of the wrong line.
   */
  #putBack(place: StateEffect<unknown>): void {
    this.view.dispatch({ effects: place });
    this.#settle();
  }
  /** Lets the editor go now where it was told to go in the next frame. It does so before it answers a question about heights. */
  #settle(): void {
    this.view.elementAtHeight(0);
  }
  /** Where the person is, or is on the way to. */
  #here(): ReturnType<EditorView['scrollSnapshot']> {
    this.#settle();
    return this.view.scrollSnapshot();
  }

  #place: ReturnType<EditorView['scrollSnapshot']> | null = null;
  /** Keeps the place of someone who reads while lines come in. It is taken anew only after scrolling: what is lost in rounding would add up, and the text would creep away. */
  #stay(): StateEffect<unknown> {
    const now = this.#here();
    const [old, { range, yMargin, xMargin }] = [this.#place?.value, now.value];
    if (this.#place && old?.range.head === range.head && old.xMargin === xMargin && Math.abs(old.yMargin - yMargin) <= 1) return this.#place;
    return (this.#place = now);
  }

  /** True when there is more now. */
  async #neighbour(side: 'before' | 'after'): Promise<boolean> {
    if (this.#busy || this.gone || this.pretty === true || !this.#part) return false;
    this.#busy = true;
    const mine = this.#turn;
    let again = false;
    try {
      // What comes next belongs to what is here only while that is still what the file says.
      if (!(await (side === 'after' ? this.#measure() : this.#same()))) return false;
      const part = await service.text(refOf(this.file), side === 'before' ? { before: this.from } : { after: this.to }, this.#part.encoding);
      if (mine !== this.#turn) return false;
      if (!part || part.id !== this.#part.id || part.size < this.to) again = true;
      else if (part.to > part.from) {
        if (side === 'before') this.#prepend(part);
        else this.#append(part, true);
        return true;
      }
    } catch {
      // The next look at the file says what happened to it.
    } finally {
      if (mine === this.#turn) this.#busy = false;
    }
    if (again) await this.#again();
    return false;
  }

  /* Following */

  async #poll(): Promise<void> {
    this.tick = Date.now();
    this.#straighten();
    if (this.#busy || this.phase !== 'open' || !this.#part) return;
    // Between a part in the middle and the end lies more than anyone would wait for: only its size matters, unless someone follows.
    if (!this.following && (!this.atEnd || this.#stretch.bytes > MOST)) {
      if (this.#polls++ % 3 === 0) await this.#measure();
      return;
    }
    this.#busy = true;
    const mine = this.#turn;
    let next: 'again' | 'more' | 'end' | null = null;
    let grown = false;
    try {
      const happened = await service.follow(refOf(this.file), knownOf(this.#part));
      if (mine !== this.#turn) return;
      this.gone = happened.state === 'gone';
      if (happened.state === 'new') next = 'again';
      else if (happened.state === 'more') {
        this.grown = true;
        const { part } = happened;
        if (this.pretty === true) [next, grown] = ['again', true];
        else if (this.following && part.size - part.to > FLOOD) next = 'end';
        else {
          this.#append(part);
          if (part.to < part.size - 3) next = 'more';
          else if (this.#half) this.#complete();
        }
      } else this.#wait();
    } catch {
      // Asked again in a moment.
    } finally {
      if (mine === this.#turn) this.#busy = false;
    }
    if (next === 'again') await this.#again(grown);
    else if (next === 'end') await this.#open('end', true);
    else if (next === 'more') await this.#poll();
    // Whoever came to the end of the loaded part meanwhile is still waiting for the next one.
    else this.#edges();
  }
  #waited = false;
  #wait(): void {
    if (this.#waits === this.#waited) return;
    this.#waited = this.#waits;
    this.view.dispatch({ effects: setWaiting.of(this.#waited) });
  }

  /** How long the file is now, while its end is not loaded. False when it is another one than what is loaded comes from. */
  async #measure(): Promise<boolean> {
    const now = await this.#same();
    if (!now) return false;
    // As long as it was, with another date: a word further up may be another one. Windows also gives a log its last date only when its program ends, so this must move nobody: only the first part can be read again in its place.
    if (now.size === this.size && now.modified !== this.modified && this.#part?.from === 0) return this.#again().then(() => false);
    if (now.size > this.size) this.grown = true;
    [this.size, this.modified] = [now.size, now.modified];
    return true;
  }
  /** Null when what is loaded is not from the file that is there now, which is shown then. */
  async #same(): Promise<{ size: number; modified: number } | null> {
    if (!this.#part) return null;
    const mine = this.#turn;
    const now = await service.follow(refOf(this.file), { ...knownOf(this.#part), size: this.size }, 'look').catch(() => null);
    if (mine !== this.#turn || !now) return null;
    this.gone = now.state === 'gone';
    if (now.state === 'new') await this.#again();
    return now.state === 'there' ? now : null;
  }

  /** It was written anew. Shows what it says now where the person was reading. */
  async #again(grown = false): Promise<void> {
    const mine = ++this.#turn;
    this.#busy = true;
    try {
      const part = await this.#read(this.following || (this.from > 0 && this.atEnd) ? 'end' : 'start');
      if (mine !== this.#turn) return;
      if (!part) return void (this.phase = 'other');
      // Many programs empty a file first and fill it a moment later.
      if (part.size === 0 && this.#length > 0 && !this.#emptied) return void (this.#emptied = true);
      this.#emptied = false;
      this.gone = false;
      const old = this.view.state.doc.toString();
      const printed = this.#print(part);
      if (printed.text === old && part.from === this.from) return this.#know(part);
      this.#fill(part, part.linesBefore ?? 0, this.following ? 'end' : this.#keepPlace(old, printed.text), printed, grown && printed.text.startsWith(old) ? old.length : 0);
      if (grown) return;
      this.anew = true;
      this.#later(() => (this.anew = false), 6000);
    } catch {
      // Gone again, or not readable: the next look says which.
    } finally {
      if (mine === this.#turn) this.#busy = false;
    }
  }
  /** The line at the top stays, by its text when that is still there, by its number otherwise. */
  #keepPlace(old: string, now: string): StateEffect<unknown> {
    const { doc } = this.view.state;
    const top = this.#here().value.range.head;
    let same = 0;
    while (same < old.length && same < now.length && old.charCodeAt(same) === now.charCodeAt(same)) same++;
    let end = 0;
    while (end < old.length - same && end < now.length - same && old.charCodeAt(old.length - 1 - end) === now.charCodeAt(now.length - 1 - end)) end++;
    const { snapshot } = this;
    if (top <= same) return snapshot(0);
    if (top >= old.length - end) return snapshot(now.length - old.length);
    let at = 0;
    for (let n = doc.lineAt(top).number; n > 1; n--) {
      const next = now.indexOf('\n', at);
      if (next < 0) break;
      at = next + 1;
    }
    return snapshot(at - top);
  }

  pause(why: string): void {
    if (!this.following) return;
    this.following = false;
    this.paused = { at: Date.now(), why };
    this.#base = this.before + this.shown;
    this.added = 0;
    this.#wait();
  }
  /** To the end, and on from there. */
  follow(): void {
    this.#jumped = Date.now();
    if (this.gone) return this.#toBottom();
    if (!this.atEnd) return void this.#open('end', true);
    this.#resume();
    this.#toBottom();
  }
  #resume(): void {
    [this.following, this.paused, this.added] = [true, null, 0];
    this.#wait();
  }
  #toBottom(): void {
    this.view.dispatch({ effects: this.#bottom(this.#length) });
  }
  toStart(): void {
    this.pause('you went to the start');
    this.#jumped = Date.now();
    if (this.from > 0 && !this.gone) void this.#open('start', false);
    else this.view.dispatch({ effects: EditorView.scrollIntoView(0, { y: 'start', yMargin: 20 }) });
  }

  /* Moving about */

  #canScroll(): boolean {
    const { scrollHeight, clientHeight } = this.view.scrollDOM;
    return scrollHeight > clientHeight + 4;
  }
  #scrolled(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.view.scrollDOM;
    const [up, down] = [scrollTop < this.#top - 1, scrollTop > this.#top + 1];
    this.#top = scrollTop;
    this.moved++;
    // The editor overlooks scrolling until it knows that it is visible, which is later than the jump to the end of a log.
    this.view.requestMeasure();
    const left = scrollHeight - clientHeight - scrollTop;
    // On the way to the end, lines turn out higher or lower than they were taken for.
    if (this.following && left > 4 && Date.now() - this.#jumped < 400) this.view.scrollDOM.scrollTop = scrollHeight;
    else if (this.following && up && left > 4) this.pause('you scrolled up');
    // Nor while it looks through the rest: the line that says so makes the text less high, which scrolls it, too.
    else if (!this.following && !this.gone && down && left < 3 && this.atEnd && this.phase === 'open' && this.looking === null && Date.now() - this.#jumped > 400) this.#resume();
    this.#edges();
  }
  /** Near an end of what is loaded, the next part is fetched before it is needed. */
  #edges(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.view.scrollDOM;
    if (this.phase !== 'open' || this.#busy || this.following) return;
    const side = this.from > 0 && scrollTop < clientHeight * 3 ? 'before' : !this.atEnd && scrollHeight - clientHeight - scrollTop < clientHeight * 3 ? 'after' : null;
    // Asked again when the text has moved along for the new part, or it would fetch one after the other.
    if (side) void this.#neighbour(side).then((more) => more && requestAnimationFrame(() => this.#edges()));
  }
  more(side: 'before' | 'after'): void {
    void this.#free().then(() => this.#neighbour(side));
  }
  /** What is asked for by hand waits for what is under way, such as a look at the file, and is never left out. */
  async #free(): Promise<void> {
    while (this.#busy && this.#turn >= 0) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  #updated(update: ViewUpdate): void {
    this.#straighten();
    if (update.selectionSet) {
      this.chosen = !update.state.selection.main.empty;
      if (this.chosen) this.pause('you selected text');
    }
    if (!update.geometryChanged && !update.viewportChanged) return;
    this.moved++;
    const { scrollTop, scrollHeight, clientHeight } = this.view.scrollDOM;
    // The window or the last lines changed their height: the end stays the end.
    if (this.following && scrollHeight - clientHeight - scrollTop > 3) this.view.scrollDOM.scrollTop = scrollHeight;
  }
  #checking = false;
  /** The editor measures what it has drawn a few times and then gives up, with its numbers beside the wrong lines, or with no line where the person looks. Any effect makes it go on. */
  #straighten(): void {
    if (this.#checking) return;
    this.#checking = true;
    requestAnimationFrame(() => this.#later(() => {
      this.#checking = false;
      const { contentDOM, scrollDOM, viewport } = this.view;
      const box = scrollDOM.getBoundingClientRect();
      const lines = [...contentDOM.querySelectorAll('.cm-line')].map((line) => line.getBoundingClientRect());
      // Below it, an empty last line can be drawn that has no number yet.
      const { node } = this.view.domAtPos(viewport.to);
      const last = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')?.getBoundingClientRect();
      const number = scrollDOM.querySelector('.cm-numbers')?.lastElementChild;
      const isBare = box.height > 0 && !lines.some(({ top, bottom }) => bottom > box.top && top < box.bottom);
      if (!last || !number || (!isBare && Math.abs(last.top - number.getBoundingClientRect().top) < 2)) return;
      this.view.dispatch({ effects: this.#foundNow() });
      if (this.following) scrollDOM.scrollTop = scrollDOM.scrollHeight;
    }, 0));
  }
  #key(event: KeyboardEvent): boolean {
    if (event.shiftKey || event.altKey) return false;
    if (event.key === 'Home') this.toStart();
    else if (event.key === 'End') this.follow();
    else {
      if ((event.key === 'ArrowUp' || event.key === 'PageUp') && this.#canScroll()) this.pause('you scrolled up');
      return false;
    }
    return true;
  }
  /** By hand, with the strip. */
  scrollTo(top: number): void {
    this.#jumped = 0;
    this.view.scrollDOM.scrollTop = top;
  }
  #isSeen(at: number): boolean {
    if (at > this.#length) return false;
    const rect = this.view.coordsAtPos(at); // Goes to where it was sent last, if it isn't there yet.
    const { scrollTop, clientHeight } = this.view.scrollDOM;
    const box = this.view.scrollDOM.getBoundingClientRect();
    if (rect) return rect.top >= box.top && rect.bottom <= box.bottom && (this.wrap || (rect.left > box.left + 60 && rect.right < box.right));
    const block = this.view.lineBlockAt(at);
    return block.top >= scrollTop && block.bottom <= scrollTop + clientHeight && block.height < 100 && this.wrap;
  }
  /** Shows a place. Following only stops when the text has to move for it. */
  #jump(at: number, effects: StateEffect<unknown>[]): void {
    const seen = this.#isSeen(at);
    if (!seen) {
      this.pause('you jumped to another line');
      this.#jumped = Date.now();
    }
    this.view.dispatch({ effects: [...effects, ...(seen ? [] : [EditorView.scrollIntoView(at, { y: 'center', xMargin: 80 })])] });
  }

  /** The next error or warning from here, or the last one while the end is on screen. */
  problem(kind: Problem, back = false): void {
    const list = kind === 'error' ? this.errors : this.warnings;
    if (!list.length) return;
    const from = this.#spot >= 0 && this.#isSeen(this.#spot) ? this.#spot : null;
    const top = this.view.lineBlockAtHeight(this.view.scrollDOM.scrollTop).from;
    const i = from === null ? (this.following ? list.length - 1 : back ? firstFrom(list, top) - 1 : firstFrom(list, top)) : back ? firstFrom(list, from) - 1 : firstFrom(list, from + 1);
    this.#spot = list[(i + list.length) % list.length] ?? 0;
    this.#jump(this.#spot, [setHere.of(this.#spot)]);
  }

  /* Finding */

  #pattern: RegExp | null = null;
  /** Where the person was when the first letter was typed: a word that grows is looked for from there. Null is the end of a log that is followed. */
  #began: number | null = null;
  /** What finding showed last, or where it began. */
  #left: number | null = null;
  /** `quiet`: words from the search field, which may well be about the name of the file. */
  find(query: string, quiet = false): void {
    const pattern = patternOf(query);
    const places = pattern ? findIn(this.view.state.doc.toString(), pattern) : [];
    if (quiet && !places.length) return;
    // Whoever went on to another place since is looking from there.
    if (!this.query || this.#left === null || !this.#isSeen(this.#left)) this.#began = this.#left = this.following ? null : this.view.lineBlockAtHeight(this.view.scrollDOM.scrollTop).from;
    [this.query, this.#pattern, this.places, this.nowhere] = [query, pattern, places, false];
    // What is on screen comes first; in a log that is followed, the newest one.
    const i = this.#began === null ? places.length - 1 : firstFrom(places, this.#began);
    this.now = places[i] ?? places[0] ?? null;
    this.#left = this.now ?? this.#left;
    if (this.now === null || (quiet && this.following)) this.view.dispatch({ effects: this.#foundNow() });
    else this.#jump(this.now, [this.#foundNow()]);
  }
  go(step: 1 | -1): void {
    const { places } = this;
    if (!places.length) return;
    const i = this.now === null ? 0 : firstFrom(places, this.now) + step;
    this.now = places[(i + places.length) % places.length] ?? null;
    this.#began = this.#left = this.now;
    if (this.now !== null) this.#jump(this.now, [this.#foundNow()]);
  }
  at = $derived(this.now === null ? 0 : firstFrom(this.places, this.now) + 1);

  /** Goes through the parts of the file that are not loaded, first back to the start and then on to the end, and opens the first that has a match. */
  async findOn(): Promise<void> {
    if (this.looking !== null) return;
    // At once, or a second press would wait, too, and go on from what the first one finds.
    this.looking = 0;
    await this.#free();
    // Written anew by now, it is shown first, or what is found would get the number of another line.
    await this.#same();
    await this.#free();
    const pattern = this.#pattern;
    if (!pattern || !this.#part || this.#busy || this.looking === null) return void (this.looking = null);
    const { encoding, id } = this.#part;
    const mine = this.#turn;
    this.pause('you looked further');
    this.#busy = true;
    const all = this.from + this.size - this.to;
    let done = 0;
    try {
      for (const back of [true, false]) {
        let [at, before] = back ? [this.from, this.before] : [this.to, this.before + breaksIn(this.view.state.doc.toString())];
        while (back ? at > 0 : at < this.size - 3) {
          const part: TextPart | null = await service.text(refOf(this.file), back ? { before: at } : { after: at }, encoding);
          if (mine !== this.#turn || this.looking === null || !part || part.id !== id || part.to <= part.from) return;
          const breaks = breaksIn(part.text);
          if (back) before -= breaks;
          const hits = findIn(this.#printed ? new Terminal().read(part.text).text : part.text, pattern);
          if (hits.length) {
            this.#fill(part, part.from === 0 ? 0 : before, null);
            this.now = this.#began = this.#left = (back ? this.places.at(-1) : this.places[0]) ?? null;
            this.#jumped = Date.now();
            if (this.now !== null) this.view.dispatch({ effects: [this.#foundNow(), EditorView.scrollIntoView(this.now, { y: 'center' })] });
            return;
          }
          if (!back) before += breaks;
          at = back ? part.from : part.to;
          done += part.to - part.from;
          this.looking = Math.min(1, done / all);
        }
      }
      this.nowhere = true;
    } catch {
      // The file went away; the next look says so.
    } finally {
      this.looking = null;
      if (mine === this.#turn) this.#busy = false;
    }
  }
  /** Nothing in the rest of the file either. */
  nowhere = $state(false);

  /* Switches */

  setWrap(on: boolean): void {
    this.wrap = on;
    remember(this.#code ? 'wrap-code' : 'wrap', on);
    this.#rewrap(this.#wrapping.reconfigure(this.#wrapped()));
  }
  /** Breaks the lines in another way, and stays where the person is. */
  #rewrap(way?: StateEffect<unknown>): void {
    const { scrollTop, clientHeight } = this.view.scrollDOM;
    const { from, length, top, height } = this.view.lineBlockAtHeight(scrollTop);
    // Within a line that is higher than the window, the place is one of its words.
    const inside = height > clientHeight && scrollTop > top;
    const place = this.following ? this.#bottom(this.#length) : inside ? EditorView.scrollIntoView(from + Math.round(((scrollTop - top) / height) * length), { y: 'start', yMargin: 0 }) : this.view.scrollSnapshot();
    this.#jumped = Date.now();
    const show = (effects: StateEffect<unknown>[]): void => {
      this.view.dispatch({ effects });
      this.view.coordsAtPos(0); // Measures at once.
    };
    if (way) show([way, place]);
    this.#breakAnew();
    show([place]);
    if (inside) show([place]); // Found by what is drawn, which was not measured the first time.
  }
  #wide = 0;
  /** Lines that are not drawn would keep the height that they had in the old width, and then the place that is read is lost. */
  #resized(): void {
    const { clientWidth } = this.host;
    if (!clientWidth || clientWidth === this.#wide) return;
    if (this.#wide && this.wrap) this.#rewrap();
    this.#wide = clientWidth;
  }
  readonly #wrapped = (): Extension => (this.wrap ? EditorView.lineWrapping : []);
  setPretty(on: boolean): void {
    this.pretty = on;
    remember('pretty', on);
    void this.#open('start', false);
  }

  /* Copying */

  text(): string {
    return this.view.state.doc.toString();
  }
  chosenText(): string {
    const { from, to } = this.view.state.selection.main;
    return this.view.state.sliceDoc(from, to);
  }
  unchoose(): void {
    if (this.chosen) this.view.dispatch({ selection: EditorSelection.cursor(this.view.state.selection.main.head) });
  }

  #later(work: () => void, after: number): void {
    // A frame that was asked for can come after the page went, and the editor with it.
    if (this.#turn < 0) return;
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      work();
    }, after);
    this.#timers.add(timer);
  }
}

const knownOf = ({ to, size, modified, id, mark, encoding }: TextPart): Pick<TextPart, 'to' | 'size' | 'modified' | 'id' | 'mark' | 'encoding'> => ({ to, size, modified, id, mark, encoding });

function lastLines(state: EditorState, most: number): string[] {
  const { doc } = state;
  const last = doc.lines - (doc.line(doc.lines).length ? 0 : 1);
  return Array.from({ length: Math.min(most, last) }, (_, i) => doc.line(last - Math.min(most, last) + 1 + i)).map(({ from, to }) => state.sliceDoc(from, Math.min(to, from + 400)));
}

function longestLine(text: string): number {
  let longest = 0;
  for (let at = 0; at < text.length; ) {
    const end = text.indexOf('\n', at);
    longest = Math.max(longest, (end < 0 ? text.length : end) - at);
    if (end < 0) break;
    at = end + 1;
  }
  return longest;
}

/** JSON as programs write it for each other: all of it here, and too wide to read. */
const isOneLiner = (file: ScratchFile, { from, to, size, text }: TextPart): boolean =>
  /^(?:json|jsonl|map|webmanifest|har)$/.test(extensionOf(file.file)) && from === 0 && to >= size - 3 && size > 0 && longestLine(text) > 160 && /^\s*[[{]/.test(text);
