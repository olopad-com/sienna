/** The reader: following, finding, and files that change under it. */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { footer, inTide, lines, over, seen } from './files.ts';
import type { Opened } from './open.ts';
import { button, pads, row, until, type Scenario } from './steps.ts';

const record = (i: number): string => `${JSON.stringify({ id: i, name: `buoy ${i}`, nested: { depth: i, note: 'x'.repeat(160) } })}\n`;
const records = (from: number, n: number): string => Array.from({ length: n }, (_, i) => record(from + i)).join('');
const cell = (i: number): string => `${i},"first ${i}\nsecond ${i}",${i * 2}\n`;
const put = (files: Record<string, string>) => async (sample: Opened['sample']): Promise<void> => {
  const pad = await pads({ sample }, 'tide-clock');
  for (const [name, text] of Object.entries(files)) await fsp.writeFile(path.join(pad, name), text);
};
const add = async (o: Opened, name: string, text: string): Promise<void> => fsp.appendFile(path.join(await pads(o, 'tide-clock'), name), text);
const chosen = (o: Opened): Promise<string> => o.page.evaluate(() => (document.querySelector('main .text > div')!.shadowRoot as unknown as Document).getSelection()?.toString() ?? '');
const found = async (o: Opened): Promise<string> => (await o.page.locator('main .find .count').textContent()) ?? '';
/** Lines of code in the page, also those out of sight. */
const has = (o: Opened, words: string): Promise<boolean> => o.page.evaluate((words) => document.querySelector('main .text > div')?.shadowRoot?.textContent?.includes(words) ?? false, words);

export const readerScenarios: Scenario[] = [
  ['a log that is paused at its very end stays paused, and a selection stays', async (o) => {
    await inTide(o);
    await row(o, 'live.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 300 '));
    await button(o, 'Following').click();
    let { first } = await seen(o); // The newest lines wait below, so the last ones are covered.
    for (const n of [1, 2]) {
      await add(o, 'live.log', lines(300 + n, 1));
      await button(o, n === 1 ? '1 new line' : '2 new lines').waitFor();
      assert.equal((await seen(o)).first, first);
    }
    await button(o, '2 new lines').click();
    await until('its new end', async () => (await seen(o)).last.includes('line 302 '));
    await over(o);
    await o.page.mouse.dblclick(...(await o.page.locator('main .well .text').boundingBox().then((box): [number, number] => [box!.x + 330, box!.y + 300])));
    const word = await chosen(o);
    ({ first } = await seen(o));
    assert.ok(word.length > 1, word);
    await add(o, 'live.log', lines(303, 3));
    await button(o, '3 new lines').waitFor();
    assert.equal(await chosen(o), word);
    assert.equal((await seen(o)).first, first);
  }, { prepare: put({ 'live.log': lines(1, 300) }) }],
  ['no line is left out behind what was loaded by hand while following', async (o) => {
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 600000 '));
    const earlier = footer(o).getByRole('button', { name: 'Load earlier' });
    for (let last = ''; await earlier.count(); ) {
      last = (await footer(o).locator('.part').textContent()) ?? '';
      await earlier.click();
      await until('more of it', async () => (await footer(o).locator('.part').textContent().catch(() => '')) !== last);
      if (/The last 2[7-9]/.test((await footer(o).locator('.part').textContent().catch(() => '')) ?? '')) break;
    }
    await add(o, 'long.log', lines(600_001, 1));
    await until('the new line', async () => (await seen(o)).last.includes('line 600001 '));
    assert.ok(await has(o, 'line 600000 '), 'and the one before it');
  }, { prepare: put({ 'long.log': lines(1, 600_000) }) }],
  ['finding goes on from what is on screen, and from the match one was at', async (o) => {
    await inTide(o);
    await row(o, 'words.txt').click();
    await until('its start', async () => (await seen(o)).first.includes('row 1 '));
    const type = async (word: string): Promise<void> => {
      await o.page.keyboard.press('Control+f');
      await o.page.keyboard.type(word, { delay: 30 });
    };
    const scroll = (top: number): Promise<void> => o.page.evaluate((top) => void (document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!.scrollTop = top), top);
    for (const first of ['alpha', 'nowhere']) {
      await scroll(0);
      await type(first);
      await until('the first word', async () => /1 of|No match/.test(await found(o)));
      await scroll(100_000);
      await o.page.waitForTimeout(150);
      const row = Number(/row (\d+)/.exec((await seen(o)).first)?.[1]);
      assert.ok(row > 3000, String(row));
      await type('beacon');
      const next = Math.ceil((row - 300) / 500);
      await until(`the next one after ${first}, from row ${row}`, async () => (await found(o)).startsWith(`${next + 1} of 18`));
      for (let i = 0; i < 6; i++) await o.page.keyboard.press('Backspace');
    }
    await row(o, 'events.jsonl').click();
    await until('formatted', async () => (await seen(o)).first === '{');
    await type('buoy');
    for (let i = 0; i < 3; i++) await o.page.keyboard.press('Enter');
    await until('the fourth', async () => (await found(o)) === '4 of 60');
    await add(o, 'events.jsonl', record(60));
    await until('one more', async () => (await found(o)) === '4 of 61');
  }, { prepare: put({ 'words.txt': Array.from({ length: 9000 }, (_, i) => `row ${i + 1} ${(i + 1) % 1000 === 100 ? 'alpha' : ''}${(i + 1) % 500 === 300 ? 'beacon' : ''}\n`).join(''), 'events.jsonl': records(0, 60) }) }],
  ['a file that is seen half written comes right when the rest is there', async (o) => {
    await inTide(o);
    await row(o, 'export.json').click();
    await until('as it is', async () => (await seen(o)).first.startsWith('{"list"'));
    await add(o, 'export.json', whole().slice(900));
    await until('formatted', async () => (await seen(o)).first === '{');
    await row(o, 'notes.csv').click();
    await footer(o).getByText('300 rows').waitFor();
    const [half, rest] = [cell(300).slice(0, 14), cell(300).slice(14)];
    await add(o, 'notes.csv', half);
    await footer(o).getByText('301 rows').waitFor();
    await add(o, 'notes.csv', rest);
    await o.page.locator('main').getByText('second 0', { exact: false }).first().waitFor();
    await footer(o).getByText('301 rows').waitFor();
    // It outgrows what is loaded at once while it is shown as it is.
    await row(o, 'grown.jsonl').click();
    await until('formatted', async () => (await seen(o)).first === '{');
    const pretty = o.page.locator('main').getByText('Pretty', { exact: true });
    await pretty.click();
    await until('as it is', async () => (await seen(o)).first.startsWith('{"id":0'));
    await add(o, 'grown.jsonl', records(13_000, 9000));
    await o.page.waitForTimeout(1200);
    await pretty.click();
    const more = footer(o).getByRole('button', { name: 'Load more' });
    for (const _ of [1, 2]) {
      const before = await footer(o).locator('.part').textContent();
      await more.click();
      await until('more of it', async () => (await footer(o).locator('.part').textContent({ timeout: 100 }).catch(() => '')) !== before);
    }
    await more.waitFor({ state: 'detached' });
  }, { prepare: put({ 'export.json': whole().slice(0, 900), 'notes.csv': `id,note,twice\n${Array.from({ length: 300 }, (_, i) => cell(i)).join('')}`, 'grown.jsonl': records(0, 13_000) }) }],
  ['the word that is searched can be read, whatever stands beside it', async (o) => {
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 90000 '));
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('display');
    await until('very many', async () => /\+/.test(await found(o)));
    for (const [width, height] of [[1200, 800], [1000, 700], [900, 620]] as const) {
      await o.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(...size), [width, height] as [number, number]);
      await o.page.waitForTimeout(250);
      const [field, out] = await o.page.locator('main .find').evaluate((box): [number, number] => [box.querySelector('input')!.clientWidth, Math.max(...[...box.children].map((one) => one.getBoundingClientRect().right)) - box.getBoundingClientRect().right]);
      assert.ok(field > 50 && out <= 0, `${width} wide: ${field} for the word, ${out} over the edge`);
    }
  }, { width: 1200, height: 800, prepare: put({ 'long.log': lines(1, 90_000) }) }],
];
function whole(): string {
  return JSON.stringify({ list: Array.from({ length: 60 }, (_, i) => ({ id: i, name: `thing ${i}`, tags: [1, 2, 3] })) });
}
