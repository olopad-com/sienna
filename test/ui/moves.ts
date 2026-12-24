/** From page to page: what Back leads to, what stands beside it, and where the keyboard is. */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../../src/core/paths.ts';
import type { Opened } from './open.ts';
import { drift } from '../../scripts/sample-pictures.ts';
import { PDF } from './files.ts';
import { button, files, focused, heading, headsWhile, measured, nav, pads, row, search, show, slow, tile, until, wayTo, zoomed, type Scenario } from './steps.ts';

const results = (o: Opened) => o.page.getByLabel('Results');
const talk = (o: Opened, name: string) => results(o).getByRole('button', { name: new RegExp(name) }).first();
const DRIFT = 'Fix the spring tide drift';
const YEAR = 'Import a year of tide tables';
const LONG = '44444444-2222-4333-8444-555555555555';
const SHOP = 'museum-ticket-shop';
const MOORINGS = 'Map the old moorings from the scan of 1962 and compare them with where the buoys lie today';
/** Names of every length around the one that just has room beside the buttons. */
const DRAWN = ['draw-tides.py', 'draw-the-tides.py', 'draw-all-the-tides.py', 'draw-all-of-the-tides.py', 'draw-all-of-the-tides-now.py', 'draw-all-of-the-tides-of-march.py'];

export const moveScenarios: Scenario[] = [
  ['Back leads to the page that was read, with its own list beside it', async (o) => {
    await nav(o, /tide-clock/).click();
    await nav(o, /^Conversations/).click();
    await talk(o, YEAR).click();
    await heading(o, YEAR).waitFor();
    // The arrow keys go away from a page that is not in the list, and that is a step.
    await nav(o, /^Everything/).click();
    await search(o).fill('8 minutes');
    await o.page.getByText(/^\d+ results?/).waitFor();
    for (let i = 0; i < 2; i++) await o.page.keyboard.press('ArrowDown'); // To the list, and to its second row.
    await heading(o, YEAR).waitFor({ state: 'detached' });
    await o.page.keyboard.press('Alt+ArrowLeft');
    await heading(o, YEAR).waitFor();
    await o.page.keyboard.press('Control+k');
    await o.page.keyboard.press('Escape');
    // So is another project.
    await nav(o, /^harbour-map/).click();
    await heading(o, 'harbour-map').waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    await heading(o, YEAR).waitFor();
    await until('its list', async () => (await talk(o, YEAR).getAttribute('aria-current')) === 'true');
    assert.equal(await nav(o, /tide-clock/).getAttribute('aria-current'), 'true');
    // Found in another project while searching: the list goes where the file is.
    await nav(o, /^Files/).click();
    await show(o, 'Latest').click();
    await search(o).fill('mooring');
    await nav(o, /^harbour-map/).click();
    await results(o).locator('[data-row$="unplaced-moorings.json"]').click();
    await heading(o, 'unplaced-moorings.json').waitFor();
    await button(o, 'Clear the search').click();
    await until('the row beside it', async () => (await row(o, 'unplaced-moorings.json').getAttribute('aria-current').catch(() => null)) === 'true');
    assert.equal(await nav(o, /^harbour-map/).getAttribute('aria-current'), 'true');
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'harbour-map');
    await fsp.writeFile(path.join(pad, 'unplaced-moorings.json'), '{"moorings": 3}\n');
  } }],
  ['in a narrow window the list comes back as it was, with the keyboard on its row', async (o) => {
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1.15));
    await nav(o, /tide-clock/).click();
    await nav(o, /^Conversations/).click();
    await talk(o, DRIFT).focus();
    await o.page.keyboard.press('ArrowDown');
    const chosen = await focused(o);
    await o.page.keyboard.press('Enter');
    await o.page.locator('main h1').waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    await until('the row has the keyboard', async () => (await focused(o)) === chosen);
    await nav(o, /^Files/).click();
    await nav(o, /^Data/).click();
    await row(o, 'compare.csv').click();
    await heading(o, 'compare.csv').waitFor();
    await button(o, 'Show the list').click();
    await until('its row', async () => (await focused(o)).startsWith('compare.csv'));
    assert.equal(await show(o, 'Latest').getAttribute('aria-pressed'), 'true', 'the list it was opened from');
    assert.equal(await nav(o, /^Data/).getAttribute('aria-current'), 'true');
    // Its folder opens at the file.
    await row(o, 'compare.csv').click();
    await heading(o, 'compare.csv').waitFor();
    await o.page.locator('main').getByTitle('Open this folder in the file browser').click();
    await files(o).getByRole('heading', { level: 1, name: DRIFT }).waitFor();
    await until('the file in it', async () => (await focused(o)).startsWith('compare.csv'));
  }, { width: 900, height: 620 }],
  ['in a low window a page opens at its top, and the menu of a conversation is at hand', async (o) => {
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1.3));
    const main = o.page.locator('main');
    const top = (): Promise<number> => main.evaluate((one) => one.scrollTop);
    await button(o, 'Back up everything').click();
    await button(o, 'Save backup').waitFor();
    await main.evaluate((one) => one.scrollTo(0, 9999));
    assert.ok((await top()) > 50, 'it is the page that scrolls');
    await nav(o, /tide-clock/).click();
    await heading(o, 'tide-clock').waitFor();
    await main.evaluate((one) => one.scrollTo(0, 150));
    assert.ok((await top()) > 100, 'a long page');
    await button(o, 'Back up everything').click();
    await button(o, 'Save backup').waitFor();
    assert.equal(await top(), 0, 'and the next starts at its top');

    await nav(o, /^All projects/).click();
    await search(o).fill('Count the boats');
    await talk(o, 'Count the boats').click();
    await heading(o, 'Count the boats').waitFor();
    const more = button(o, 'More');
    await more.focus();
    await o.page.keyboard.press('Enter');
    await until('the menu has the keyboard', async () => (await focused(o)) === 'Save as Markdown');
    await o.page.keyboard.press('Escape');
    await more.and(o.page.locator(':focus')).waitFor();
    // It is open in Claude Code: nothing is asked that will be refused.
    await more.press('Enter');
    await main.getByRole('button', { name: 'Remove' }).click();
    await o.page.getByText('Close it first').waitFor();
    assert.equal(await o.page.getByRole('dialog').count(), 0);
    await button(o, 'Your messages').press('Enter');
    await until('the field has the keyboard', async () => o.page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Find one of your messages'));
    await main.getByText('Message 1 of 4').waitFor();
    await main.locator('[data-ask]').nth(2).click();
    await o.page.locator('main h1:focus').waitFor();
    await main.getByText('You stopped Claude here').waitFor();
  }, { width: 900, height: 620, prepare: async (sample) => {
    const cwd = sample.code('harbour-map');
    const say = (type: 'user' | 'assistant', text: string): string => `${JSON.stringify({ type, uuid: crypto.randomUUID(), timestamp: '2026-03-14T10:00:00Z', message: { role: type, content: [{ type: 'text', text }] } })}\n`;
    const answers = Array.from({ length: 30 }, (_, i) => say('assistant', `Quay ${i}: ${i % 7} boats.`)).join('');
    await fsp.writeFile(path.join(sample.configDir, 'projects', folderName(cwd), `${LONG}.jsonl`), say('user', 'Count the boats') + answers + say('user', '<bash-input>ls quays</bash-input>') + answers + say('user', 'And the buoys') + say('user', '[Request interrupted by user]') + say('user', 'No, only the boats') + answers);
    await fsp.mkdir(path.join(sample.configDir, 'sessions'), { recursive: true });
    await fsp.writeFile(path.join(sample.configDir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: LONG, cwd, name: 'boats' }));
  } }],
  ['the keyboard stays in the list when its file is deleted or written again', async (o) => {
    const at = path.join(await pads(o, 'harbour-map'), 'new');
    await nav(o, /^Files/).click();
    for (const name of ['harbour-map', 'Map the old moorings', 'new']) await row(o, name).click();
    await row(o, 'b.txt').focus();
    await fsp.rm(path.join(at, 'b.txt'));
    await until('the next row has it', async () => (await focused(o)).startsWith('c.txt'));
    await files(o).getByRole('button', { name: /^Changed/ }).click();
    await until('the newest first', async () => (await files(o).locator('button[data-row]').first().textContent())?.includes('a.txt') ?? false);
    await row(o, 'd.txt').focus();
    await fsp.writeFile(path.join(at, 'd.txt'), 'written again\n');
    await until('it is the first now', async () => (await files(o).locator('button[data-row]').first().textContent())?.includes('d.txt') ?? false);
    await until('and still has it', async () => (await focused(o)).startsWith('d.txt'));
    await o.page.keyboard.press('ArrowDown');
    await until('from there it goes on', async () => (await focused(o)).startsWith('a.txt'));
  }, { prepare: async (sample) => {
    const folder = path.join(await pads({ sample }, 'harbour-map'), 'new');
    await fsp.mkdir(folder);
    const now = Date.now() / 1000 - 600;
    for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) {
      await fsp.writeFile(path.join(folder, `${name}.txt`), `${name}\n`);
      await fsp.utimes(path.join(folder, `${name}.txt`), now, now - i * 60);
    }
  } }],
  ['thousands of new files in one scratchpad take nothing from the others', async (o) => {
    await nav(o, /^Conversations/).click();
    const strip = talk(o, DRIFT).locator('.strip img');
    await until('its pictures', async () => (await strip.count()) === 4);
    await until('they are drawn', () => strip.evaluateAll((all) => all.every((one) => (one as HTMLImageElement).naturalWidth > 0)));
    await nav(o, /tide-clock/).click();
    await o.page.locator('main .pictures button').first().waitFor();
    assert.equal(await o.page.locator('main .pictures button').count(), 6);
  }, { prepare: async (sample) => {
    const folder = path.join(await pads({ sample }, 'harbour-map'), 'tiles');
    await fsp.mkdir(folder);
    const late = Date.now() / 1000;
    await Promise.all(Array.from({ length: 3200 }, async (_, i) => {
      const file = path.join(folder, `tile-${i}.json`);
      await fsp.writeFile(file, '{}');
      await fsp.utimes(file, late, late);
    }));
  } }],
  ['a text leads to its neighbours, and says what is missing', async (o) => {
    await nav(o, /^Files/).click();
    for (const name of ['harbour-map', 'Map the old moorings', 'report']) await row(o, name).click();
    await row(o, 'report.md').click();
    const page = o.page.locator('main .prose');
    await page.getByText('The shop (can’t be shown)').waitFor();
    assert.equal(await page.locator('td').nth(1).evaluate((one) => getComputedStyle(one).textAlign), 'right');
    const heads = await headsWhile(o, async () => {
      await page.getByRole('link', { name: 'the last round' }).click();
      await heading(o, 'last round.md').waitFor();
      await measured(o, 'last round.md');
      await row(o, 'a-script-with-a-name-that-is-long-enough-to-wrap.py').click();
      await heading(o, /^a-script/).waitFor();
      await o.page.locator('main header').getByText('1,200 lines').waitFor({ state: 'attached' });
      await o.page.locator('main .text .cm-content').waitFor({ state: 'attached' });
    });
    for (const name of ['last round.md', 'a-script-with-a-name-that-is-long-enough-to-wrap.py']) assert.equal(heads[name]?.length, 1, `what a file still learns about itself moves nothing: ${name}, ${heads[name]?.join(' then ')}`);
    // Deep down, the folder one is in keeps its name.
    await nav(o, /^Files/).click(); // Where it was.
    await wayTo(o, 'Map the old moorings');
    for (const name of ['one-of-many', 'two-of-many', 'three-of-many', 'four-of-many', 'five-of-many', 'six-of-many', 'last']) await row(o, name).click();
    const name = files(o).getByRole('heading', { level: 1, name: 'last' });
    await name.waitFor();
    assert.ok(await name.evaluate((one) => { const range = document.createRange(); range.selectNodeContents(one); return one.clientWidth > 20 && one.scrollWidth <= one.clientWidth + 1; }), 'its whole name');
    assert.ok(o.complaints.every((one) => /404/.test(one)), o.complaints.join());
    o.complaints.length = 0; // The picture that is not there was asked for.
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'harbour-map');
    await fsp.mkdir(path.join(pad, 'report', 'notes'), { recursive: true });
    await fsp.writeFile(path.join(pad, 'report', 'report.md'), 'More in [the last round](notes/last%20round.md).\n\n![The shop](shop.png)\n\n| Quay | Boats |\n| --- | ---: |\n| North | 1,204 |\n');
    await fsp.writeFile(path.join(pad, 'report', 'notes', 'last round.md'), 'Nothing new.\n');
    await fsp.writeFile(path.join(pad, 'report', 'notes', 'a-script-with-a-name-that-is-long-enough-to-wrap.py'), 'print(1)\n'.repeat(1200));
    await fsp.mkdir(path.join(pad, 'one-of-many', 'two-of-many', 'three-of-many', 'four-of-many', 'five-of-many', 'six-of-many', 'last'), { recursive: true });
    await fsp.writeFile(path.join(pad, 'one-of-many', 'two-of-many', 'three-of-many', 'four-of-many', 'five-of-many', 'six-of-many', 'last', 'x.txt'), 'x\n');
  } }],
  ['the head of a page has its height from the start, whatever is still to come', async (o) => {
    const still = async (names: string[], go: () => Promise<void>): Promise<void> => {
      const heads = await headsWhile(o, go);
      assert.deepEqual(names.filter((name) => heads[name]?.length !== 1).map((name) => `${name}: ${heads[name]?.join(' then ')}`), []);
      assert.equal(heads['Conversation'], undefined, 'a page knows its name from the start');
    };
    await slow(o, 150, 'transcript');
    // Chosen while something is searched for, a project has no list yet that names the conversation of a file.
    await slow(o, 250, 'browse');
    await nav(o, /^postcards/).click();
    await search(o).fill('draw');
    await nav(o, /^harbour-map/).click();
    await o.page.getByText(`${DRAWN.length} results`).waitFor();
    await still(DRAWN, async () => {
      for (const name of DRAWN) {
        await results(o).locator(`[data-row$="${name}"]`).click();
        await heading(o, name).waitFor();
        await button(o, /its conversation/i).waitFor();
        await measured(o, name);
      }
    });
    // Nor has the page of that conversation.
    await still(['Map the old moorings'], async () => {
      await button(o, /its conversation/i).click();
      await measured(o, 'Map the old moorings, its text');
    });
    // How often someone wrote is known before what they wrote, and that there are files before which.
    await slow(o, 500, 'asks');
    await button(o, 'Clear the search').click();
    await nav(o, /^All projects/).click();
    await nav(o, /^Conversations/).click();
    await talk(o, DRIFT).locator('.strip').waitFor();
    await still([DRIFT, `${DRIFT}, its text`, 'Count the boats', 'Count the boats, its text'], async () => {
      await talk(o, DRIFT).click();
      await o.page.locator('main').getByLabel('Files of this conversation').waitFor();
      await measured(o, DRIFT, `${DRIFT}, its text`);
      await talk(o, 'Count the boats').click();
      await button(o, 'Your messages').waitFor();
      await measured(o, 'Count the boats', 'Count the boats, its text');
    });
    // A log that is no longer written says when that was. There is one more line for it in windows a little wider than this.
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(0.92));
    const pump = path.join(await pads(o, 'harbour-map'), 'pump.log');
    await fsp.appendFile(pump, 'pumping\n');
    await nav(o, /^Files/).click();
    for (const name of ['harbour-map', 'Map the old moorings', 'pump.log']) await row(o, name).click();
    const written = o.page.locator('main header').getByText('Being written');
    await written.waitFor();
    await still(['pump.log'], async () => {
      const before = Date.now() / 1000 - 600;
      await fsp.utimes(pump, before, before);
      await written.waitFor({ state: 'detached' });
    });
    // On a large screen everything has room beside the buttons, and what is still to come must not look as if it had none.
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(0.5));
    await slow(o, 200, 'text');
    await still(['tide.log'], async () => {
      await row(o, 'tide.log').click();
      await measured(o, 'tide.log');
      await o.page.locator('main header').getByText('3,000 lines').waitFor();
    });
  }, { width: 1024, height: 720, prepare: async (sample) => {
    const pad = await pads({ sample }, 'harbour-map');
    for (const name of DRAWN) await fsp.writeFile(path.join(pad, name), 'print(1)\n');
    for (const name of ['pump.log', 'tide.log']) await fsp.writeFile(path.join(pad, name), 'pumping\n'.repeat(3000));
    const say = (type: 'user' | 'assistant', text: string): string => `${JSON.stringify({ type, uuid: crypto.randomUUID(), timestamp: '2026-03-14T10:00:00Z', message: { role: type, content: [{ type: 'text', text }] } })}\n`;
    await fsp.writeFile(path.join(sample.configDir, 'projects', folderName(sample.code('harbour-map')), `${LONG}.jsonl`), ['Count the boats', 'And the buoys', 'No, only the boats'].map((one) => say('user', one) + say('assistant', 'Counted.')).join(''));
  } }],
  ['a folder of packages is saved without a login in it', async (o) => {
    await search(o).fill('node_modules');
    await results(o).locator('[data-row$="node_modules"]').first().click();
    await o.page.locator('main').getByText('Downloaded packages').first().waitFor();
    const to = path.join(o.root, 'packages');
    await o.answer(to);
    await o.page.locator('main').getByRole('button', { name: 'Save a copy' }).first().click();
    await o.page.getByText('Copy saved').waitFor();
    const saved = await fsp.readdir(to, { recursive: true });
    assert.ok(saved.some((one) => one.endsWith('index.js')) && !saved.some((one) => one.includes('credentials')), saved.join());
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    await fsp.writeFile(path.join(pad, 'check', 'node_modules', 'left-pad', '.credentials.json'), '{"accessToken":"not to be copied"}\n');
  } }],
  ['the list keeps the keyboard when a conversation or a note in it is written', async (o) => {
    const look = (): Promise<unknown> => o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await nav(o, /^Conversations/).click();
    const file = (await talk(o, 'Queue photos').getAttribute('data-row'))!;
    await talk(o, 'Queue photos').click();
    await heading(o, /Queue photos/).waitFor();
    await fsp.appendFile(file, `${JSON.stringify({ type: 'user', uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: 'Another thing' } })}\n`);
    await look();
    await until('it is the first now', async () => (await results(o).locator('[data-row]').first().textContent())?.includes('Queue photos') ?? false);
    await until('and has the keyboard', async () => (await focused(o)).startsWith('Queue photos'));
    await o.page.keyboard.press('ArrowDown');
    await heading(o, /Queue photos/).waitFor({ state: 'detached' });
    await nav(o, /^Memory notes/).click();
    const note = results(o).getByRole('button', { name: /Marta signs/ }).first();
    await note.click();
    await fsp.rm((await note.getAttribute('data-row'))!);
    await look();
    await note.waitFor({ state: 'detached' });
    assert.ok(await results(o).evaluate((list) => list.contains(document.activeElement)), 'another row has it');
  }],
  ['the numbers of the other projects outlast a change in one', async (o) => {
    const others = nav(o, /tide-clock/);
    await until('all are counted', async () => /5\d$/.test((await others.textContent())?.trim() ?? ''));
    const before = await others.textContent();
    await nav(o, /^harbour-map/).click();
    await results(o).getByRole('button', { name: /Who to ask about buoys/ }).click();
    await heading(o, 'Who to ask about buoys').waitFor();
    await o.page.locator('main').getByRole('button', { name: 'Remove' }).first().click();
    await o.page.getByRole('dialog').getByRole('button', { name: /Remove/ }).click();
    await o.page.getByRole('button', { name: 'Undo' }).waitFor();
    await o.page.waitForTimeout(300);
    assert.equal(await others.textContent(), before);
  }],
  ['what is found leads to a list that has it, and Latest leads back to what it left', async (o) => {
    const { keyboard } = o.page;
    const find = async (name: string): Promise<void> => {
      await search(o).fill('boat');
      await o.page.getByText(/^\d+ results?/).waitFor();
      await results(o).locator(`[data-row$=${JSON.stringify(name)}]`).click();
      await heading(o, name).waitFor();
      await button(o, 'Clear the search').click();
      await until(`${name} in its list`, async () => (await row(o, name.replace(/\.\w+$/, '')).getAttribute('aria-current', { timeout: 200 }).catch(() => null)) === 'true');
    };
    await nav(o, /^Files/).click();
    for (const name of ['harbour-map', 'Map the old moorings', 'one']) await row(o, name).click();
    await nav(o, /^Logs/).click();
    await find('boat-log.log');
    assert.equal(await nav(o, /^Logs/).getAttribute('aria-current'), 'true', 'it is a log, and stays among them');
    await find('boat-plan.md');
    assert.notEqual(await nav(o, /^Logs/).getAttribute('aria-current'), 'true');
    await keyboard.press('Alt+ArrowLeft');
    await until('the logs again', async () => (await nav(o, /^Logs/).getAttribute('aria-current')) === 'true');
    await nav(o, /^Media/).click();
    await find('boat-chart.pdf');
    assert.equal(await show(o, 'Gallery').getAttribute('aria-pressed'), 'true', 'a PDF is in the gallery');
    // Over a link to a file that the list of documents does not have.
    await nav(o, /^Documents/).click();
    await row(o, 'boat-plan.md').click();
    await o.page.locator('main .prose').getByRole('link', { name: 'the script' }).click();
    await heading(o, 'draw.py').waitFor();
    await row(o, 'boat-plan.md').focus();
    await keyboard.press('ArrowDown');
    await heading(o, 'draw.py').waitFor({ state: 'detached' });
    await keyboard.press('Alt+ArrowLeft');
    await heading(o, 'draw.py').waitFor();
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'harbour-map');
    for (const folder of ['one', 'two']) await fsp.mkdir(path.join(pad, folder));
    for (const [file, text] of Object.entries({ 'one/boat-a.txt': 'x\n', 'one/boat-log.log': 'x\n', 'two/boat-plan.md': 'Made by [the script](draw.py).\n', 'two/draw.py': 'print(1)\n', 'two/boat-chart.pdf': PDF })) await fsp.writeFile(path.join(pad, file), text);
  } }],
  ['a folder says nothing about another, and packages nothing false', async (o) => {
    const foot = files(o).locator('footer');
    await nav(o, /^Files/).click();
    for (const name of ['tide-clock', DRIFT, 'check']) await row(o, name).click();
    await foot.locator('.bar').waitFor();
    await row(o, 'empty-ones').click();
    await foot.getByText('2 items, 0 bytes').waitFor();
    assert.equal(await foot.locator('.bar').count(), 0);
    await o.page.keyboard.press('Backspace');
    await foot.locator('.bar').waitFor();
    await row(o, 'node_modules').click();
    await foot.getByText('1 item', { exact: true }).waitFor();
    assert.equal(await foot.locator('.bar').count(), 0, 'its size is not known');
    await row(o, 'left-pad').click();
    await show(o, 'Latest').click();
    await files(o).getByText('Downloaded packages are left out').waitFor();
    // What a conversation left, when none of its pictures can be shown.
    await nav(o, /^All projects/).click();
    await nav(o, /^Conversations/).click();
    const talks = talk(o, 'Map the old moorings');
    await talks.getByText('Media').waitFor();
    assert.equal(await talks.locator('.strip').count(), 0);
  }, { prepare: async (sample) => {
    const folder = path.join(await pads({ sample }, 'tide-clock'), 'check', 'empty-ones');
    await fsp.mkdir(folder);
    for (const name of ['done', 'started']) await fsp.writeFile(path.join(folder, name), '');
    const pad = await pads({ sample }, 'harbour-map');
    for (const name of ['moorings-1962.svg', 'moorings-today.svg']) await fsp.rm(path.join(pad, name));
    for (const name of ['one.png', 'two.png']) await fsp.writeFile(path.join(pad, name), 'no picture');
  } }],
  ['the full window answers to the arrow keys after every click in it', async (o) => {
    const viewer = o.page.getByRole('dialog');
    const at = async (name: string): Promise<void> => viewer.getByRole('heading', { name }).waitFor();
    await nav(o, /^Files/).click();
    for (const name of ['harbour-map', 'Map the old moorings', 'pictures']) await row(o, name).click();
    await show(o, 'Gallery').click();
    await tile(o, 'a.png').click();
    await viewer.getByRole('button', { name: 'c.png' }).click();
    await at('c.png');
    await o.page.keyboard.press('ArrowRight');
    await at('d.png');
    await viewer.getByRole('button', { name: 'Next' }).click();
    await at('e.png');
    await o.page.keyboard.press('ArrowLeft');
    await at('d.png');
    await o.page.keyboard.press('Home');
    await viewer.getByRole('button', { name: 'Larger' }).click();
    for (const name of ['b.png', 'c.png']) {
      await o.page.keyboard.press('ArrowRight');
      await at(name);
    }
  }, { prepare: async (sample) => {
    const folder = path.join(await pads({ sample }, 'harbour-map'), 'pictures');
    await fsp.mkdir(folder);
    const now = Date.now() / 1000 - 600;
    for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) {
      await fsp.writeFile(path.join(folder, `${name}.png`), name === 'b' ? 'no picture' : drift(600, 400));
      await fsp.utimes(path.join(folder, `${name}.png`), now - i, now - i);
    }
  } }],
  ['beside a page the names in the menu and over the files are whole', async (o) => {
    const cut = (): Promise<string[]> => o.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('nav .parts .one-line, header.compact .one-line')].filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent));
    await nav(o, /^All projects/).click();
    for (const [kind, part] of [[/^Memory notes/, /^About the project/], [/^Files/, /^Documents/]] as const) {
      await nav(o, kind).click();
      await nav(o, part).waitFor();
      assert.deepEqual(await cut(), [], String(kind));
    }
    await show(o, 'Latest').click();
    await files(o).locator('button[data-row]').first().click();
    await files(o).getByRole('heading', { name: 'All projects', level: 2 }).waitFor();
    assert.deepEqual(await cut(), [], 'over the files');
    // Its head says what it has room for, and Tab finds nothing there that can't be seen.
    const long = o.page.locator('main header').getByText(/^\d+ lines$/);
    await long.waitFor();
    assert.ok(await long.evaluate((one) => { const { left, top, width, height } = one.getBoundingClientRect(); return one.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }), 'how long it is can be read');
    assert.equal(await o.page.getByTitle('Open this folder in the file browser').isVisible(), false);
    // Two lines hold what one does not.
    await nav(o, /^Files/).click();
    await show(o, 'Folders').click();
    await nav(o, /^All projects/).click();
    for (const name of ['tide-clock', DRIFT]) await row(o, name).click();
    await row(o, 'Command output').waitFor();
    assert.deepEqual(await files(o).locator('.kind .tone').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight + 1).map((one) => one.textContent)), []);
  }, { width: 1024, height: 720 }],
  ['without room a row keeps its date, a title its beginning, and the name of a file its ending', async (o) => {
    const full = await o.page.evaluate(() => innerWidth);
    // Any narrower, the page stands in the place of the list.
    const sizes = [1440, 1360, 1310, 1200, 1108, 993, 900].map((wide) => full / wide);
    await nav(o, /^Memory notes/).click();
    for (const by of sizes) {
      await zoomed(o, by);
      const kind = results(o).locator('[data-row]').filter({ hasText: SHOP }).locator('.word');
      await kind.scrollIntoViewIfNeeded();
      assert.deepEqual(await kind.evaluate((one) => [one.clientWidth > 0, one.scrollWidth <= one.clientWidth]), [true, true], `what kind of note it is, at ${by}`);
    }
    await nav(o, /^Everything/).click();
    await nav(o, /tide-clock/).click();
    for (const by of sizes) {
      await zoomed(o, by);
      await talk(o, DRIFT).scrollIntoViewIfNeeded();
      assert.deepEqual(await talk(o, DRIFT).locator('.facts').evaluate((facts) => {
        const [box, date] = [facts.getBoundingClientRect(), facts.querySelector('.date')!.getBoundingClientRect()];
        const sorts = [...facts.querySelectorAll('.left')].map((one) => one.getBoundingClientRect()).filter((one) => one.top < box.bottom - 1);
        // One that has no room is not there at all.
        return [sorts.length > 0, date.right <= box.right + 1 && date.bottom <= box.bottom + 1, sorts.every((one) => one.right <= (one.top < date.bottom - 1 && one.bottom > date.top + 1 ? date.left : box.right + 1))];
      }), [true, true, true], `at ${by}`);
    }
    await nav(o, /^Files/).click();
    const cut = (name: string): Promise<number> => row(o, name).locator('.start').count();
    assert.equal(await cut(DRIFT), 0, 'the title of a conversation');
    await row(o, DRIFT).click();
    for (const how of ['Folders', 'Latest'] as const) {
      await show(o, how).click();
      await row(o, 'clock-face-night.svg').waitFor();
      assert.equal(await cut('clock-face-night.svg'), 1, `${how}: the name of a file`);
      if (how === 'Folders') await row(o, 'Command output').click();
      assert.equal(await cut('Watch the display for an hour'), 0, `${how}: what a command does`);
      if (how === 'Folders') await wayTo(o, DRIFT);
    }
    // Beside a long title, the name of a project is whole as long as it leaves room for that.
    await nav(o, /^All projects/).click();
    await nav(o, /^Files/).click();
    await show(o, 'Latest').click();
    for (const by of [...sizes, full / 760, full / 640]) {
      await zoomed(o, by);
      const row = files(o).locator('.row').filter({ hasText: MOORINGS }).first();
      await row.scrollIntoViewIfNeeded();
      const [project, title] = await row.locator('.where').evaluate((one) => [...one.querySelectorAll('.one-line')].map((name) => [name.clientWidth, name.scrollWidth] as const));
      assert.ok(project![0] > 40 && project![1] <= project![0] && (title![0] > 60 || (title![0] === 0 && full / by < 700)), `project and title at ${by}: ${String(project)}, ${String(title)}`);
      // A short title leaves its room to a long name.
      const room = await row.evaluate((one) => {
        const twin = one.cloneNode(true) as HTMLElement;
        const where = twin.querySelector<HTMLElement>('.where')!;
        const [name, title] = [...where.querySelectorAll<HTMLElement>('.one-line')];
        [name!.textContent, title!.textContent] = ['museum-ticket-shop-of-the-old-harbour-and-its-lighthouse', 'Fix it'];
        where.style.setProperty('--title', '6ch');
        one.after(twin);
        const text = document.createRange();
        text.selectNodeContents(title!);
        const beside = getComputedStyle(where).flexDirection === 'row' && title!.clientWidth > 0;
        const free = beside && name!.scrollWidth > name!.clientWidth ? where.getBoundingClientRect().right - text.getBoundingClientRect().right : 0;
        twin.remove();
        return free;
      });
      assert.ok(room > -1 && room < 30, `${room} px are free at ${by} beside a name that is cut`);
    }
    // In the smallest window at twice the size, the names of the newest files are what is left.
    await zoomed(o, full / 450);
    assert.ok(await files(o).locator('.row .title').first().evaluate((one) => one.clientWidth > 90 && one.getBoundingClientRect().width > 90), 'their names have room');
  }, { prepare: async (sample) => {
    const folder = path.join(sample.configDir, 'projects', folderName(sample.code(SHOP)), 'memory');
    for (const one of [folder, sample.code(SHOP)]) await fsp.mkdir(one, { recursive: true });
    await fsp.writeFile(path.join(folder, 'tickets.md'), '---\nname: tickets\ndescription: Children pay from their sixth birthday on\nmetadata:\n  type: project\n---\n\nThe till knows no other age.\n');
    await fsp.utimes(path.join(folder, 'tickets.md'), new Date('2025-12-28T10:00:00Z'), new Date('2025-12-28T10:00:00Z'));
    const talks = path.join(sample.configDir, 'projects', folderName(sample.code('harbour-map')));
    for (const one of await fsp.readdir(talks)) if (one.endsWith('.jsonl')) await fsp.appendFile(path.join(talks, one), `${JSON.stringify({ type: 'custom-title', customTitle: MOORINGS })}\n`);
  } }],
  ['the day a file expires can be read at every width, and moves nothing when it changes', async (o) => {
    await nav(o, /^Files/).click();
    for (const name of ['tide-clock', DRIFT, 'compare.csv']) await row(o, name).click();
    const due = o.page.locator('main header').getByText(/^Expires /);
    await due.waitFor();
    for (let by = 0.8; by < 1.8; by += 0.05) {
      await zoomed(o, by);
      const [short, long] = await due.evaluate((one) => ['Expires from 3 Jan', 'Expires from 28 Sept 2027'].map((text) => {
        one.textContent = text;
        const [a, b] = [one.getBoundingClientRect(), one.parentElement!.getBoundingClientRect()];
        const seen = a.width > 0 && a.right <= b.right + 0.5 && a.bottom <= b.bottom + 0.5;
        return { height: one.closest('header')!.clientHeight, seen, whole: one.scrollWidth <= one.clientWidth || b.width < 169 };
      }));
      assert.deepEqual([short, long], [{ height: short?.height, seen: true, whole: true }, short], `at ${by.toFixed(2)}`);
      // The folder comes in sight for the keyboard, also where it has no room, and leaves it again.
      const folder = o.page.getByTitle('Open this folder in the file browser');
      if (!(await folder.isVisible())) continue;
      await o.page.locator('main header .project').focus();
      await o.page.keyboard.press('Tab');
      await folder.and(o.page.locator(':focus')).waitFor();
      await o.page.keyboard.press('Tab');
      assert.equal(await due.evaluate((one) => one.parentElement!.scrollTop), 0, `the day is back, at ${by.toFixed(2)}`);
    }
  }],
  ['in a small window a file tells its size and date, and a row with the keyboard is in sight', async (o) => {
    const zoom = (by: number): Promise<void> => o.app.evaluate(({ BrowserWindow }, by) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(by), by);
    await nav(o, /^Conversations/).click();
    const strip = results(o).locator('.strip').filter({ hasText: /\+\d/ }).first();
    assert.ok(await strip.evaluate((one) => one.scrollWidth <= one.clientWidth), 'how many more pictures there are can be read');
    await nav(o, /^Files/).click();
    for (const name of ['tide-clock', DRIFT]) await row(o, name).click();
    for (const [name, size] of [['notes-for-marta.md', '141 bytes'], ['drift-by-hour.png', /\d+ KB/], ['a-day.webm', '33 KB']] as const) {
      await row(o, name.slice(0, 5)).click();
      await heading(o, name).waitFor();
      for (const fact of [size, /1[34] Mar 2026/]) {
        const one = o.page.locator('main header .meta').getByText(fact).first();
        assert.ok(await one.evaluate((one) => { const [a, b] = [one.getBoundingClientRect(), one.closest('header')!.getBoundingClientRect()]; return a.height > 0 && a.bottom <= b.bottom && a.right <= b.right; }), `${name}: ${String(fact)}`);
      }
    }
    await zoom(1.3);
    await nav(o, /^Files/).click();
    await show(o, 'Latest').click();
    await files(o).locator('button[data-row]').first().focus();
    for (let i = 0; i < 14; i++) {
      await o.page.keyboard.press('ArrowDown');
      await o.page.waitForTimeout(40);
      assert.ok(await o.page.evaluate(() => { const { top, bottom } = document.activeElement!.getBoundingClientRect(); return document.activeElement!.matches('[data-row]') && top >= 0 && bottom <= innerHeight; }), `after ${i + 1} steps`);
    }
    // Choosing in a menu gives the keyboard back.
    await o.answer(null);
    await nav(o, /^Conversations/).click();
    await talk(o, DRIFT).click();
    await heading(o, DRIFT).waitFor();
    await button(o, 'More').press('Enter');
    await until('the menu has the keyboard', async () => (await focused(o)) === 'Save as Markdown');
    await o.page.keyboard.press('Enter');
    await button(o, 'More').and(o.page.locator(':focus')).waitFor();
  }, { width: 900, height: 620 }],
];
