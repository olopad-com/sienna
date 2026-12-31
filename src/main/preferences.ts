import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Preferences } from '../shared/api.ts';

const file = (): string => path.join(app.getPath('userData'), 'preferences.json');

export async function readPreferences(): Promise<Preferences> {
  const stored = await fsp.readFile(file(), 'utf8').then((text) => JSON.parse(text) as Partial<Preferences>).catch((): Partial<Preferences> => ({}));
  return { checkForUpdates: stored.checkForUpdates ?? true, quiet: Array.isArray(stored.quiet) ? stored.quiet : [] };
}

export async function changePreferences(change: Partial<Preferences>): Promise<Preferences> {
  const next = { ...(await readPreferences()), ...change };
  await fsp.mkdir(path.dirname(file()), { recursive: true });
  await fsp.writeFile(file(), JSON.stringify(next, null, 2));
  return next;
}
