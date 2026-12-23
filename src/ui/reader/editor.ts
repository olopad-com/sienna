/** The surface the text lies on: CodeMirror, read only, with its colours, numbers and marks. */
import { syntaxHighlighting } from '@codemirror/language';
import { EditorSelection, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Extension, type Line, type SelectionRange, type StateEffectType } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { codeColours } from '../languages.ts';
import type { Mark } from '../terminal.ts';
import { firstFrom } from './find.ts';
import { Problems, readLine, type Level } from './levels.ts';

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
      const first = seen?.text && seen.text <= Math.min(FAR, wide / 2) ? seen.text : Math.min((/^\s*/.exec(head)?.[0].length ?? 0) + 2, 24);
      const wraps = lineWrapping && line.length > wide - 6;
      if (level || wraps) set.add(line.from, line.from, Decoration.line({ class: level ? `cm-${level}` : '', ...(wraps ? { attributes: { style: `text-indent: -${first * view.defaultCharacterWidth}px; padding-left: ${first * view.defaultCharacterWidth + 14}px` } } : {}) }));
      if (seen?.time && (!seen.word || seen.time <= seen.word[0])) set.add(line.from, line.from + seen.time, time);
      if (seen?.level && seen.word) set.add(line.from + seen.word[0], line.from + seen.word[1], words[seen.level]);
      if (line.to >= viewport.to || line.number === state.doc.lines) break;
    }
    this.decorations = set.finish();
  }
}
const headOf = (state: EditorState, line: Line): string => (line.length > 1000 ? state.sliceDoc(line.from, line.from + 400) : line.text);
const provide = { decorations: (plugin: Lines): DecorationSet => plugin.decorations };
const plainLines = ViewPlugin.define((view) => new Lines(view, false), provide);
const logLines = ViewPlugin.define((view) => new Lines(view, true), provide);
/** Inside the colours a program chose itself, so that a level always looks the same. */
export const linesOf = (log: boolean): Extension => Prec.high(log ? logLines : plainLines);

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
