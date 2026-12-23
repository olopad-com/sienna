import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../../src/core/paths.ts';
import type { open, Opened } from './open.ts';

export type Scenario = [name: string, run: (o: Opened) => Promise<void>, options?: Parameters<typeof open>[0]];

export const there = (file: string): Promise<boolean> => fsp.lstat(file).then(() => true, () => false);
export const search = (o: Opened) => o.page.getByLabel('Search', { exact: true });
export const nav = (o: Opened, name: RegExp) => o.page.getByLabel('What to show').getByRole('button', { name });
export const button = (o: Opened, name: string | RegExp) => o.page.getByRole('button', { name, exact: typeof name === 'string' });
export const heading = (o: Opened, name: string | RegExp) => o.page.locator('main').getByRole('heading', { name, level: 1 });
export const data = (o: Opened, name: string): string => path.join(o.sample.configDir, 'projects', folderName(o.sample.code(name)));
/** The scratchpad of a project's first conversation, under its long name or, as harbour-map has it, its short one. The temp folder's own name differs between systems. */
export const pads = async (o: Pick<Opened, 'sample'>, name: string): Promise<string> => {
  const root = path.join(o.sample.temp, (await fsp.readdir(o.sample.temp))[0] ?? '');
  const folder = (await there(path.join(root, folderName(o.sample.code(name))))) ? path.join(root, folderName(o.sample.code(name))) : path.join(root, 's');
  return path.join(folder, (await fsp.readdir(folder))[0] ?? '', 'scratchpad');
};

/** What the element with the keyboard says. */
export const focused = (o: Opened): Promise<string> => o.page.evaluate(() => document.activeElement?.textContent?.trim().replace(/\s+/g, ' ') ?? '');

/** The file browser. */
export const files = (o: Opened) => o.page.getByLabel('Files', { exact: true });
export const row = (o: Opened, name: string | RegExp) => files(o).locator('button[data-row]').filter({ hasText: name }).first();
/** The same by its file name, which a narrow picture may not show in full. */
export const tile = (o: Opened, name: string) => files(o).locator(`button[data-row$=${JSON.stringify(path.sep + name)}]`);
export const show = (o: Opened, name: 'Folders' | 'Gallery' | 'Latest') => files(o).getByRole('group', { name: 'How to look at the files' }).getByRole('button', { name });
/** Presses at one spot, moves, and lets go at another, as a hand does. */
export async function drag(o: Opened, [x, y]: [number, number], [toX, toY]: [number, number]): Promise<void> {
  await o.page.mouse.move(x, y);
  await o.page.mouse.down();
  await o.page.mouse.move(toX, toY, { steps: 6 });
  await o.page.mouse.up();
}
export async function until(what: string, holds: () => Promise<boolean>, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 40))) if (await holds()) return;
  throw new Error(`Waited in vain: ${what}`);
}
