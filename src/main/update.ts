/** Asks GitHub once a day whether there is a newer Sienna. The only network request the app makes. */
import { app, net } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Preferences } from '../shared/api.ts';

const RELEASES = 'https://api.github.com/repos/olopad-com/sienna/releases/latest';
export const DOWNLOADS = 'https://github.com/olopad-com/sienna/releases/latest';
const DAY = 86_400_000;

interface Stored extends Preferences {
  checked: number;
  latest: string;
}

const file = (): string => path.join(app.getPath('userData'), 'preferences.json');

export async function readStored(): Promise<Stored> {
  const stored = await fsp.readFile(file(), 'utf8').then((text) => JSON.parse(text) as Partial<Stored>, () => ({}) as Partial<Stored>).catch(() => ({}) as Partial<Stored>);
  return { checkForUpdates: stored.checkForUpdates ?? true, quiet: Array.isArray(stored.quiet) ? stored.quiet : [], checked: stored.checked ?? 0, latest: stored.latest ?? '' };
}

export async function store(change: Partial<Stored>): Promise<Stored> {
  const next = { ...(await readStored()), ...change };
  await fsp.mkdir(path.dirname(file()), { recursive: true });
  await fsp.writeFile(file(), JSON.stringify(next, null, 2));
  return next;
}

export function isNewer(latest: string, current: string): boolean {
  const parts = (version: string): number[] => version.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number);
  const [a, b] = [parts(latest), parts(current)];
  if (a.length < 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

export async function findUpdate(): Promise<{ version: string } | null> {
  let stored = await readStored();
  if (!stored.checkForUpdates) return null;
  if (app.isPackaged && Date.now() - stored.checked > DAY) {
    const latest = await net.fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Sienna' }, credentials: 'omit' })
      .then(async (response) => (response.ok ? String(((await response.json()) as { tag_name?: string }).tag_name ?? '') : ''))
      .catch(() => null);
    // Offline: ask again next time. No release yet: ask again tomorrow.
    if (latest !== null) stored = await store({ checked: Date.now(), latest });
  }
  return isNewer(stored.latest, app.getVersion()) ? { version: stored.latest.replace(/^v/, '') } : null;
}
