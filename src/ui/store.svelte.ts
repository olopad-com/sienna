import type { BackupScope, Item, ItemKind, Library, Outcome, Progress, Project, SearchResult } from '../core/types.ts';
import type { AppInfo } from '../shared/api.ts';
import { host, on, service } from './api.svelte.ts';
import { labels, tidy } from './words.ts';

export type Kind = 'all' | ItemKind;
export type View =
  | { at: 'start' }
  | { at: 'project'; projectId: string }
  | { at: 'note'; projectId: string; file: string }
  | { at: 'conversation'; projectId: string; sessionId: string; message: number | null }
  | { at: 'file'; projectId: string; sessionId: string; file: string }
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
  action?: { label: string; run: () => void; /** Not offered on the page it leads to. */ to?: View['at'] };
}

export interface Question {
  title: string;
  text: string;
  yes: string;
  run: () => Promise<void>;
}

type Lists = Awaited<ReturnType<typeof service.browse>>;

export const viewOf = (item: Item, message: number | null = null): View =>
  item.kind === 'note'
    ? { at: 'note', projectId: item.projectId, file: item.file }
    : item.kind === 'conversation'
      ? { at: 'conversation', projectId: item.projectId, sessionId: item.sessionId, message }
      : { at: 'file', projectId: item.projectId, sessionId: item.sessionId, file: item.file };

const sameView = (a: View, b: View): boolean => JSON.stringify(a) === JSON.stringify(b);

class Store {
  info = $state.raw<AppInfo | null>(null);
  library = $state.raw<Library | null>(null);
  broken = $state('');
  query = $state('');
  kind = $state<Kind>('all');
  projectId = $state<string | null>(null);
  lists = $state.raw<Lists | null>(null);
  results = $state.raw<SearchResult | null>(null);
  view = $state.raw<View>({ at: 'start' });
  trail = $state.raw<View[]>([]);
  toasts = $state<Toast[]>([]);
  question = $state.raw<Question | null>(null);
  progress = $state.raw<Progress | null>(null);
  indexed = $state.raw({ done: 0, total: 0 });
  update = $state.raw<{ version: string } | null>(null);
  /** Goes up whenever what is on disk has changed. */
  round = $state(0);
  #asked = 0;
  #toast = 0;

  projects = $derived(this.library?.projects ?? []);
  names = $derived(labels(this.projects));
  searching = $derived(this.query.trim() !== '');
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
      if (value.done === value.total && this.searching) void this.look();
    });
    this.info = await host.info();
    this.library = await service.scan();
    void this.#recovered();
    const first = this.lost[0] ?? this.projects[0];
    if (first) this.view = { at: 'project', projectId: first.id };
    await this.look();
    void host.update().then((found) => (this.update = found), () => undefined);
    window.addEventListener('focus', () => void this.refresh());
    setInterval(() => document.visibilityState === 'visible' && !this.progress && void this.refresh(), 20_000);
  }

  async #recovered(): Promise<void> {
    for (const { title, error } of await service.recovered()) {
      if (error === null) this.say({ text: 'A change was cut off half-way, so everything was put back', detail: title });
      else this.say({ text: `Cut off half-way: ${title}`, detail: error, failed: true, action: { label: 'Open Changes', to: 'changes', run: () => this.open({ at: 'changes' }) } });
    }
  }

  /** Reads the disk again. Says nothing when nothing changed. */
  async refresh(): Promise<void> {
    try {
      const library = await service.scan();
      void this.#recovered();
      if (JSON.stringify({ ...library, projects: library.projects.map(steady) }) !== JSON.stringify(this.library && { ...this.library, projects: this.library.projects.map(steady) })) {
        this.library = library;
        this.round++;
      }
      this.broken = '';
      await this.look();
    } catch (error) {
      this.broken = (error as Error).message;
    }
  }

  /** Fills the list for the current question and project. */
  async look(): Promise<void> {
    const mine = ++this.#asked;
    const { query, projectId } = this;
    if (query.trim()) {
      const results = await service.search(query, projectId ?? undefined);
      if (mine === this.#asked) this.results = results;
    } else {
      const show = async (count: boolean): Promise<boolean> => {
        const lists = await service.browse(projectId ?? undefined, count);
        if (mine !== this.#asked) return false;
        this.results = null;
        this.lists = lists;
        if (this.library) this.library = { ...this.library, projects: lists.projects };
        return true;
      };
      // Notes and conversations at once; the scratchpad is counted while they are on screen.
      if (await show(false)) await show(true);
    }
  }

  project(id: string): Project | undefined {
    return this.projects.find((one) => one.id === id);
  }
  name(id: string): string {
    return this.names.get(id) ?? this.project(id)?.name ?? id;
  }
  tidy(folder: string): string {
    return tidy(folder, this.library?.homeDir ?? '');
  }

  /** A path or command as short as it can be: inside the project, or from the home folder. */
  short(text: string, projectId: string | undefined): string {
    const folder = projectId && this.project(projectId)?.folder;
    const inside = folder ? text.replaceAll(`${folder}/`, '').replaceAll(`${folder}\\`, '') : text;
    return this.library ? inside.replaceAll(`${this.library.homeDir}/`, '~/') : inside;
  }

  open(view: View): void {
    if (sameView(view, this.view)) return;
    this.trail = [...this.trail, this.view].slice(-40);
    this.view = view;
  }
  back(): void {
    const last = this.trail.at(-1);
    this.trail = this.trail.slice(0, -1);
    if (last && last.at !== 'start') this.view = last;
    else if (this.projects[0]) this.view = { at: 'project', projectId: this.projects[0].id };
    else this.view = { at: 'start' };
  }
  isOpen(item: Item): boolean {
    const { view } = this;
    if (view.at === 'note') return item.kind === 'note' && item.projectId === view.projectId && item.file === view.file;
    if (view.at === 'conversation') return item.kind === 'conversation' && item.sessionId === view.sessionId && item.projectId === view.projectId;
    return view.at === 'file' && item.kind === 'file' && item.sessionId === view.sessionId && item.file === view.file;
  }
  within(projectId: string | null): void {
    this.projectId = projectId;
    this.lists = null;
    if (projectId !== null && !this.searching) this.open({ at: 'project', projectId });
    void this.look();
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
    } finally {
      this.progress = null;
    }
  }

  /** True once it is undone. */
  async undo(id: string, what: string): Promise<boolean> {
    const done = await this.attempt(async () => {
      const stayed = (await service.undo(id)).map((file) => file.split(/[\\/]/).at(-1) ?? '');
      await this.refresh();
      this.settle();
      const names = stayed.length > 3 ? `${stayed.slice(0, 2).join(', ')} and ${stayed.length - 2} more` : stayed.join(', ');
      this.say({ text: 'Undone', detail: stayed.length ? `${what}. Changed since, so left where it is: ${names}` : what });
      return true;
    });
    return done === true;
  }
  done(outcome: Outcome): void {
    const { activityId: id } = outcome;
    this.say({ text: outcome.title, detail: outcome.detail, ...(id ? { action: { label: 'Undo', run: () => void this.undo(id, outcome.title) } } : {}) });
  }
  /** After a change, whatever was open may be gone. */
  settle(): void {
    const { view } = this;
    if (this.projectId !== null && !this.project(this.projectId)) this.within(null);
    this.trail = this.trail.filter((one) => !('projectId' in one) || this.project(one.projectId));
    if ('projectId' in view && !this.project(view.projectId)) this.back();
  }

  async remove(projectId: string, item: Parameters<typeof service.remove>[1]): Promise<void> {
    const outcome = await service.remove(projectId, item);
    if (item === 'project') {
      if (this.projectId === projectId) this.projectId = null;
      this.trail = [];
      this.view = { at: 'start' };
    }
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

export const needsHelp = (project: Project): boolean => (project.folderState === 'missing' && project.notes + project.conversations > 0) || project.memoryLink?.broken === true;

export const store = new Store();
