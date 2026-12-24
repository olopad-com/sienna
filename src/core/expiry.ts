/**
 * What goes by itself, and when. Claude Code deletes a conversation that nobody
 * went on with, and its scratchpad with it. The system clears its temp folder.
 * Both come by now and then, so every date is the earliest one: "from", never "on".
 *
 * How this was checked is in docs/how-claude-stores-things.md.
 */
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isFolder } from './files.ts';
import { isInside, realPath } from './paths.ts';

export const DAY = 86_400_000;
const TMPFS = 0x01021994;
const USUAL_DAYS = 30;

/** How long Claude Code keeps a conversation nobody goes on with. */
export interface Keeping {
  /** In days; null while its clean-up stands still. */
  days: number | null;
  /** The same for those of the desktop app, which are kept unless someone asked for a limit. */
  desktop: number | null;
  /** The project folder whose settings say so. They count for every project as soon as Claude is started there. */
  by: string | null;
  /** The settings file because of which it stands still. */
  paused: string | null;
}

type Asked = { days?: number; desktop?: number; wrong?: true };

/** What a settings file says about it. Claude Code stops deleting where it can't be sure what is wanted. */
async function asked(file: string): Promise<Asked> {
  let text: string;
  try {
    await fsp.stat(file); // Opening something in Documents makes macOS ask the person, looking whether it is there does not.
    text = await fsp.readFile(file, 'utf8');
  } catch (error) {
    // A link that leads nowhere counts as no file.
    return ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') ? {} : { wrong: true };
  }
  if (!text.trim()) return {};
  try {
    const { cleanupPeriodDays: days, desktopSessionCleanupPeriodDays: desktop } = { ...(JSON.parse(text.replace(/^\ufeff/, '')) as Record<string, unknown> | null) };
    if ([days, desktop].some((one) => one !== undefined && !(Number.isInteger(one) && (one as number) >= 1))) return { wrong: true };
    return { days: days as number | undefined, desktop: desktop as number | undefined };
  } catch {
    return { wrong: true };
  }
}

/** Where an organisation puts settings that nobody can overrule. */
export const managedFolder = (): string =>
  process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : process.platform === 'win32' ? path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'ClaudeCode') : '/etc/claude-code';

/** `folders`: every project's, as one short period anywhere counts for all of them. */
export async function keeping(configDir: string, folders: string[], managedDir = managedFolder()): Promise<Keeping> {
  const more = (await fsp.readdir(path.join(managedDir, 'managed-settings.d')).catch(() => [])).filter((one) => one.endsWith('.json')).sort();
  const managed = await Promise.all([path.join(managedDir, 'managed-settings.json'), ...more.map((one) => path.join(managedDir, 'managed-settings.d', one))].map(asked));
  const own = path.join(configDir, 'settings.json');
  const user = await asked(own);
  const ordered = { days: managed.findLast((one) => one.days)?.days, desktop: managed.findLast((one) => one.desktop)?.desktop };
  // Those of the desktop app go when they are older than both periods.
  const withDesktop = (days: number): number | null => ((desktop) => (desktop ? Math.max(days, desktop) : ordered.days ? days : null))(ordered.desktop ?? user.desktop);
  if (ordered.days) return { days: ordered.days, desktop: withDesktop(ordered.days), by: null, paused: null };
  if (user.wrong) return { days: null, desktop: null, by: null, paused: own };

  const asking = [...new Set(folders)].sort().map(async (folder): Promise<[string, number | undefined]> => {
    const [local, shared] = await Promise.all(['settings.local.json', 'settings.json'].map((name) => asked(path.join(folder, '.claude', name))));
    // Where these are wrong, a session started there deletes nothing.
    return [folder, local?.wrong || shared?.wrong ? undefined : (local?.days ?? shared?.days)];
  });
  let [days, by]: [number, string | null] = [user.days ?? USUAL_DAYS, null];
  for (const [folder, here] of await Promise.all(asking)) if (here && here < days) [days, by] = [here, folder];
  return { days, desktop: withDesktop(days), by, paused: null };
}

/** What the system does with a temp folder. */
export interface Clearing {
  /** Milliseconds after which it deletes what was neither read nor changed; null when it doesn't. */
  after: number | null;
  /** False when nothing says what it does. */
  known: boolean;
  /** A restart empties it. */
  restart: boolean;
}

export async function clearing(root: string): Promise<Clearing> {
  if (process.platform === 'darwin') return onMac(root);
  // What someone keeps elsewhere is no business of what clears the temp folder.
  const elsewhere = !(process.platform === 'linux' ? ['/tmp', '/var/tmp'] : [os.tmpdir(), realPath(os.tmpdir())]).some((one) => isInside(root, one));
  if (process.platform !== 'linux') return { after: null, known: elsewhere, restart: false };
  const inMemory = await fsp.statfs(path.dirname(root)).then((stat) => stat.type === TMPFS, () => false);
  const unknown = { after: null, known: elsewhere, restart: inMemory };
  if (!(await isFolder('/run/systemd/system'))) return unknown;
  const [rules, timer, own, ownTimer] = await Promise.all([
    run('systemd-tmpfiles', '--cat-config'),
    run('systemctl', 'show', 'systemd-tmpfiles-clean.timer', '-p', 'LoadState,ActiveState'),
    // Anyone can have rules of their own, too.
    run('systemd-tmpfiles', '--user', '--cat-config'),
    run('systemctl', '--user', 'show', 'systemd-tmpfiles-clean.timer', '-p', 'ActiveState'),
  ]);
  if (rules === null || timer === null) return unknown;
  const active = (one: string | null): boolean => /^ActiveState=active$/m.test(one ?? '');
  const asked = [ruleFor(rules, root), ruleFor((own ?? '').replace(/%([hCSLt])/g, (_, letter: string) => ownFolder(letter)), root)];
  const restart = inMemory || asked.some((one) => one.boot);
  const ages = asked.filter((_, i) => active(i ? ownTimer : timer)).map((one) => one.age);
  const some = ages.filter((one) => typeof one === 'number');
  return { after: ages.includes(undefined) || !some.length ? null : Math.min(...some), known: !ages.includes(undefined), restart };
}

/** What these letters stand for in someone's own rules. */
function ownFolder(letter: string): string {
  const { XDG_CACHE_HOME, XDG_STATE_HOME, XDG_RUNTIME_DIR = '' } = process.env;
  const state = XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return { h: os.homedir(), C: XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), S: state, L: path.join(state, 'log'), t: XDG_RUNTIME_DIR }[letter] ?? '';
}

function onMac(root: string): Clearing {
  // From Apple's own source: a nightly job deletes what was not read or changed for "3 days", which `find` counts as four full ones. It came with macOS 14.
  if (/^\/private\/tmp(\/|$)/.test(root)) return Number.parseInt(os.release()) >= 23 ? { after: 4 * DAY, known: true, restart: true } : { after: null, known: false, restart: true };
  if (/^\/private\/var\/folders\//.test(root)) return { after: 3 * DAY, known: true, restart: true };
  return { after: null, known: true, restart: false };
}

/** Asks a program of the system. An AppImage brings libraries of its own, which must not get into that. */
const run = (program: string, ...args: string[]): Promise<string | null> =>
  new Promise((resolve) => {
    const { HOME = '', XDG_RUNTIME_DIR = '' } = process.env;
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/run/current-system/sw/bin', LC_ALL: 'C', SYSTEMD_COLORS: '0', HOME, XDG_RUNTIME_DIR };
    execFile(program, args, { env, timeout: 4000, maxBuffer: 16 << 20 }, (error, text) => resolve(error ? null : text));
  });

interface Rule {
  type: string;
  age: string;
  /** As written. Of two lines for the same one only the first counts, unless they ask for the same. Different patterns for one folder all count. */
  path: string;
  /** Everything else that can differ. */
  rest: string;
  /** Only looked at when the system starts. */
  atBoot: boolean;
}
/** The program keeps lines that make something apart from those about what is there. Only the latter, and a few more, have patterns: elsewhere a star is a star. */
const [MAKES, FINDS, MORE] = ['dDvqQCfFpLcb', 'wexXrR', 'mzZtTaAhH'];

/**
 * What the rules of systemd-tmpfiles say about the files somewhere below a folder. The rule that is
 * nearest to them counts. `age` is null when they are kept, and undefined when it can't be told.
 */
export function ruleFor(rules: string, folder: string): { age: number | null | undefined; boot: boolean } {
  const way = folder.split('/').filter(Boolean);
  const along: Rule[][] = way.map(() => []);
  let unsure = false;
  let emptied = false;
  for (const line of rules.split('\n')) {
    const [type = '', written = '', mode = '-', user = '-', group = '-', age = '-'] = (line.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+/g) ?? []).map((one) => one.replace(/^(["'])(.*)\1$/, '$2'));
    if (!/^[A-Za-z]/.test(type)) continue;
    const pattern = (FINDS + MORE).includes(type.charAt(0));
    const all = pattern ? spread(written) : [written];
    for (const parts of all.map(fill)) {
      const same = (part: string, i: number): boolean => (part.includes('\0') || pattern ? matches(part, way[i] ?? '') : part === way[i]);
      if (!parts?.length || !parts.slice(0, way.length).every(same)) continue;
      const unsettled = parts.some((part) => part.includes('\0'));
      // A rule about something in there, or one that is only settled on the way, or that not all versions read alike: too much to follow.
      if (parts.length > way.length || unsettled || all.length > 1) {
        unsure ||= !type.includes('!');
        emptied ||= /^[DR]/.test(type) && !unsettled && parts.slice(way.length).every((part) => part === '*');
      } else along[parts.length - 1]?.push({ type: type.charAt(0), age, path: parts.join('/'), rest: `${mode} ${user} ${group} ${age}`, atBoot: type.includes('!') });
    }
  }

  // Newer versions spare what a nearer rule protects, older ones do not, so that is not promised.
  const boot = emptied || along.some((here) => [MAKES, FINDS].some((kind) => firsts(here, kind).some(({ type }) => type === 'D' || type === 'R')));
  // With an age of its own, such a line is about what is in the folder after all.
  if (unsure || along.flat().some((one) => one.type === 'X' && !one.atBoot && one.age !== '-')) return { age: undefined, boot };
  const nearest = along.map((here) => here.filter((one) => !one.atBoot)).findLast((here) => here.some((one) => one.type !== 'X')) ?? [];
  const ages = [...firsts(nearest, MAKES).filter((one) => 'dDvqQC'.includes(one.type)), ...firsts(nearest, FINDS).filter((one) => 'exrR'.includes(one.type))].map((one) => ageOf(one.age));
  if (ages.includes(undefined) || nearest.some((one) => one.type === 'X')) return { age: undefined, boot };
  const some = ages.filter((one) => typeof one === 'number');
  return { age: some.length ? Math.min(...some) : null, boot };
}
const firsts = (rules: Rule[], kind: string): Rule[] => rules.filter((one) => {
  if (!kind.includes(one.type)) return false;
  const first = rules.find((other) => kind.includes(other.type) && other.path === one.path);
  return first === one || first?.rest === one.rest;
});

const SETS: Record<string, string> = { digit: '0-9', alpha: 'a-zA-Z', alnum: 'a-zA-Z0-9', lower: 'a-z', upper: 'A-Z' };

/** `/tmp/{a,b}` is one line for two paths. */
function spread(written: string): string[] {
  const [whole, start = '', one = '', end = ''] = /^(.*?)\{([^{}]*)\}(.*)$/.exec(written) ?? [];
  return whole === undefined ? [written] : one.split(',').flatMap((part) => spread(start + part + end));
}

/** A path of a rule in its parts, with \0 for what only the system can fill in. Null when it leads elsewhere. */
function fill(written: string): string[] | null {
  const plain = written.replace(/\[:([a-z]+):\]/g, (all, name: string) => SETS[name] ?? all).replace(/\[[^\]/]*\[[:.=][^/]*?\]\]/g, '\0');
  const filled = plain.replace(/\\(x[\da-f]{2}|[0-7]{3}|.)/gi, (_, code: string) => (/^x[2-7]/i.test(code) ? String.fromCharCode(Number.parseInt(code.slice(1), 16)) : '\0')).replace(/%(.)/g, (_, letter: string) => ({ T: '/tmp', V: '/var/tmp', '%': '%' })[letter] ?? '\0');
  return filled.startsWith('/') ? filled.split('/').filter(Boolean) : null;
}

function matches(pattern: string, name: string): boolean {
  if (name.startsWith('.') && !/^[.\0]/.test(pattern)) return false; // A star is not for what is hidden.
  const source = pattern.replace(/\[[^\]]+\]|[^]/g, (one) =>
    one === '*' || one === '\0' ? '.*' : one === '?' ? '.' : one.length > 1 ? `[${one.slice(1, -1).replace(/^!/, '^').replace(/[\\[\]]/g, '\\$&')}]` : one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  try {
    return new RegExp(`^${source}$`).test(name);
  } catch {
    return true; // Then it is not settled either way, and no date is given.
  }
}

const UNITS: [RegExp, number][] = [[/^(us|usec|µs|μs)$/, 0.001], [/^(ms|msec)$/, 1], [/^(|s|sec|seconds?)$/, 1000], [/^(m|min|minutes?)$/, 60_000], [/^(h|hr|hours?)$/, 3_600_000], [/^(d|days?)$/, DAY], [/^(w|weeks?)$/, 7 * DAY]];

/** "10d", "1w 2d", "~12h". Null for none, undefined for a form not known here, such as one that only looks at some of a file's dates. */
export function ageOf(written: string): number | null | undefined {
  const text = written.replace(/^~/, '').trim();
  if (text === '-' || text === '' || text === 'infinity') return null;
  if (!/^(\d+\s*[a-zµμ]*\s*)+$/.test(text)) return undefined;
  let sum = 0;
  for (const [, number, unit = ''] of text.matchAll(/(\d+)\s*([a-zµμ]*)/g)) {
    const known = UNITS.find(([one]) => one.test(unit));
    if (!known) return undefined;
    sum += Number(number) * known[1];
  }
  return sum;
}
