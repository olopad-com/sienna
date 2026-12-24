/** The reader: following, finding, and files that change under it. */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { footer, inTide, lines, over, REST, seen, stands } from './files.ts';
import type { Opened } from './open.ts';
import { button, files, focused, pads, row, twice, until, type Scenario } from './steps.ts';

const record = (i: number): string => `${JSON.stringify({ id: i, name: `buoy ${i}`, nested: { depth: i, note: 'x'.repeat(160) } })}\n`;
const records = (from: number, n: number): string => Array.from({ length: n }, (_, i) => record(from + i)).join('');
const cell = (i: number): string => `${i},"first ${i}\nsecond ${i}",${i * 2}\n`;
const put = (files: Record<string, string>) => async (sample: Opened['sample']): Promise<void> => {
  const pad = await pads({ sample }, 'tide-clock');
  for (const [name, text] of Object.entries(files)) await fsp.writeFile(path.join(pad, name), text);
};
/** Lines with a word wherever one presses. */
const wide = (from: number, n: number): string => Array.from({ length: n }, (_, i) => `line ${from + i} ${'drawn '.repeat(60)}\n`).join('');
const flowed = (from: number, n: number): string => Array.from({ length: n }, (_, i) => `${from + i}\n`).join('');
/** Lines of a few letters, and now and then one that is broken in a small window. */
const pumped = (from: number, n: number): string => Array.from({ length: n }, (_, i) => `${from + i}${(from + i) % 20 === 1 ? ' with some words that make it long enough to be broken in a window that is not large' : ''}\n`).join('');
const add = async (o: Opened, name: string, text: string): Promise<void> => fsp.appendFile(path.join(await pads(o, 'tide-clock'), name), text);
const chosen = (o: Opened): Promise<string> => o.page.evaluate(() => (document.querySelector('main .text > div')!.shadowRoot as unknown as Document).getSelection()?.toString() ?? '');
/** The middle of a word, in a line that is all in sight. */
const placeOf = (o: Opened, word: string): Promise<[number, number]> => o.page.evaluate((word) => {
  const box = document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!;
  const { top, bottom } = box.getBoundingClientRect();
  const text = document.createTreeWalker(box.querySelector('.cm-content')!, NodeFilter.SHOW_TEXT);
  while (text.nextNode()) {
    const from = text.currentNode.nodeValue!.indexOf(word);
    if (from < 0) continue;
    const range = document.createRange();
    range.setStart(text.currentNode, from);
    range.setEnd(text.currentNode, from + word.length);
    const at = range.getBoundingClientRect();
    if (at.top > top + 40 && at.bottom < bottom - 40) return [(at.left + at.right) / 2, (at.top + at.bottom) / 2] as [number, number];
  }
  throw new Error(`${word} is not in sight`);
}, word);
const found = async (o: Opened): Promise<string> => (await o.page.locator('main .find .count').textContent()) ?? '';
const lineOf = (text: string): number => Number(/line (\d+)/.exec(text)?.[1]);
/** To so many pixels from the top, or so much of all there is. The editor goes to a match a frame after it is marked, which has to come first. */
const scroll = (o: Opened, to: number | string): Promise<void> => o.page.evaluate(async (to) => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  const box = document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!;
  box.scrollTop = typeof to === 'number' ? to : ((box.scrollHeight - box.clientHeight) * parseFloat(to)) / 100;
}, to);
/** The match one is at, as it is marked in the text. */
const hit = (o: Opened): Promise<string> => o.page.evaluate(() => document.querySelector('main .text > div')?.shadowRoot?.querySelector('.cm-hit-now')?.textContent ?? '');
/** Lines of code in the page, also those out of sight. */
const has = (o: Opened, words: string): Promise<boolean> => o.page.evaluate((words) => document.querySelector('main .text > div')?.shadowRoot?.textContent?.includes(words) ?? false, words);

export const readerScenarios: Scenario[] = [
  ['a log that is paused at its very end stays paused, and a selection stays', async (o) => {
    await inTide(o);
    await row(o, 'live.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 300 '));
    await button(o, 'Following').click();
    let was = await seen(o, REST); // The newest lines wait below, so the last ones are covered.
    for (const n of [1, 2]) {
      await add(o, 'live.log', lines(300 + n, 1));
      await button(o, n === 1 ? '1 new line' : '2 new lines').waitFor();
      await stands(o, was, `the text does not move for new line ${n}`);
    }
    await button(o, '2 new lines').click();
    await until('its new end', async () => (await seen(o, REST)).last.includes('line 302 '));
    await o.page.mouse.dblclick(...(await placeOf(o, 'display')));
    assert.equal(await chosen(o), 'display', 'a double click chooses the word that it is on');
    was = await seen(o, REST);
    await add(o, 'live.log', lines(303, 3));
    await button(o, '3 new lines').waitFor();
    assert.equal(await chosen(o), 'display', 'it stays chosen when lines come in');
    await stands(o, was, 'the text does not move under a selection');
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
    for (const [first, says, marked] of [['alpha', '1 of 9', 'alpha'], ['nowhere', 'No matches', '']] as const) {
      await scroll(o, 0);
      await type(first);
      // Not before its last letter: what is typed after scrolling is looked for from there.
      await until('the first word', async () => (await found(o)) === says && (await hit(o)) === marked);
      await scroll(o, 100_000);
      let row = 0;
      await until('further down', async () => (row = Number(/row (\d+)/.exec((await seen(o, REST)).first)?.[1])) > 3000);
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
    // On a busy computer Enter comes before the word was looked for, and in a long text always when one types fast.
    await o.page.keyboard.press('Escape');
    await scroll(o, 0);
    await seen(o, REST);
    await o.page.getByLabel('Find in this file').evaluate((field: HTMLInputElement) => {
      field.value = 'depth';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await until('the second', async () => (await found(o)) === '2 of 61');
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
  ['a long text that is written anew is shown anew, also when only its start is loaded', async (o) => {
    await inTide(o);
    await row(o, 'tides.txt').click();
    await until('its start', async () => (await seen(o)).first === 'spring tide 1');
    const file = path.join(await pads(o, 'tide-clock'), 'tides.txt');
    await fsp.writeFile(file, long('neap tide'));
    await until('its new start', async () => (await seen(o)).first === 'neap tide 1');
    // As long as before, and only its first line is another one.
    await fsp.writeFile(file, long('neap tide').replace('neap', 'high'));
    await until('its new first line', async () => (await seen(o)).first === 'high tide 1');
    await fsp.appendFile(file, 'one more\n');
    await o.page.locator('main .reader .text').click();
    await o.page.keyboard.press('End');
    await until('its new end', async () => (await seen(o)).last === 'one more');
  }, { prepare: put({ 'tides.txt': long('spring tide').slice(0, 5_000_000) }) }],
  ['a text that changes further up and grows at once shows both', async (o) => {
    await inTide(o);
    await row(o, 'state.txt').click();
    await until('what it says first', async () => (await seen(o)).first === 'step 1 of 9');
    await fsp.writeFile(path.join(await pads(o, 'tide-clock'), 'state.txt'), `step 2 of 9\n${done(1, 9)}${done(10, 1)}`);
    await until('its end', async () => (await seen(o)).last === 'part 10 done');
    assert.equal((await seen(o)).first, 'step 2 of 9');
  }, { prepare: put({ 'state.txt': `step 1 of 9\n${done(1, 9)}` }) }],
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
  ['the match is in sight after every step, however far it is and however fast the steps come', async (o) => {
    await inTide(o);
    await row(o, 'words.txt').click();
    await until('its start', async () => (await seen(o)).first.includes('line 1 '));
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('needle');
    await until('the first', async () => (await found(o)) === '1 of 40' && (await hit(o)) === 'needle');
    for (let i = 1; i <= 12; i++) {
      await scroll(o, `${(i * 37) % 100}%`);
      await seen(o, REST);
      for (const key of ['Enter', 'Shift+Enter', 'Enter']) await o.page.keyboard.press(key);
      await until('the next one', async () => (await found(o)) === `${i + 1} of 40`);
      const [match, { first, last }] = [i * 700 + 300, await seen(o, REST)];
      assert.ok(lineOf(first) <= match && match <= lineOf(last), `the match in line ${match}, on screen are ${lineOf(first)} to ${lineOf(last)}`);
    }
  }, { prepare: put({ 'words.txt': Array.from({ length: 28_000 }, (_, i) => `a line of text that is about as long as a line of a log: line ${i + 1} drawn${(i + 1) % 700 === 300 ? ' needle' : ''}\n`).join('') }) }],
  ['the place that is read stays when the text becomes wider or narrower', async (o) => {
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 30000 '));
    await button(o, 'Following').click();
    const wide = (): Promise<number> => o.page.evaluate(() => document.querySelector('main .text')!.clientWidth);
    for (const part of [0.5, 0.96, 0.1, 0.93]) {
      await scroll(o, `${part * 100}%`);
      for (const zoom of [0.7, 1.4, 1]) {
        const [line, was] = [lineOf((await seen(o, REST)).first), await wide()];
        await o.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(zoom), zoom);
        await until('another width', async () => (await wide()) !== was);
        const now = lineOf((await seen(o, REST)).first);
        assert.ok(Math.abs(now - line) <= 1, `at ${part}, now ${await wide()} wide: from line ${line} to ${now}`);
      }
    }
    // In a line of many rows it is the words that stay, as near as a row or two.
    await row(o, 'tall.txt').click();
    await until('its start', async () => (await seen(o)).first.startsWith('w1000 '));
    const inside = async (): Promise<{ part: number; rows: number }> => (await seen(o, REST), o.page.evaluate(() => {
      const box = document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!;
      const { top } = box.getBoundingClientRect();
      const line = [...box.querySelectorAll('.cm-line')].map((one) => one.getBoundingClientRect()).find((one) => one.bottom > top + 1)!;
      return { part: (top - line.top) / line.height, rows: line.height / 22 };
    }));
    await scroll(o, '40%');
    for (const zoom of [0.7, 1.4, 1]) {
      const [was, before] = [await inside(), await wide()];
      await o.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(zoom), zoom);
      await until('another width', async () => (await wide()) !== before);
      const now = await inside();
      assert.ok(Math.abs(now.part - was.part) * now.rows <= 2, `now ${await wide()} wide: from ${was.part} of ${was.rows} rows to ${now.part} of ${now.rows}`);
    }
  }, { prepare: put({ 'long.log': lines(1, 30_000), 'tall.txt': `${Array.from({ length: 1500 }, (_, i) => `w${i + 1000}`).join(' ')}\n`.repeat(30) }) }],
  ['on a slow computer no press of a button is lost, and what is found further up is shown', async (o) => {
    // A look at the file takes nearly as long as the time until the next one.
    await o.app.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
      const ask = all.get('service')!;
      all.set('service', async (event, method, args) => {
        if (method === 'text') await new Promise((resolve) => setTimeout(resolve, 150));
        if (method !== 'follow') return ask(event, method, args);
        Object.assign(globalThis, { looking: true });
        await new Promise((resolve) => setTimeout(resolve, 450));
        Object.assign(globalThis, { looking: false });
        return ask(event, method, args);
      });
    });
    const looking = (): Promise<void> => until('a look at the file', () => o.app.evaluate(() => (globalThis as { looking?: boolean }).looking === true));
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 280000 '));
    for (const part of ['The last 4.2 MB', 'The last 6.3 MB']) {
      await looking();
      await button(o, 'Load earlier').click();
      await footer(o).getByText(part).waitFor();
    }
    await button(o, 'Following').click();
    await looking();
    await scroll(o, '0%');
    await footer(o).getByText('The last 8.4 MB').waitFor();
    await scroll(o, '90%');
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('needle');
    await button(o, 'Look in the rest').waitFor();
    await looking();
    await button(o, 'Look in the rest').dblclick(); // One press too many doesn't go on from what the first one finds.
    await o.page.getByText('Looking through the rest').waitFor();
    // Coming to the end meanwhile doesn't follow the log again, which would leave the place that is found.
    await scroll(o, '100%');
    await until('the word', async () => (await hit(o)) === 'needle');
    await looking();
    assert.equal(await button(o, 'Following').count(), 0, 'the log is not followed again');
    const { first, last } = await seen(o, REST);
    assert.ok(lineOf(first) <= 100_000 && lineOf(last) >= 100_000, `the nearest one, not another further up: ${lineOf(first)} to ${lineOf(last)}`);
  }, { prepare: put({ 'long.log': lines(1, 280_000).replace('line 100000 drawn', 'line 100000 drawn needle') }) }],
  ['a double click on the button that looks further finds the nearest one, however fast that is', async (o) => {
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 100000 '));
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('needle');
    const further = button(o, 'Look in the rest');
    await twice(o, further, async () => (await until('the word', async () => (await hit(o)) === 'needle'), await further.waitFor()));
    await o.page.waitForTimeout(300);
    assert.equal(await o.page.getByText('Looking through the rest').count(), 0);
    const { first, last } = await seen(o, REST);
    assert.ok(lineOf(first) <= 50_000 && lineOf(last) >= 50_000, `${lineOf(first)} to ${lineOf(last)}`);
    await further.click(); // Pressed on purpose, it goes on.
    await until('the next one', async () => lineOf((await seen(o)).first) < 1234);
  }, { prepare: put({ 'long.log': lines(1, 100_000).replace('line 50000 drawn', 'line 50000 drawn needle') }) }],
  ['what is looked for in a log written anew this moment has its own line number', async (o) => {
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 100000 '));
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('needle');
    await button(o, 'Look in the rest').waitFor();
    // Longer than before, and another line at every place. In one go: a file that is emptied first can be seen so, and is then loaded as it grows.
    const file = await fsp.open(path.join(await pads(o, 'tide-clock'), 'long.log'), 'r+');
    await file.write(lines(1, 130_000).replaceAll('display:', 'a new display:').replace('line 30000 drawn', 'line 30000 drawn needle'), 0);
    await file.close();
    await button(o, 'Look in the rest').click();
    await until('the word', async () => (await hit(o)) === 'needle');
    await seen(o, REST);
    const number = await o.page.evaluate(() => {
      const text = document.querySelector('main .text > div')!.shadowRoot!;
      const { top } = text.querySelector('.cm-hit-now')!.closest('.cm-line')!.getBoundingClientRect();
      return [...text.querySelectorAll('.cm-numbers .cm-gutterElement')].find((one) => Math.abs(one.getBoundingClientRect().top - top) < 2)?.textContent;
    });
    assert.equal(number, '30000');
  }, { prepare: put({ 'long.log': lines(1, 100_000) }) }],
  ['a very long log with lines of all lengths stands still for its reader', async (o) => {
    await inTide(o);
    // What is higher than a browser can lay out is pressed together, and every new line moves all of it. One log gets there while it is read.
    for (const [name, count, text, added] of [
      ['pump.log', 320_000, pumped, [20, 28, 24, 30, 26, 22, 31]], ['flow.log', 318_050, flowed, [60, 60, 60, 60]],
    ] as const) {
      await row(o, name).click();
      await until('its end', async () => (await seen(o)).last === String(count));
      await over(o);
      await o.page.mouse.wheel(0, -500);
      await footer(o).getByText('Following stopped').waitFor();
      const was = await seen(o, REST);
      assert.notEqual(was.last, String(count), 'it went up');
      let sum = 0;
      for (const n of added) {
        await add(o, name, text(1, n));
        await button(o, `${(sum += n)} new lines`).waitFor();
        await seen(o, REST);
        await stands(o, was, `${name} does not move for ${n} more lines`);
      }
    }
  }, { prepare: put({ 'pump.log': pumped(1, 320_000), 'flow.log': flowed(1, 318_050) }) }],
  ['one gets anywhere in a log at once, also where its lines are longer, shorter or higher than elsewhere', async (o) => {
    await inTide(o);
    // The editor says so when it gives up measuring, and a run in which it said anything fails.
    for (const name of ['blocks.log', 'braces.log', 'tall.log']) {
      await row(o, name).click();
      await until(`the end of ${name}`, async () => (await seen(o)).last.includes('line 20000 '));
      for (let i = 1; i <= 25; i++) {
        const to = `${(i * 37) % 100}%`;
        await scroll(o, to);
        const { first, last } = await seen(o, REST);
        assert.ok(first && (name === 'braces.log' || lineOf(last) >= lineOf(first)), `${name} at ${to}: ${first} to ${last}`);
        if (name !== 'tall.log') continue;
        // Drawing goes by the way one scrolls, too.
        await over(o);
        await o.page.mouse.wheel(0, i % 2 ? -700 : 700);
        await seen(o, REST);
      }
    }
  }, { prepare: put({
    'blocks.log': lines(1, 20_000).replace(/line (\d+) drawn/g, (all, n: string) => (Math.floor(Number(n) / 2000) % 2 ? all : `${all}${' and more about it'.repeat(16)}`)),
    'braces.log': lines(1, 1500) + '{\n},\n'.repeat(4000) + lines(18_501, 1500),
    'tall.log': lines(1, 20_000).replace(/line (\d+) drawn/g, (all, n: string) => (Number(n) % 50 === 25 ? `${all}${' and more about it'.repeat(300)}` : all)),
  }) }],
  ['going quickly from one text to the next, nothing is asked of the one that is gone', async (o) => {
    await inTide(o);
    await row(o, 'live.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 400 '));
    const other = await row(o, 'other.log').elementHandle();
    const live = await row(o, 'live.log').elementHandle();
    // Some of them go before their lines were looked at, others right in the middle. An error in the page fails the run.
    await o.page.evaluate(async ([one, two]) => {
      for (let i = 0; i < 200; i++) {
        ((i % 2 ? one : two) as HTMLElement).click();
        await new Promise((resolve) => setTimeout(resolve, (i * 7) % 130));
      }
    }, [live, other]);
    await until('the last one is there', async () => (await seen(o)).last.includes('line 400 '));
  }, { prepare: put({ 'live.log': lines(1, 400), 'other.log': lines(1, 3000) }) }],
  ['following is one button, for a double click and for the keyboard', async (o) => {
    await inTide(o);
    await row(o, 'live.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 400 '));
    await button(o, 'Following').focus();
    for (const name of ['Follow', 'Following', 'Follow']) {
      await o.page.keyboard.press('Enter');
      await until(`the keyboard on ${name}`, async () => (await focused(o)) === name);
    }
    await twice(o, button(o, 'Follow'), () => button(o, 'Following').waitFor());
    await o.page.waitForTimeout(200);
    assert.ok(await button(o, 'Following').isVisible(), 'the second press takes nothing back');
    await button(o, 'Following').click();
    await add(o, 'live.log', lines(401, 1));
    await button(o, '1 new line').waitFor();
    const dock = o.page.getByTitle('Go to the end and follow');
    if (!(await dock.isVisible())) return; // In a low window the button alone says so.
    await dock.focus();
    await o.page.keyboard.press('Enter');
    await until('the keyboard on the button that stays', async () => (await focused(o)) === 'Following');
  }, { prepare: put({ 'live.log': lines(1, 400) }) }],
  ['a double click on what leads to a text chooses nothing in it', async (o) => {
    await inTide(o);
    const live = files(o).getByRole('row').filter({ hasText: 'live.log' });
    await live.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await live.boundingBox())!;
    await o.page.mouse.click(x + width * 0.6, y + height / 2);
    await until('its end', async () => (await seen(o)).last.includes('line 400 '));
    await o.page.mouse.down({ clickCount: 2 });
    await o.page.mouse.up({ clickCount: 2 });
    await o.page.waitForTimeout(200);
    assert.deepEqual([await button(o, 'Following').isVisible(), await chosen(o), (await focused(o)).startsWith('live.log')], [true, '', true], 'it follows, and the keyboard is on its row');
    await button(o, 'Following').click();
    await add(o, 'live.log', wide(401, 3));
    await button(o, '3 new lines').waitFor();
    const dock = o.page.getByTitle('Go to the end and follow');
    if (await dock.isVisible()) {
      await twice(o, dock, () => button(o, 'Following').waitFor());
      await o.page.waitForTimeout(200);
      assert.deepEqual([await button(o, 'Following').isVisible(), await chosen(o)], [true, ''], 'it goes on following');
    }
    // In the text it does what it does everywhere, also while lines come in.
    await o.page.mouse.click(...(await placeOf(o, 'drawn')));
    await add(o, 'live.log', wide(404, 1));
    await o.page.waitForTimeout(100);
    await o.page.mouse.down({ clickCount: 2 });
    await o.page.mouse.up({ clickCount: 2 });
    await until('a word is chosen', async () => (await chosen(o)) === 'drawn');
  }, { prepare: put({ 'live.log': wide(1, 400) }) }],
  ['at rest the text costs nothing', async (o) => {
    await inTide(o);
    await row(o, 'live.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 400 '));
    await button(o, 'Following').click();
    // Where the part that is drawn ends right before the empty last line, it went on for ever.
    for (let up = 520; up <= 610; up += 9) {
      await scroll(o, 0);
      await seen(o, REST);
      await o.page.evaluate((up) => {
        const box = document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!;
        box.scrollTop = box.scrollHeight - box.clientHeight - up;
      }, up);
      await seen(o, REST);
      const frames = await o.page.evaluate(async () => {
        const [ask, start] = [window.requestAnimationFrame, performance.now()];
        let asked = 0;
        window.requestAnimationFrame = (work) => (asked++, ask(work));
        while (performance.now() - start < 300) await new Promise((resolve) => setTimeout(resolve, 20));
        window.requestAnimationFrame = ask;
        return asked;
      });
      assert.ok(frames < 8, `${up} above the end ${frames} frames were asked for in 0.3 s`);
    }
  }, { prepare: put({ 'live.log': lines(1, 400) }) }],
];
function done(from: number, n: number): string {
  return Array.from({ length: n }, (_, i) => `part ${from + i} done\n`).join('');
}
/** Too long to come in one piece. */
function long(words: string): string {
  return Array.from({ length: 400_000 }, (_, i) => `${words} ${i + 1}\n`).join('');
}
function whole(): string {
  return JSON.stringify({ list: Array.from({ length: 60 }, (_, i) => ({ id: i, name: `thing ${i}`, tags: [1, 2, 3] })) });
}
