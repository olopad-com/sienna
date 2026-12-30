import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright-core';
import { folderName } from '../../src/core/paths.ts';
import type { ServiceApi } from '../../src/shared/api.ts';
import type { open, Opened } from './open.ts';

export type Scenario = [name: string, run: (o: Opened) => Promise<void>, options?: Parameters<typeof open>[0]];

export const there = (file: string): Promise<boolean> => fsp.lstat(file).then(() => true, () => false);
export const search = (o: Opened) => o.page.getByLabel('Search', { exact: true });
export const nav = (o: Opened, name: RegExp) => o.page.getByLabel('What to show').getByRole('button', { name });
export const button = (o: Opened, name: string | RegExp) => o.page.getByRole('button', { name, exact: typeof name === 'string' });
export const heading = (o: Opened, name: string | RegExp) => o.page.locator('main').getByRole('heading', { name, level: 1 });
export const data = (o: Pick<Opened, 'sample'>, name: string): string => path.join(o.sample.configDir, 'projects', folderName(o.sample.code(name)));
/** The scratchpad of a project's first conversation, under its long name or, as harbour-map has it, its short one. The temp folder's own name differs between systems. */
export const pads = async (o: Pick<Opened, 'sample'>, name: string): Promise<string> => {
  const root = path.join(o.sample.temp, (await fsp.readdir(o.sample.temp))[0] ?? '');
  const folder = (await there(path.join(root, folderName(o.sample.code(name))))) ? path.join(root, folderName(o.sample.code(name))) : path.join(root, 's');
  return path.join(folder, (await fsp.readdir(folder))[0] ?? '', 'scratchpad');
};

/** From here on every answer of the process that reads the disk comes so much later, or only those to one question, as on a slow computer or from a large library. */
export const slow = (o: Opened, ms: number, only?: keyof ServiceApi): Promise<void> => o.app.evaluate(({ ipcMain }, [ms, only]) => {
  const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
  const answer = all.get('service')!;
  all.set('service', async (event, method, args) => {
    const said = await answer(event, method, args);
    if (!only || method === only) await new Promise((resolve) => setTimeout(resolve, ms));
    return said;
  });
}, [ms, only] as const);
/** Makes everything so much larger or smaller, and waits until it has its place. */
export async function zoomed(o: Opened, by: number): Promise<void> {
  const ratio = await o.app.evaluate(({ BrowserWindow, screen }, by) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    window.webContents.setZoomFactor(by);
    return by * screen.getDisplayMatching(window.getBounds()).scaleFactor;
  }, by);
  await until(`the window at ${by}`, () => o.page.evaluate((ratio) => Math.abs(devicePixelRatio - ratio) < 0.02 && new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))), ratio));
}
/** Counts from here on how often the window asks each question. */
export const counted = (o: Opened): Promise<(what: keyof ServiceApi) => Promise<number>> => o.app.evaluate(({ ipcMain }) => {
  const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
  const answer = all.get('service')!;
  const asked: Record<string, number> = ((globalThis as { asked?: Record<string, number> }).asked = {});
  all.set('service', (event, method, args) => {
    asked[method] = (asked[method] ?? 0) + 1;
    return answer(event, method, args);
  });
}).then(() => (what) => o.app.evaluate((_, what) => (globalThis as { asked?: Record<string, number> }).asked?.[what] ?? 0, what));
/** The process that reads the disk begins anew and knows nothing yet, as when Sienna is started. */
export const forgets = (o: Opened): Promise<void> => o.app.evaluate(async ({ app }) => {
  const old = app.getAppMetrics().find((one) => one.type === 'Utility' && (one.serviceName === 'Sienna files' || one.name === 'Sienna files'));
  if (!old) throw new Error('No such process');
  process.kill(old.pid);
  while (app.getAppMetrics().some((one) => one.pid === old.pid)) await new Promise((resolve) => setTimeout(resolve, 20));
});
/** As when the person comes back to the window: Sienna looks at the disk. */
export const back = (o: Opened): Promise<void> => o.page.evaluate(() => void window.dispatchEvent(new Event('focus')));

/** A double click, the way people do it: what the first press does is done before the second one comes. */
export async function twice(o: Opened, on: Locator, done: () => Promise<unknown>): Promise<void> {
  await on.waitFor();
  await on.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await on.boundingBox())!;
  await o.page.mouse.click(x + Math.min(width / 2, 200), y + height / 2);
  await done();
  await o.page.mouse.down({ clickCount: 2 });
  await o.page.mouse.up({ clickCount: 2 });
}

/** What the element with the keyboard says. */
export const focused = (o: Opened): Promise<string> => o.page.evaluate(() => document.activeElement?.textContent?.trim().replace(/\s+/g, ' ') ?? '');

/** The file browser. */
export const files = (o: Opened) => o.page.getByLabel('Files', { exact: true });
export const row = (o: Opened, name: string | RegExp) => files(o).locator('button[data-row]').filter({ hasText: name }).first();
/** The same by its file name, which a narrow picture may not show in full. */
export const tile = (o: Opened, name: string) => files(o).locator(`button[data-row$=${JSON.stringify(path.sep + name)}]`);
export const show = (o: Opened, name: 'Folders' | 'Gallery' | 'Latest') => files(o).getByRole('group', { name: 'How to look at the files' }).getByRole('button', { name });
/** A folder on the way to where the browser is. Without room for all of them, some are in a menu. */
export async function wayTo(o: Opened, name: string): Promise<void> {
  const way = files(o).getByLabel('The way here');
  const [part, menu] = [way.getByRole('button', { name }), way.getByRole('button', { name: 'Folders in between' })];
  await part.or(menu).first().waitFor();
  if (!(await part.isVisible())) {
    assert.ok((await way.boundingBox())!.width < 600, 'only where they have no room');
    await menu.click();
  }
  await part.click();
}
/** What can be done with the conversation that is open: a button or, without room for all of them, a line in its menu. */
export async function withTalk(o: Opened, name: string): Promise<void> {
  const main = o.page.locator('main');
  const [act, menu] = [main.getByRole('button', { name, exact: true }), main.getByRole('button', { name: 'More', exact: true })];
  await act.or(menu).first().waitFor();
  if (!(await act.isVisible())) {
    assert.ok((await main.boundingBox())!.width <= 560, 'only where they have no room');
    await menu.click();
  }
  await act.click();
}
/** Every height the head of a page had while something was done, by its title, and every place where the text of a conversation began. */
export async function headsWhile(o: Opened, go: () => Promise<void>): Promise<Record<string, number[]>> {
  const timer = await o.page.evaluate(() => {
    const page = globalThis as { heads?: Record<string, number[]> };
    page.heads = {};
    return Number(setInterval(() => requestAnimationFrame(() => {
      const head = document.querySelector('main header');
      const title = head?.querySelector('h1')?.textContent;
      if (!head || !title) return;
      const text = document.querySelector('main article .piece');
      for (const [what, value] of [[title, head.clientHeight], ...(text ? [[`${title}, its text`, text.getBoundingClientRect().top] as const] : [])] as const) {
        const all = (page.heads![what] ??= []);
        if (!all.includes(value)) all.push(value);
      }
    }), 5));
  });
  await go();
  return o.page.evaluate(async (timer) => {
    const { heads = {} } = globalThis as { heads?: Record<string, number[]> };
    // The page that is open now has not been drawn yet, perhaps.
    while (!heads[document.querySelector('main header h1')?.textContent ?? '']) await new Promise((resolve) => setTimeout(resolve, 5));
    clearInterval(timer);
    return heads;
  }, timer);
}
/** Until all of these are measured at least once: on a slow computer a page is there before it is drawn. */
export const measured = (o: Opened, ...names: string[]): Promise<void> =>
  until(`${names.join(' and ')} measured`, () => o.page.evaluate((names) => names.every((name) => (globalThis as { heads?: Record<string, number[]> }).heads?.[name]), names));
/** Presses at one spot, moves, and lets go at another, as a hand does. */
export async function drag(o: Opened, [x, y]: [number, number], [toX, toY]: [number, number]): Promise<void> {
  await o.page.mouse.move(x, y);
  await o.page.mouse.down();
  await o.page.mouse.move(toX, toY, { steps: 6 });
  await o.page.mouse.up();
}
export async function until(what: string, holds: () => Promise<boolean>, ms = 15_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 40))) if (await holds()) return;
  throw new Error(`Waited in vain: ${what}`);
}
