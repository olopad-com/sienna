/** The surface the text lies on: CodeMirror, read only, with its colours, numbers and marks. */
import { syntaxHighlighting } from '@codemirror/language';
import { EditorSelection, EditorState, Facet, Prec, RangeSetBuilder, StateEffect, StateField, type Extension, type Line, type SelectionRange, type StateEffectType, type Text as Doc } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { codeColours } from '../languages.ts';
import type { Mark } from '../terminal.ts';
import { firstFrom } from './find.ts';
import { Problems, readLine, type Level, type Seen } from './levels.ts';

/* What is known about the text, beside the text itself. */

export interface Found {
  places: number[];
  length: number;
  /** The one the person is at, as a position. */
  now: number | null;
}
export const setFound = StateEffect.define<Found>();
/** Lines of the file before the first one here. */
export const setBefore = StateEffect.define<number>();
/** Colours a program gave its text. `anew` lets go of those that were there. */
export const addMarks = StateEffect.define<{ at: number; marks: Mark[]; anew: boolean }>();
/** Lines that just arrived, and the same batch once it is no longer new. */
export const addFresh = StateEffect.define<{ from: number; to: number; batch: number }>({ map: ({ from, to, batch }, change) => ({ from: change.mapPos(from), to: change.mapPos(to), batch }) });
export const fadeFresh = StateEffect.define<number>();
/** The line someone jumped to. */
export const setHere = StateEffect.define<number | null>();
/** "Waiting for the next line", below the last one. */
export const setWaiting = StateEffect.define<boolean>();

const kept = <T>(type: StateEffectType<T>, first: T): StateField<T> =>
  StateField.define<T>({ create: () => first, update: (value, { effects }) => effects.reduce((now, effect) => (effect.is(type) ? effect.value : now), value) });
const found = kept(setFound, { places: [], length: 0, now: null });
const before = kept(setBefore, 0);
const waiting = kept(setWaiting, false);

const looks = new Map<string, Decoration>();
const lookOf = (name: string): Decoration => {
  let look = looks.get(name);
  if (!look) looks.set(name, (look = Decoration.mark({ class: name.replace(/\S+/g, 'ansi-$&') })));
  return look;
};
const colours = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, { changes, effects }) {
    let next = set.map(changes);
    for (const effect of effects) {
      if (!effect.is(addMarks)) continue;
      const { at, marks, anew } = effect.value;
      const add = marks.map(({ from, to, look }) => lookOf(look).range(at + from, at + to));
      next = anew ? Decoration.set(add) : next.update({ add });
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** When more than this comes at once, all of the screen is new: lighting it up says nothing, and flickers. */
const MOST_FRESH = 30;
const fresh = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, { changes, effects, state }) {
    let next = set.map(changes);
    for (const effect of effects) {
      if (effect.is(fadeFresh)) next = next.update({ filter: (_from, _to, { spec }) => (spec as { batch: number }).batch !== effect.value });
      if (!effect.is(addFresh)) continue;
      const { from, to, batch } = effect.value;
      const first = state.doc.lineAt(from).number;
      const last = state.doc.lineAt(Math.max(from, to - 1)).number;
      if (last - first >= MOST_FRESH) continue;
      const look = Decoration.line({ class: 'cm-fresh', batch });
      const add = [];
      for (let n = first; n <= last; n++) add.push(look.range(state.doc.line(n).from));
      next = next.update({ add });
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const here = StateField.define<number | null>({
  create: () => null,
  update: (at, { changes, effects }) => effects.reduce((now, effect) => (effect.is(setHere) ? effect.value : now), at === null ? null : changes.mapPos(at)),
  provide: (field) => EditorView.decorations.compute([field], (state) => {
    const at = state.field(field);
    return at === null || at > state.doc.length ? Decoration.none : Decoration.set(Decoration.line({ class: 'cm-here' }).range(state.doc.lineAt(at).from));
  }),
});

class Waiting extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const line = document.createElement('span');
    line.className = 'cm-waiting';
    line.append(document.createElement('i'), 'Waiting for the next line');
    return line;
  }
}
/** Only below a line that is finished: the next one is not a new one otherwise. */
const isOpenEnd = (state: EditorState): boolean => state.doc.line(state.doc.lines).length === 0;
const waitingLine = EditorView.decorations.compute([waiting, 'doc'], (state) => (state.field(waiting) && isOpenEnd(state) ? Decoration.set(Decoration.widget({ widget: new Waiting(), side: 1 }).range(state.doc.length)) : Decoration.none));

const hit = Decoration.mark({ class: 'cm-hit' });
const hitNow = Decoration.mark({ class: 'cm-hit cm-hit-now' });
const hits = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) {
    this.decorations = this.look(view);
  }
  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged || update.startState.field(found) !== update.state.field(found)) this.decorations = this.look(update.view);
  }
  look(view: EditorView): DecorationSet {
    const { places, length, now } = view.state.field(found);
    const set = new RangeSetBuilder<Decoration>();
    for (const { from, to } of view.visibleRanges) {
      for (let i = firstFrom(places, from - length + 1); i < places.length; i++) {
        const at = places[i] ?? 0;
        if (at >= to) break;
        set.add(at, at + length, at === now ? hitNow : hit);
      }
    }
    return set.finish();
  }
}, { decorations: (plugin) => plugin.decorations });

/* Lines: which level they have, and how far the rest of a wrapped one is set in. */

const FAR = 48;
const time = Decoration.mark({ class: 'cm-time' });
const words = Object.fromEntries((['error', 'warn', 'info', 'debug'] as const).map((level) => [level, Decoration.mark({ class: `cm-word-${level}` })])) as Record<Level, Decoration>;

/** A trace can start above what is on screen. */
const LOOK_BACK = 60;
class Lines {
  decorations: DecorationSet = Decoration.none;
  levels = new Map<number, Level>();
  readonly #log: boolean;
  constructor(view: EditorView, log: boolean) {
    this.#log = log;
    this.#look(view);
  }
  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged || update.geometryChanged) this.#look(update.view);
  }
  #look(view: EditorView): void {
    const { state, viewport, lineWrapping } = view;
    const set = new RangeSetBuilder<Decoration>();
    const wide = Math.floor(view.contentDOM.clientWidth / view.defaultCharacterWidth) || 80;
    this.levels = new Map();
    const start = state.doc.lineAt(viewport.from).number;
    const log = new Problems();
    if (this.#log) for (let n = Math.max(1, start - LOOK_BACK); n < start; n++) log.next(headOf(state, state.doc.line(n)));
    for (let line = state.doc.line(start); ; line = state.doc.line(line.number + 1)) {
      const head = headOf(state, line);
      const seen = this.#log ? readLine(head) : null;
      const level = seen && log.next(head, seen).level;
      if (level) this.levels.set(line.from, level);
      const first = setIn(head, seen, wide);
      const wraps = lineWrapping && line.length > wide - 6;
      if (level || wraps) set.add(line.from, line.from, Decoration.line({ class: level ? `cm-${level}` : '', ...(wraps ? { attributes: { style: `text-indent: -${first * view.defaultCharacterWidth}px; padding-left: ${first * view.defaultCharacterWidth + 14}px` } } : {}) }));
      if (seen?.time && (!seen.word || seen.time <= seen.word[0])) set.add(line.from, line.from + seen.time, time);
      if (seen?.level && seen.word) set.add(line.from + seen.word[0], line.from + seen.word[1], words[seen.level]);
      if (line.to >= viewport.to || line.number === state.doc.lines) break;
    }
    this.decorations = set.finish();
  }
}
/** How far the rest of a wrapped line is set in. */
const setIn = (head: string, seen: Seen | null, wide: number): number => (seen?.text && seen.text <= Math.min(FAR, wide / 2) ? seen.text : Math.min((/^\s*/.exec(head)?.[0].length ?? 0) + 2, 24));
const headOf = (state: EditorState, line: Line): string => (line.length > 1000 ? state.sliceDoc(line.from, line.from + 400) : line.text);
const provide = { decorations: (plugin: Lines): DecorationSet => plugin.decorations };
const plainLines = ViewPlugin.define((view) => new Lines(view, false), provide);
const logLines = ViewPlugin.define((view) => new Lines(view, true), provide);
const isLog = Facet.define<boolean, boolean>({ combine: (values) => values.includes(true) });
/** Inside the colours a program chose itself, so that a level always looks the same. */
export const linesOf = (log: boolean): Extension => [isLog.of(log), Prec.high(log ? logLines : plainLines)];

/** The editor presses text that is higher than this together, to stay within what a browser can lay out. */
export const PRESSED = 7_000_000;
const [HEIGHT, VIEWPORT, GEOMETRY] = [2, 4, 16];
/** The heights of the text from top to bottom: a tree, whose leaves are lines that were measured and stretches that were not. */
interface Heights {
  height: number;
  left?: Heights;
  right?: Heights;
  lineAt(at: number, by: 0, oracle: unknown, top: number, offset: number): { top: number; bottom: number };
}
interface Unseen extends Heights {
  heightMetrics(oracle: unknown, offset: number): { firstLine: number; lastLine: number; perLine: number; perChar: number };
  /** The line at a height. */
  blockAt(height: number, oracle: { doc: Doc; lineWrapping: boolean }, top: number, offset: number): unknown;
}
const unseenIn = (heights: Heights | undefined): Unseen | null => (!heights ? null : 'heightMetrics' in heights ? (heights as Unseen) : unseenIn(heights.left) ?? unseenIn(heights.right));
type Edge = ReturnType<Heights['lineAt']>;
/** It draws less when there is more than this beside the window. */
const TOO_FAR = 2000;
/** What the editor knows about the size of text. It keeps it to itself. */
interface Sizes {
  heightOracle: {
    doc: Doc;
    lineWrapping: boolean;
    lineHeight: number;
    charWidth: number;
    /** Characters across all of its width. */
    lineLength: number;
    heightForGap(from: number, to: number): number;
    /** Takes over what was measured. True when all heights have to be worked out anew. */
    refresh(...measured: unknown[]): boolean;
  };
  heightMap: Heights;
  mustMeasureContent: boolean | 'refresh';
  /** Says what is different now. */
  measure(): number;
  updateScaler(): number;
  updateViewportLines(): void;
  getScrollOffset(): number;
  /** The line that stays where it is while others turn out higher or lower. */
  scrollAnchorAt(offset: number): { from: number; top: number };
  state: EditorState;
  visibleTop: number;
  visibleBottom: number;
  /** Whether what is drawn covers the window, and not too much beside it. */
  viewportIsAppropriate(part: { from: number; to: number }, bias?: number): boolean;
}
const mended = new WeakSet<Unseen>();
/** `unseen` is what all such stretches have in common. */
const mendLookup = (unseen: Unseen): void => {
  if (mended.has(unseen)) return;
  mended.add(unseen);
  const { blockAt } = unseen;
  unseen.blockAt = function (height, oracle, top, offset) {
    if (!oracle.lineWrapping) return blockAt.call(this, height, oracle, top, offset);
    const { firstLine, lastLine, perLine, perChar } = this.heightMetrics(oracle, offset);
    let [low, high] = [firstLine, lastLine];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const above = middle - firstLine;
      if (top + perLine * above + perChar * (oracle.doc.line(middle).from - offset - above) <= height) low = middle;
      else high = middle - 1;
    }
    return this.lineAt(Math.max(offset, oracle.doc.line(low).from), 0, oracle, top, offset);
  };
};
/**
 * The editor guesses how high the lines are that it has not drawn yet, then draws, measures and starts over until what it drew fills the screen.
 * After seven rounds it gives up ("Viewport failed to stabilize"), with a blank, wrong numbers or another place than the one it was sent to.
 * With a log that came to pass all the time, and there is no official way to help it, so package.json asks for one exact version of the editor:
 * - It takes every line for half full. Here the guess is a row for each line, and as many more for each character as all of the text has.
 * - It gives lines that it has not drawn a height by their number and their characters, but looks up what stands at a height by characters alone. Where
 *   lines are longer or shorter than elsewhere, the two never meet.
 * - It draws less when much lies beside the window, also when that is a single line, which it then draws again.
 * - Once it has gone to a place, it holds on to a line at the place where it was before, and moves the text by whatever it learns about that one.
 * - Text that is pressed together moves when lines turn out higher or lower, and when another part of it is drawn. It overlooks both.
 *
 * Gives back what makes it work out all heights anew the next time that it measures: it doesn't when the text becomes wider or narrower.
 */
export function mendMeasuring(view: EditorView): () => void {
  const { viewState } = view as unknown as { viewState: Sizes };
  const anchorAt = viewState.scrollAnchorAt.bind(viewState);
  let held = { from: -1, offset: 0, top: 0 };
  viewState.scrollAnchorAt = () => {
    const offset = viewState.getScrollOffset();
    const { from, top } = anchorAt(offset);
    // It lets a pixel pass, and scrolling rounds. With a log that grows, that would add up: right is where the line was at first.
    const was = held.top + offset - held.offset;
    held = { from, offset, top: from === held.from && Math.abs(top - was) <= (offset === held.offset ? 1 : 0.5) ? was : top };
    return held;
  };

  const fits = viewState.viewportIsAppropriate.bind(viewState);
  viewState.viewportIsAppropriate = (part, bias = 0) => {
    if (fits(part, bias)) return true;
    const { heightMap, heightOracle, visibleTop, visibleBottom, state } = viewState;
    const [first, last] = [part.from, part.to].map((at) => heightMap.lineAt(at, 0, heightOracle, 0, 0)) as [Edge, Edge];
    return (part.from === 0 || first.top <= visibleTop - Math.max(10, Math.min(-bias, 250))) && (part.to === state.doc.length || last.bottom >= visibleBottom + Math.max(10, Math.min(bias, 250)))
      && first.bottom > visibleTop - TOO_FAR && last.top < visibleBottom + TOO_FAR;
  };

  const measure = viewState.measure.bind(viewState);
  let moved = false;
  let unseen: Unseen | null = null;
  viewState.measure = () => {
    if (!unseen && (unseen = unseenIn(viewState.heightMap))) mendLookup(Object.getPrototypeOf(unseen) as Unseen);
    const changed = measure();
    if (viewState.heightMap.height <= PRESSED) return changed;
    if (changed & HEIGHT && viewState.updateScaler()) viewState.updateViewportLines();
    // One more round after another part was drawn: only then it looks whether its line is still where it was.
    const again = moved;
    moved = (changed & VIEWPORT) > 0;
    return changed || (again ? GEOMETRY : 0);
  };

  const oracle = viewState.heightOracle;
  const nothing = { length: 0, lines: 1, rows: 0 };
  let known = nothing;
  let anew = false;
  const refresh = oracle.refresh.bind(oracle);
  oracle.refresh = (...measured) => {
    if (!refresh(...measured) && !anew) return false;
    [known, anew] = [nothing, false];
    return true;
  };
  /**
   * Rows for every character of the text, beside the one that each line has. A few hundred places in it say enough. It stays the same until the text
   * is quite another one, or all heights are worked out anew: guessed in two ways at once they would throw the text about.
   */
  const rows = (): number => {
    const { doc } = oracle;
    const like = (now: number, was: number, times: number): boolean => now <= was * times && was <= now * times;
    if (like(doc.length, known.length, 2) && like(doc.length / doc.lines, known.length / known.lines, 1.25)) return known.rows;
    const wide = Math.max(8, Math.floor(oracle.lineLength - SIDES / oracle.charWidth));
    let more = 0;
    // By characters, not by lines: a few lines can be most of the text.
    for (let i = 0; i < 400; i++) {
      const line = doc.lineAt(Math.floor((doc.length * (i + 0.5)) / 400));
      if (line.length <= wide) continue;
      const head = line.text.slice(0, 400);
      more += Math.ceil((line.length - wide) / (wide - Math.min(wide / 2, setIn(head, view.state.facet(isLog) ? readLine(head) : null, wide)))) / line.length / 400;
    }
    known = { length: doc.length, lines: doc.lines, rows: more };
    return known.rows;
  };
  const guess = oracle.heightForGap.bind(oracle);
  oracle.heightForGap = (from, to) => {
    if (!oracle.lineWrapping) return guess(from, to);
    const breaks = oracle.doc.lineAt(to).number - oracle.doc.lineAt(from).number;
    return oracle.lineHeight * (breaks + 1 + (to - from - breaks) * rows());
  };
  return () => {
    anew = true;
    viewState.mustMeasureContent = 'refresh';
  };
}

class LineNumber extends GutterMarker {
  readonly #text: string;
  override readonly elementClass: string;
  constructor(text: string, look: string) {
    super();
    this.#text = text;
    this.elementClass = look;
  }
  override eq(other: LineNumber): boolean {
    return other.#text === this.#text && other.elementClass === this.elementClass;
  }
  override toDOM(): Text {
    return document.createTextNode(this.#text);
  }
}
const numberAt = (state: EditorState, line: number): string => String(line + state.field(before));
const numbers = gutter({
  class: 'cm-numbers',
  renderEmptyElements: true,
  lineMarker(view, { from, to }) {
    const { state } = view;
    const { number } = state.doc.lineAt(from);
    if (number === state.doc.lines && isOpenEnd(state)) return null;
    const level = view.plugin(logLines)?.levels.get(from);
    const at = state.field(here);
    let isFresh = false;
    state.field(fresh).between(from, from, () => void (isFresh = true));
    return new LineNumber(numberAt(state, number), [level && `cm-${level}`, isFresh && 'cm-fresh', at !== null && at >= from && at <= to && 'cm-here'].filter(Boolean).join(' '));
  },
  lineMarkerChange: (update) => update.docChanged || update.viewportChanged || update.transactions.some((one) => one.effects.length > 0),
  initialSpacer: ({ state }) => new LineNumber(numberAt(state, state.doc.lines).padStart(3, '0'), ''),
  updateSpacer: (_, { state }) => new LineNumber(numberAt(state, state.doc.lines).padStart(3, '0'), ''),
});

/* Keys. Scrolling is the browser's own; what is left is choosing text without a mouse. */

const stretchTo = (move: (view: EditorView, from: SelectionRange) => SelectionRange) => (view: EditorView): boolean => {
  const { main } = view.state.selection;
  // Someone who begins to choose means what is on screen.
  const from = main.empty && !view.visibleRanges.some((one) => one.from <= main.head && main.head <= one.to) ? EditorSelection.cursor(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from) : main;
  view.dispatch({ selection: EditorSelection.range(from.anchor, move(view, from).head), scrollIntoView: true });
  return true;
};
const keys = keymap.of([
  { key: 'Shift-ArrowLeft', run: stretchTo((view, from) => view.moveByChar(from, false)) },
  { key: 'Shift-ArrowRight', run: stretchTo((view, from) => view.moveByChar(from, true)) },
  { key: 'Shift-ArrowUp', run: stretchTo((view, from) => view.moveVertically(from, false)) },
  { key: 'Shift-ArrowDown', run: stretchTo((view, from) => view.moveVertically(from, true)) },
  { key: 'Shift-Home', run: stretchTo((view, from) => view.moveToLineBoundary(from, false)) },
  { key: 'Shift-End', run: stretchTo((view, from) => view.moveToLineBoundary(from, true)) },
  { key: 'Mod-a', run: ({ state, dispatch }) => (dispatch(state.update({ selection: { anchor: 0, head: state.doc.length } })), true) },
]);

/* Looks. All of it is in one style sheet that the shadow root adopts; the colours come in from outside. */

const line = { padding: '0 16px 0 14px' };
const SIDES = 30;
const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--reading)', fontSize: '14px', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '&:has(.cm-content:focus-visible)::after': { content: '""', position: 'absolute', inset: '0', zIndex: '300', borderRadius: '8px', boxShadow: 'inset 0 0 0 2px var(--accent)', outline: '2px solid transparent', outlineOffset: '-2px', pointerEvents: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '22px', overflow: 'auto', fontVariantLigatures: 'none' },
  '.cm-scroller::-webkit-scrollbar': { width: '0', height: '12px' },
  '.cm-scroller::-webkit-scrollbar-thumb': { background: 'var(--rule)', backgroundClip: 'content-box', border: '3px solid transparent', borderRadius: '6px' },
  '.cm-scroller::-webkit-scrollbar-thumb:hover': { backgroundColor: 'var(--off)' },
  '.cm-scroller::-webkit-scrollbar-corner': { background: 'transparent' },
  '.cm-content': { padding: '10px 0 14px', caretColor: 'transparent', tabSize: '4', outline: 'none' },
  '.cm-line': line,
  '& ::selection': { backgroundColor: 'color-mix(in srgb, var(--accent) 42%, transparent)' },
  '.cm-gutters': { backgroundColor: 'var(--well)', color: 'var(--muted)', border: '0', userSelect: 'none' },
  // The column can be shorter for a moment than all its numbers; giving way, they would stand beside the wrong lines.
  '.cm-numbers .cm-gutterElement': { flexShrink: '0', padding: '0 0 0 18px', textAlign: 'right', minWidth: '4ch' },
  '.cm-time': { color: 'var(--muted)' },
  '.cm-debug': { color: 'var(--muted)' },
  '.cm-word-info': { color: 'var(--log)' },
  '.cm-word-warn': { color: 'var(--warn)', fontWeight: '700' },
  '.cm-word-error': { color: 'var(--danger-soft)', fontWeight: '700' },
  '.cm-warn': { backgroundColor: 'var(--warn-deep)' },
  '.cm-error': { backgroundColor: 'var(--danger-deep)' },
  '.cm-gutterElement.cm-debug': { color: 'inherit' },
  '.cm-warn, .cm-error': { color: 'var(--ink)' },
  '.cm-warn .cm-time, .cm-error .cm-time': { color: 'var(--soft)' },
  '.cm-gutterElement.cm-here': { color: 'var(--accent-hover)', fontWeight: '700' },
  '.cm-line.cm-here': { boxShadow: 'inset 0 1px var(--accent), inset 0 -1px var(--accent)' },
  '.cm-hit': { backgroundColor: 'color-mix(in srgb, var(--accent) 38%, transparent)', color: 'var(--ink)', borderRadius: '3px' },
  '.cm-hit-now, .cm-hit-now *': { backgroundColor: 'var(--accent)', color: 'var(--on-accent) !important', fontWeight: '700' },
  '.cm-fresh:not(.cm-warn):not(.cm-error)': { animation: 'fresh 2.4s cubic-bezier(0.3, 0, 0.6, 1)' },
  '@keyframes fresh': { '0%, 45%': { backgroundColor: 'var(--live-deep)' } },
  '.cm-waiting': { color: 'var(--live)', fontFamily: 'Switzer, system-ui, sans-serif', userSelect: 'none' },
  '.cm-waiting i': { display: 'inline-block', width: '8px', height: '8px', margin: '0 10px 1px 0', borderRadius: '50%', backgroundColor: 'var(--live)', animation: 'beat 1.6s ease-in-out infinite' },
  '@keyframes beat': { '50%': { opacity: '0.45' } },
  // After what it takes back.
  '@media (prefers-reduced-motion: reduce)': { '.cm-fresh:not(.cm-warn):not(.cm-error)': { animation: 'none', backgroundColor: 'var(--live-deep)' }, '.cm-waiting i': { animation: 'none' } },
  // A contrast theme takes grounds and shadows away.
  '@media (forced-colors: active)': {
    '.cm-hit': { outline: '1px solid CanvasText' }, '.cm-hit-now': { outline: '2px solid Highlight' },
  },
  '.ansi-dim, .ansi-grey, .ansi-black': { color: 'var(--muted)' },
  '.ansi-red': { color: 'var(--danger-hover)' },
  '.ansi-green': { color: 'var(--code-string)' },
  '.ansi-yellow': { color: 'var(--warn)' },
  '.ansi-blue': { color: 'var(--code-name)' },
  '.ansi-magenta': { color: 'var(--code-keyword)' },
  '.ansi-cyan': { color: 'var(--code-type)' },
  '.ansi-white': { color: 'var(--ink)' },
  '.ansi-bold': { fontWeight: '700' },
  '.ansi-italic': { fontStyle: 'italic' },
  '.ansi-underline': { textDecoration: 'underline', textUnderlineOffset: '3px' },
}, { dark: true });

export const editorExtensions = (label: string): Extension => [
  look, keys, found, before, waiting, colours, fresh, here, waitingLine, hits, numbers, syntaxHighlighting(codeColours),
  EditorState.readOnly.of(true), EditorView.editable.of(false),
  EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label, 'aria-readonly': 'true' }),
];
