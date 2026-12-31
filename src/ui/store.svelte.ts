import type { BackupScope, Conversation, FileRef, Item, ItemKind, Library, Outcome, Place, Progress, Project, ScratchFile, SearchResult } from '../core/types.ts';
import type { AppInfo, Update } from '../shared/api.ts';
import { added, NOTHING, sortOf, type FileSort, type Measured } from '../shared/sorts.ts';
import { host, on, service } from './api.svelte.ts';
import { labels, shorter, tidy } from './words.ts';

export type Kind = 'all' | ItemKind;
/** The three ways to look at files: folder by folder, as pictures, or all of them with the newest first. */
export type FileShow = 'folders' | 'gallery' | 'latest';
export interface Browsing {
  at: 'files';
  place: Place;
  show: FileShow;
  /** In `latest`, one sort of file only. */
  only: FileSort | null;
}
export type View =
  | { at: 'start' }
  | { at: 'project'; projectId: string }
  | { at: 'note'; projectId: string; file: string }
  | { at: 'conversation'; projectId: string; sessionId: string; message: number | null }
  | ({ at: 'file' } & FileRef)
  | Browsing
  | { at: 'carry'; projectId: string }
  | { at: 'backup'; scope: BackupScope }
  | { at: 'restore'; file: string }
  | { at: 'changes' }
  | { at: 'about' };

export interface Toast {
  id: number;
  text: string;
  detail?: string;
  failed?: boolean;
  /** Until it is closed: nobody was looking when it happened. */
  stays?: boolean;
  action?: { label: string; run: () => void; /** Not offered on the page it leads to. */ to?: View['at'] };
}

export interface Question {
  title: string;
  text: string;
  yes: string;
  /** What the other button says, and does. */
  no?: string;
  refuse?: () => void;
  run: () => Promise<void>;
  /** What goes on once the answer is yes, when that changes files. */
  doing?: string;
}

type Lists = Awaited<ReturnType<typeof service.browse>>;

/** Milliseconds between two looks: whether files came, went or changed, and whether notes, conversations or projects did. */
const FILES_EVERY = 2000;
const REST_EVERY = 5000;
/** What is open is compared with its own file at least so often. */
const OPEN_EVERY = 20_000;
/** A look takes no more than a twentieth of the time, as long as that keeps nobody waiting for longer than this. */
const LONGEST_PAUSE = 10_000;
/** So long the button says that everything was read again. */
const SAID_FOR = 1600;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const viewOf = (item: Item, message: number | null = null): View =>
  item.kind === 'note'
    ? { at: 'note', projectId: item.projectId, file: item.file }
    : item.kind === 'conversation'
      ? { at: 'conversation', projectId: item.projectId, sessionId: item.sessionId, message }
      : { at: 'file', ...refOf(item) };

export const refOf = ({ projectId, sessionId, area, file, path }: FileRef): FileRef => ({ projectId, sessionId, area, file, path });
export const TOP: Place = { projectId: null, sessionId: null, area: 'scratchpad', folder: '' };
/** The folder a file is in. */
export const placeOf = ({ projectId, sessionId, area, file }: FileRef): Place => ({ projectId, sessionId, area, folder: file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '' });

const isBelow = (one: FileRef, { projectId, sessionId, area, folder }: Place): boolean =>
  (projectId === null || one.projectId === projectId) && (sessionId === null || one.sessionId === sessionId) && ((area === 'scratchpad' && !folder) || (one.area === area && (!folder || one.file.startsWith(`${folder}/`))));

/** Where Back leads: the page, and the list that stood beside it. */
interface Step {
  view: View;
  listing?: boolean;
  kind: Kind;
  noteType: string | null;
  projectId: string | null;
  browsing: Browsing;
}

/** The project and the conversation a page is about, if any. */
const whereOf = (view: View): { projectId?: string | null; sessionId?: string | null } => (view.at === 'files' ? view.place : 'projectId' in view ? view : {});
/** Windows with room for the list or the page, but not for both: as in App.svelte. */
const ONE_AT_A_TIME = '(max-width: 860px)';
const sameView = (a: View, b: View): boolean => JSON.stringify(a) === JSON.stringify(b);

class Store {
  info = $state.raw<AppInfo | null>(null);
  library = $state.raw<Library | null>(null);
  broken = $state('');
  query = $state('');
  kind = $state<Kind>('all');
  /** Among notes, one type only. */
  noteType = $state<string | null>(null);
  /** Where the file browser is, also while one of its files is open beside it. */
  browsing = $state.raw<Browsing>({ at: 'files', place: TOP, show: 'folders', only: null });
  /** Pictures, videos and sounds over the whole window, and which of them. */
  viewer = $state.raw<{ files: ScratchFile[]; at: number; /** Of their conversations, when the lists of this moment may not have them. */ titles?: Record<string, string> | undefined } | null>(null);
  projectId = $state<string | null>(null);
  lists = $state.raw<Lists | null>(null);
  /** How much every project has, as soon as the names of its files were counted. It stays while the lists change to another one. */
  measured = $state.raw<Record<string, Measured>>({});
  /** How many projects that is done for, while it goes on. */
  counting = $state.raw<{ done: number; total: number } | null>(null);
  /** Whether someone asked to read everything again. */
  renewing = $state<'' | 'reading' | 'done'>('');
  results = $state.raw<SearchResult | null>(null);
  /** A conversation that a file has led to, when the lists of this moment may not have it. */
  met = $state.raw<Conversation | null>(null);
  view = $state.raw<View>({ at: 'start' });
  /** In a window with room for one of them only: the list, and not the page. */
  listing = $state(false);
  trail = $state.raw<Step[]>([]);
  toasts = $state<Toast[]>([]);
  question = $state.raw<Question | null>(null);
  progress = $state.raw<Progress | null>(null);
  /** What is being changed, in the order it was asked for: files are changed one thing after the other. */
  #doing = $state.raw<string[]>([]);
  /** A change goes on that was begun in a window that is closed now. */
  #earlier = $state(false);
  busy = $derived(this.#doing[0] ?? (this.#earlier ? 'Finishing what you started before you closed the window' : null));
  /** How many parts of the page show how far it is. */
  watched = $state(0);
  #closing = false;
  indexed = $state.raw({ done: 0, total: 0 });
  update = $state.raw<Update>({ itself: false, state: 'idle' });
  /** Goes up whenever what is on disk has changed. */
  round = $state(0);
  /** Goes up with every look at the disk. What is open is then compared with its own file: not every change shows in the sums of its project. */
  looks = $state(0);
  #asked = 0;
  #toast = 0;
  #naming: Promise<void> | null = null;
  /** What the lists say about files, by `mark`. */
  #listed = '';
  /** Which project they are of, once every file in them was asked about. */
  #listedOf: string | null | undefined;
  #openedAt = 0;
  /** What was listed before a search began. */
  #before: Pick<Step, 'kind' | 'noteType'> | null = null;

  projects = $derived(this.library?.projects ?? []);
  names = $derived(labels(this.projects));
  /** What the chosen project has, or all of them together. Null until every part of it is known: a part is a wrong number. */
  sum = $derived.by((): Measured | null => {
    if (!this.library) return null;
    let sum = NOTHING;
    for (const { id } of this.projects) {
      const one = this.measured[id];
      if (this.projectId !== null && this.projectId !== id) continue;
      if (!one) return null;
      sum = added(sum, one);
    }
    return sum;
  });
  /** Another word when there are other files, or one was written again. */
  mark = $derived(this.sum && `${this.projectId} ${this.sum.files} ${this.sum.bytes} ${this.sum.newest}`);
  searching = $derived(this.query.trim() !== '');
  /** The file browser stands where the list is otherwise; over the whole width while none of its files is open. */
  inFiles = $derived(this.kind === 'file' && !this.searching);
  quiet = $derived(new Set(this.info?.preferences.quiet));
  /** Projects to help with. A folder inside a lost one comes back together with it. */
  lost = $derived.by(() => {
    const all = this.projects.filter((one) => needsHelp(one) && !this.quiet.has(one.id));
    return all.filter((one) => !all.some((other) => other !== one && other.folder && one.folder?.startsWith(other.folder) && /[\\/]/.test(one.folder.charAt(other.folder.length))));
  });

  async start(): Promise<void> {
    on('progress', (value) => (this.progress = value));
    on('indexed', (value) => {
      this.indexed = value;
      if (value.done < value.total) return;
      // How much was said is known now, and what each command was for.
      this.round++;
      this.looks++;
      void this.attempt(() => this.look());
    });
    // Any other Escape reaches the viewer by itself.
    on('escape', () => {
      if (document.activeElement instanceof HTMLIFrameElement) this.viewer = null;
    });
    on('ended', () => void this.#told().then(() => this.refresh()));
    on('closing', () => {
      if (!this.busy) return void host.close(true);
      this.#closing = true;
      this.question = {
        title: 'Sienna isn’t finished yet', text: `${this.busy}. If you close the window, that goes on without it, and Sienna tells you how it went when you open it again.`,
        yes: 'Close the window', run: () => host.close(true), no: 'Keep it open', refuse: () => this.#stay(),
      };
    });
    on('update', (update) => (this.update = update));
    [this.info, this.update] = await Promise.all([host.info(), host.update()]);
    // From the start, also when the first look fails or counting takes long.
    window.addEventListener('focus', () => void ((this.library || this.broken) && this.refresh(true)));
    void this.#keepOn(REST_EVERY, async () => void ((this.library || this.broken) && (await this.refresh())));
    void this.#keepOn(FILES_EVERY, async () => void ((this.lists?.counted || this.results) && (await this.#measure())));
    this.library = await service.scan();
    void this.#recovered();
    void this.#told();
    this.#begin();
    await this.look();
  }

  /** The first page: the project that needs help, or the one used last. Someone new has none until Claude Code is used. */
  #begin(): void {
    const first = this.lost[0] ?? this.projects[0];
    if (first && this.view.at === 'start') this.view = { at: 'project', projectId: first.id };
  }
  async #recovered(): Promise<void> {
    for (const { title, error } of await service.recovered()) {
      if (error === null) this.say({ text: 'A change was cut off half-way, so everything was put back', detail: title });
      else this.say({ text: `Cut off half-way: ${title}`, detail: error, failed: true, action: { label: 'Open Changes', to: 'changes', run: () => this.open({ at: 'changes' }) } });
    }
  }

  /** How changes ended whose window was closed before. */
  async #told(): Promise<void> {
    const { running, ended } = await host.earlier();
    this.#earlier = running;
    this.#rest();
    for (const { method, answer } of ended) {
      if (!answer.ok) this.say({ text: 'This went wrong after you closed the window', detail: answer.error, failed: true });
      else if (answer.value && typeof answer.value === 'object' && 'title' in answer.value) this.done(answer.value as Outcome, true);
      else if (method !== 'forget') this.say({ text: method === 'undo' ? 'Undone' : 'Conversation saved', stays: true });
    }
  }
  /** The window stays open. Asked to close again, it asks again. */
  #stay(): void {
    this.#closing = false;
    void host.close(false);
  }
  /** When nothing goes on any more, there is no reason left to ask. */
  #rest(): void {
    if (this.busy) return;
    this.progress = null;
    if (!this.#closing) return;
    this.question = null;
    this.#stay();
  }

  /** Does something again and again while someone looks and nothing is being changed. */
  async #keepOn(every: number, work: () => Promise<void>): Promise<void> {
    for (let pause = every; ; ) {
      await wait(pause);
      if (document.hidden || this.busy) continue;
      const began = performance.now();
      await work().catch(() => undefined);
      pause = Math.min(LONGEST_PAUSE, Math.max(every, 20 * (performance.now() - began)));
    }
  }

  /** Reads the disk again. Says nothing when nothing changed. */
  async refresh(back = false): Promise<void> {
    try {
      const library = await service.scan(back);
      void this.#recovered();
      const differs = (but: (project: Project) => Project): boolean => JSON.stringify({ ...library, projects: library.projects.map(but) }) !== JSON.stringify(this.library && { ...this.library, projects: this.library.projects.map(but) });
      const changed = differs(steady);
      const due = back || performance.now() - this.#openedAt > OPEN_EVERY;
      if (changed) {
        // While Claude works, a conversation grows all the time. What is worked out from everything together waits for more than that.
        const more = due || differs(calm);
        await this.#count(library.projects);
        this.library = library;
        if (more) this.round++;
        this.#begin();
      }
      this.broken = '';
      // Not every change shows in the sums of a project.
      if (!changed && !due) return;
      if (due) this.#openedAt = performance.now();
      this.looks++;
      await this.look();
    } catch (error) {
      this.broken = (error as Error).message;
    }
  }

  /** The person wants to be sure: every file is asked about again, and everything on screen is read anew. */
  async renew(): Promise<void> {
    if (this.renewing === 'reading') return;
    this.renewing = 'reading';
    // Often it is done at once, which nobody would see.
    const [measured] = await Promise.all([this.attempt(() => service.measured(this.projectId ?? undefined, true)), wait(600)]);
    if (measured) this.#take(measured);
    this.round++;
    await this.refresh(true);
    this.renewing = measured && !this.broken ? 'done' : '';
    await wait(SAID_FOR);
    if (this.renewing === 'done') this.renewing = '';
  }

  /** Fills the list for the current question and project. */
  async look(): Promise<void> {
    const mine = ++this.#asked;
    if (this.searching) this.#before ??= { kind: this.kind, noteType: this.noteType };
    else if (this.#before) this.#searched(this.#before);
    const { query, projectId } = this;
    if (query.trim()) {
      void this.#count();
      const listed = this.mark ?? '';
      const results = await service.search(query, projectId ?? undefined);
      if (mine === this.#asked) [this.results, this.#listed] = [results, listed];
    } else {
      const show = async (count: boolean): Promise<boolean> => {
        const lists = await service.browse(projectId ?? undefined, count);
        if (mine !== this.#asked) return false;
        this.results = null;
        this.lists = lists;
        this.#take(lists.measured);
        if (this.library) this.library = { ...this.library, projects: lists.projects };
        this.#listedOf = lists.counted ? projectId : undefined;
        if (lists.counted) this.#listed = this.mark ?? '';
        return true;
      };
      // Notes and conversations at once, then how many files there are. Each file is asked about while all that is on screen.
      if (this.#listedOf !== projectId && !(await show(false))) return;
      await this.#count();
      if (mine === this.#asked) await show(true);
    }
  }
  /** The menu names every project, and a page can be open during a search: their numbers go on, whatever the lists are of. */
  async #measure(): Promise<void> {
    this.#take(await service.measured(this.projectId ?? undefined));
    if (this.mark !== null && this.mark !== this.#listed) await this.look();
  }
  #take(measured: Record<string, Measured>): void {
    const next = { ...this.measured, ...measured };
    if (JSON.stringify(next) !== JSON.stringify(this.measured)) this.measured = next;
  }

  /** How many files there are in every project nobody has counted yet: first in the one that is looked at, then as they were used. */
  #count(projects = this.projects): Promise<void> {
    return (this.#naming ??= this.#countNames(projects).finally(() => ([this.#naming, this.counting] = [null, null])));
  }
  async #countNames(projects: Project[]): Promise<void> {
    const open = this.projectId ?? whereOf(this.view).projectId;
    const ids = projects.map((one) => one.id).filter((id) => !this.measured[id]).sort((a, b) => Number(b === open) - Number(a === open));
    for (const [done, id] of ids.entries()) {
      this.counting = { done, total: ids.length };
      const found = await service.tally(id).catch(() => null); // Gone since. If not, the next look has it.
      if (found && !this.measured[id]) this.measured = { ...this.measured, [id]: found };
    }
  }

  project(id: string): Project | undefined {
    return this.projects.find((one) => one.id === id);
  }
  name(id: string): string {
    return this.names.get(id) ?? this.project(id)?.name ?? id;
  }
  /** What people call the project in this folder. */
  nameOf = (folder: string): string => {
    const its = this.library?.projects.find((one) => one.folder === folder);
    return its ? this.name(its.id) : this.tidy(folder);
  };
  tidy(folder: string): string {
    return tidy(folder, this.library?.homeDir ?? '');
  }

  short(text: string, projectId: string | undefined): string {
    return shorter(text, (projectId && this.project(projectId)?.folder) || '', this.library?.homeDir ?? '');
  }

  /** `walking`: from one to the next with the arrow keys, which is no step for Back. */
  open(view: View, walking = false): void {
    const { listing } = this;
    this.listing = false;
    if (sameView(view, this.view)) return;
    if (!walking) this.trail = [...this.trail, { ...this.#here(), listing }].slice(-60);
    this.#enter(view);
  }
  /** Goes on in the file browser, from where it is. */
  browse(change: Partial<Browsing> = {}): void {
    const next: Browsing = { ...this.browsing, ...change };
    // Another way to look at the same place is not a step: Back leads to where you were before.
    if (this.view.at === 'files' && JSON.stringify(next.place) === JSON.stringify(this.view.place)) this.#enter(next);
    else this.open(next);
  }
  back(): void {
    const last = this.trail.at(-1);
    this.trail = this.trail.slice(0, -1);
    this.listing = last?.listing ?? false;
    if (!last || last.view.at === 'start') return this.#enter(this.projects[0] ? { at: 'project', projectId: this.projects[0].id } : { at: 'start' });
    if (!this.searching) {
      [this.kind, this.noteType] = [last.kind, last.noteType];
      this.#scope(last.projectId);
    }
    this.browsing = last.browsing;
    this.#enter(last.view);
  }
  #here(): Step {
    return { view: this.view, kind: this.kind, noteType: this.noteType, projectId: this.projectId, browsing: this.browsing };
  }
  /** Shows a page, and keeps the list beside it in step. */
  #enter(view: View): void {
    this.view = view;
    this.viewer = null;
    if (view.at === 'files') {
      this.browsing = view;
      if (this.searching) return;
      [this.kind, this.noteType] = ['file', null];
      this.#scope(view.place.projectId);
    } else if (this.inFiles && view.at !== 'file') this.kind = view.at === 'conversation' || view.at === 'note' ? view.at : 'all';
    else if (this.inFiles && view.at === 'file' && this.browsing.show === 'folders') {
      // The folder beside it is the one it is in, and the menu says so.
      this.browsing = { ...this.browsing, place: placeOf(view) };
      this.#scope(view.projectId);
    }
  }
  #scope(projectId: string | null): void {
    if (projectId === this.projectId) return;
    this.projectId = projectId;
    void this.attempt(() => this.look());
  }
  /** After a search, the list is what it was before. */
  #searched({ kind, noteType }: Pick<Step, 'kind' | 'noteType'>): void {
    this.#before = null;
    [this.kind, this.noteType] = [kind, noteType];
    const { view, browsing: { place, show, only } } = this;
    if (view.at === 'files') this.#enter({ ...view });
    else if (kind === 'file' && view.at !== 'file') this.#enter(view);
    else if (kind === 'file' && view.at === 'file') {
      // Found somewhere else than the list is of, or of another sort: the list goes where the file is.
      const found = this.results?.files.find(({ item }) => this.isOpen(item))?.item as ScratchFile | undefined;
      const listed = !found || (show === 'gallery' ? /^(image|video|audio|pdf)$/.test(found.look) : !only || sortOf(found) === only);
      if (place.projectId !== this.projectId || !isBelow(view, place) || !listed) this.browsing = { ...this.browsing, show: 'folders', only: null };
      this.#enter(view);
    }
  }

  /** What the list shows. Files have a browser of their own. */
  choose(kind: Kind, noteType: string | null = null): void {
    if (this.searching || kind !== 'file') {
      const leaving = !this.searching && this.view.at === 'files';
      this.listing = true;
      if (leaving) this.trail = [...this.trail, this.#here()];
      [this.kind, this.noteType] = [kind, noteType];
      if (leaving) this.view = this.#lastPage();
      return;
    }
    const { view, projectId } = this;
    if (view.at === 'files') return this.browse({ show: 'folders', only: null });
    // From a file, the browser opens where that file is.
    this.open({ ...this.browsing, show: 'folders', only: null, place: view.at === 'file' ? placeOf(view) : this.browsing.place.projectId === projectId ? this.browsing.place : { ...TOP, projectId } });
  }
  #lastPage(): View {
    const last = this.trail.findLast(({ view }) => view.at !== 'files' && view.at !== 'start' && (this.projectId === null || !('projectId' in view) || view.projectId === this.projectId));
    const projectId = this.projectId ?? this.projects[0]?.id;
    return last?.view ?? (projectId ? { at: 'project', projectId } : { at: 'start' });
  }

  isOpen(item: Item): boolean {
    const { view } = this;
    if (view.at === 'note') return item.kind === 'note' && item.projectId === view.projectId && item.file === view.file;
    if (view.at === 'conversation') return item.kind === 'conversation' && item.sessionId === view.sessionId && item.projectId === view.projectId;
    return view.at === 'file' && item.kind === 'file' && item.sessionId === view.sessionId && item.projectId === view.projectId && item.area === view.area && item.file === view.file && (!view.path || item.path === view.path);
  }
  within(projectId: string | null): void {
    if (this.inFiles) return this.browse({ place: { ...TOP, projectId } });
    // First, so that Back knows the list as it was.
    if (projectId !== null && !this.searching) this.open({ at: 'project', projectId });
    else this.listing = true;
    this.projectId = projectId;
    this.lists = null;
    void this.attempt(() => this.look());
  }

  say(toast: Omit<Toast, 'id'>): void {
    const id = ++this.#toast;
    this.toasts = [...this.toasts.slice(-2), { id, ...toast }];
  }
  hush(id: number): void {
    this.toasts = this.toasts.filter((one) => one.id !== id);
  }
  fail(error: unknown): void {
    this.say({ text: (error as Error).message, failed: true });
  }
  /** Runs something and reports a failure in plain words instead of losing it. */
  async attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      this.fail(error);
      return undefined;
    }
  }
  /** The same for what changes files. It is on screen for as long as it takes, on every page. */
  async work<T>(doing: string, run: () => Promise<T>): Promise<T | undefined> {
    this.#doing = [...this.#doing, doing];
    const result = await this.attempt(run);
    this.#doing = this.#doing.toSpliced(this.#doing.indexOf(doing), 1);
    this.#rest();
    return result;
  }
  /** A change with a page of its own, which shows how it ended. The person may have left it by then, and is told where they are now. */
  async change(doing: string, run: () => Promise<Outcome>): Promise<Outcome | undefined> {
    const { view } = this;
    const outcome = await this.work(doing, run);
    if (!outcome) return undefined;
    const left = view !== this.view;
    if (left) {
      await this.refresh();
      this.settle();
    }
    if (left || (this.listing && matchMedia(ONE_AT_A_TIME).matches)) this.done(outcome);
    return left ? undefined : outcome;
  }

  /** True once it is undone. */
  async undo(id: string, what: string): Promise<boolean> {
    const done = await this.work(`Undoing “${what}”`, async () => {
      const { stayed, aside } = await service.undo(id);
      await this.refresh();
      this.settle();
      const named = (files: string[]): string => {
        const names = files.map((file) => file.split(/[\\/]/).at(-1) ?? '');
        return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
      };
      const left = [
        ...(stayed.length ? [`Changed since, so left where it is: ${named(stayed)}`] : []),
        ...(aside.length ? [`Newer, but the earlier one has its place again, so it is kept with this change: ${named(aside)}`] : []),
      ];
      this.say({ text: 'Undone', detail: [what, ...left].join('. ') });
      return true;
    });
    return done === true;
  }
  done(outcome: Outcome, stays = false): void {
    const { activityId: id, file } = outcome;
    const action = id ? { label: 'Undo', run: () => void this.undo(id, outcome.title) } : file ? { label: 'Show', run: () => void this.attempt(() => host.show(file)) } : null;
    this.say({ text: outcome.title, detail: outcome.detail, stays, ...(action && { action }) });
  }
  /** After a change, whatever was open may be gone. */
  settle(): void {
    const { view } = this;
    const there = (one: View): boolean => {
      const { projectId = null } = whereOf(one);
      return projectId === null || this.project(projectId) !== undefined;
    };
    const kept = (one: Browsing): Browsing => (there(one) ? one : { ...one, place: TOP });
    this.browsing = kept(this.browsing);
    if (this.projectId !== null && !this.project(this.projectId)) this.#scope(null);
    this.trail = this.trail.filter((one) => there(one.view)).map((one) => ({ ...one, browsing: kept(one.browsing), projectId: one.projectId === null || this.project(one.projectId) ? one.projectId : null }));
    if (!there(view)) this.back();
  }

  async remove(projectId: string, item: Parameters<typeof service.remove>[1]): Promise<void> {
    const outcome = await service.remove(projectId, item);
    // What was removed is not a place to go back to.
    const gone = (view: View): boolean => {
      const where = whereOf(view);
      return where.projectId === projectId && (item === 'project' || ('session' in item ? where.sessionId === item.session : view.at === 'note' && view.file === item.note));
    };
    const kept = (one: Browsing): Browsing => (gone(one) ? { ...one, place: { ...TOP, projectId } } : one);
    this.browsing = kept(this.browsing);
    this.trail = this.trail.filter((one) => !gone(one.view)).map((one) => ({ ...one, browsing: kept(one.browsing) }));
    await this.refresh();
    this.back();
    this.settle();
    this.done(outcome);
  }
  async setQuiet(projectId: string, quiet: boolean): Promise<void> {
    if (!this.info) return;
    const list = new Set(this.info.preferences.quiet);
    if (quiet) list.add(projectId);
    else list.delete(projectId);
    this.info = { ...this.info, preferences: await host.setPreferences({ quiet: [...list] }) };
  }
  async restore(): Promise<void> {
    const file = await this.attempt(() => host.chooseBackup());
    if (file) this.open({ at: 'restore', file });
  }
}

/** Files are counted later than the rest, which is not a change on disk. */
const steady = (project: Project): Project => ({ ...project, files: 0, scratchpadBytes: 0 });
/** The same project, whatever was added to its conversations. */
const calm = (project: Project): Project => ({ ...steady(project), conversationBytes: 0, lastUsed: 0 });

export const needsHelp = (project: Project): boolean => (project.folderState === 'missing' && project.notes + project.conversations > 0) || project.memoryLink?.broken === true;

export const store = new Store();
