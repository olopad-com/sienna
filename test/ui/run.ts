/**
 * Drives the built app the way a person would, on an invented library.
 * Scenarios run side by side, each with its own window and its own files.
 *
 *   npm run build && npm run test:ui [-- <part of a name>]
 */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright-core';
import { folderName } from '../../src/core/paths.ts';
import { fileScenarios } from './files.ts';
import { moveScenarios } from './moves.ts';
import { readerScenarios } from './reader.ts';
import { open, type Opened } from './open.ts';
import { button, data, files, heading, nav, pads, row, search, show, there, until, type Scenario } from './steps.ts';

const AT_ONCE = 4;
const RUNNING = '33333333-2222-4333-8444-555555555555';
const record = (role: 'user' | 'assistant', content: unknown): string => `${JSON.stringify({ type: role, uuid: crypto.randomUUID(), timestamp: '2026-03-14T10:00:00Z', message: { role, content } })}\n`;
const asked = (id: string, command: string, more = {}): string => record('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command, description: `Step ${id}`, ...more } }]);
const answered = (id: string, content: string): string => record('user', [{ type: 'tool_result', tool_use_id: id, content }]);
const scenarios: Scenario[] = [
  ['starts on the project that needs help and offers the renamed folder', async (o) => {
    await heading(o, 'tide-clock').waitFor();
    await o.page.getByText('~/code/harbour-clock').waitFor();
    assert.equal(await o.page.getByLabel('Results').getByText('kiosk', { exact: true }).count(), 0, 'a folder inside a lost one is not a second problem');
  }],
  ['search finds, the arrow keys open, and Escape clears', async (o) => {
    await search(o).fill('harbour office');
    await o.page.getByText(/^[78] results in 2 projects/).waitFor();
    await o.page.keyboard.press('ArrowDown');
    await o.page.keyboard.press('ArrowDown');
    await heading(o, 'Who to ask about buoys').waitFor();
    assert.ok(await o.page.evaluate(() => (CSS.highlights.get('found')?.size ?? 0) > 0), 'the words are marked in the note');
    await o.page.keyboard.press('Control+k');
    await o.page.keyboard.press('Escape');
    assert.equal(await search(o).inputValue(), '');
    await o.page.getByText('Need attention').waitFor();
  }],
  ['a search hit opens the conversation where the words are', async (o) => {
    await search(o).fill('published tables');
    await o.page.getByLabel('Results').getByRole('button', { name: /Fix the spring tide drift/ }).click();
    await heading(o, 'Fix the spring tide drift').waitFor();
    await o.page.locator('main .prose').getByText('I’ll compare what the clock showed').waitFor();
    await o.page.locator('summary', { hasText: '2 steps' }).click();
    await o.page.locator('summary', { hasText: 'Bash' }).click();
    await o.page.getByText('harbour office 13:58').waitFor();
  }],
  ['steps side by side say they are working until each has its answer', async (o) => {
    const file = path.join(data(o, 'harbour-map'), `${RUNNING}.jsonl`);
    await nav(o, /^harbour-map/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: /Try all four/ }).click();
    await o.page.locator('main .piece').first().waitFor();
    const group = o.page.locator('main .steps > details');
    const says = async (...ends: string[]): Promise<void> => until(`the steps say ${ends.join(', ')}`, async () => {
      const rows = await group.locator('details > summary').evaluateAll((all) => all.map((one) => one.querySelector('.got')?.textContent?.trim()));
      return rows.join() === ends.join();
    });
    // Two of the steps are in the first part that is read, and two in the next.
    await group.locator('summary').first().click();
    await says('Working', 'Working', 'Working', 'Working');
    await fsp.appendFile(file, answered('c', '') + answered('a', 'title: Hello\ncontent: First words'));
    await says('2 lines', 'Working', 'No output', 'Working');
    await group.locator('summary', { hasText: 'Step a' }).click();
    await group.getByText('Outside the sandbox, stops after 5 min').waitFor();
    await group.getByText('cat <<EOF\ndescription: Hello\nEOF').waitFor();
    await fsp.appendFile(file, answered('b', 'done') + record('assistant', [{ type: 'text', text: 'Three are done.' }]) + record('user', 'Leave the last one.'));
    await says('2 lines', '1 line', 'No output', 'No answer');
    await group.locator('summary', { hasText: 'Step d' }).click();
    await group.getByText('No answer was recorded.').waitFor();
  }, { prepare: async (sample) => {
    const cwd = sample.code('harbour-map');
    const before = Array.from({ length: 77 }, (_, i) => record('assistant', [{ type: 'text', text: `Mooring ${i}` }])).join('');
    await fsp.writeFile(path.join(sample.configDir, 'projects', folderName(cwd), `${RUNNING}.jsonl`), record('user', 'Try all four') + before
      + asked('a', 'cat <<EOF\ndescription: Hello\nEOF', { dangerouslyDisableSandbox: true, timeout: 300_000 }) + asked('b', 'npm test') + asked('c', 'mkdir x') + asked('d', 'npm run build'));
    await fsp.mkdir(path.join(sample.configDir, 'sessions'), { recursive: true });
    await fsp.writeFile(path.join(sample.configDir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: RUNNING, cwd, name: 'moorings' }));
  } }],
  ['reconnects a renamed project, and undoes it', async (o) => {
    await button(o, 'Reconnect').click();
    await button(o, 'Move to harbour-clock').click();
    await heading(o, 'tide-clock moved to harbour-clock').waitFor();
    assert.ok(await there(path.join(data(o, 'harbour-clock'), 'memory', 'MEMORY.md')));
    assert.equal(await there(data(o, 'tide-clock')), false);
    await button(o, 'Open harbour-clock').click();
    await heading(o, 'harbour-clock').waitFor();
    await button(o, 'Changes').click();
    await button(o, 'Undo').click();
    await o.page.getByRole('status').getByText('Undone').waitFor();
    assert.ok(await there(path.join(data(o, 'tide-clock'), 'memory', 'MEMORY.md')));
  }],
  ['a move that has to wait says why beside its button', async (o) => {
    await button(o, 'Reconnect').click();
    await o.page.locator('main footer').getByText('Close that session first').waitFor();
    assert.ok(await button(o, 'Move to harbour-clock').isDisabled());
  }, { prepare: async (sample) => {
    const folder = path.join(sample.configDir, 'sessions');
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, '1.json'), JSON.stringify({ pid: process.pid, sessionId: path.basename(path.dirname(await pads({ sample }, 'tide-clock'))), cwd: sample.code('tide-clock'), name: '' }));
  } }],
  ['copies a project into a new folder, chosen in the system dialog', async (o) => {
    const to = o.sample.code('river-map');
    await fsp.mkdir(to);
    await nav(o, /^harbour-map/).click();
    await button(o, 'Carry to another folder').click();
    assert.ok(await o.page.getByRole('button', { name: 'Choose a folder first' }).isDisabled());
    await o.answer(null);
    await button(o, 'Choose a folder').click();
    await o.answer(to);
    await button(o, 'Choose a folder').click();
    await button(o, 'Copy to river-map').click();
    await heading(o, 'harbour-map copied to river-map').waitFor();
    assert.deepEqual((await fsp.readdir(path.join(data(o, 'river-map'), 'memory'))).sort(), (await fsp.readdir(path.join(data(o, 'harbour-map'), 'memory'))).sort());
    await button(o, 'Undo').click();
    await o.page.getByRole('status').getByText('Undone').waitFor();
    assert.equal(await there(data(o, 'river-map')), false);
  }],
  ['backs up, loses everything, and restores', async (o) => {
    const file = path.join(o.root, 'all.sienna');
    await button(o, 'Back up everything').click();
    await o.page.emulateMedia({ forcedColors: 'active' });
    const ticks = await o.page.locator('main label').evaluateAll((all) => all.map((one) => [one.querySelector('input')?.checked, one.querySelector('svg')?.checkVisibility({ visibilityProperty: true })]));
    assert.ok(ticks.some(([on]) => !on) && ticks.every(([on, tick]) => on === tick), 'with a contrast theme, only what is on has a tick');
    await o.page.emulateMedia({ forcedColors: null });
    await o.answer(file);
    await button(o, 'Save backup').click();
    await heading(o, 'Backup saved and checked').and(o.page.locator(':focus')).waitFor();
    await fsp.rm(path.join(o.sample.configDir, 'projects'), { recursive: true });
    await button(o, 'Restore').click();
    await heading(o, 'Restore all.sienna').waitFor();
    await o.page.getByRole('checkbox', { name: /^night-bus/ }).uncheck({ force: true });
    assert.equal(await o.page.getByRole('checkbox', { name: /^MCP servers and allowed tools/ }).isChecked(), false, 'nothing that runs comes back unasked');
    await o.page.getByText('tides-mcp').waitFor();
    await button(o, 'Restore 8 projects').click();
    await heading(o, '8 projects restored').waitFor();
    await o.page.getByRole('listitem').filter({ hasText: 'tide-clock' }).getByText('7 notes, 3 conversations').waitFor();
    assert.ok(await there(path.join(data(o, 'tide-clock'), 'memory', 'who-signs-off.md')));
    assert.equal(await there(data(o, 'night-bus')), false);
    assert.equal(await fsp.readlink(path.join(data(o, 'field-notes'), 'memory')), path.join(data(o, 'field-app'), 'memory'));
  }],
  ['a file that is not a backup is refused in plain words', async (o) => {
    const file = path.join(o.root, 'holiday.sienna');
    await fsp.writeFile(file, 'not a backup');
    await o.answer(file);
    await button(o, 'Restore').click();
    await o.page.getByText('not a Sienna backup').waitFor();
  }],
  ['the dialog survives a drag that ends outside it', async (o) => {
    await search(o).fill('Marta signs');
    await o.page.getByLabel('Results').getByRole('button', { name: /^Marta signs off/ }).click();
    const dialog = o.page.getByRole('dialog');
    await button(o, 'Remove').click();
    const text = (await dialog.locator('p').boundingBox())!;
    const box = (await dialog.boundingBox())!;
    const [x, y] = [box.x / 2, box.y / 2 + 60];
    await o.page.mouse.move(text.x + 20, text.y + 10);
    await o.page.mouse.down();
    await o.page.mouse.move(x, y, { steps: 6 });
    await o.page.mouse.up();
    assert.ok(await dialog.isVisible(), 'pressed inside, let go outside: stays open');
    await o.page.mouse.move(x, y);
    await o.page.mouse.down();
    await o.page.mouse.move(text.x + 20, text.y + 10, { steps: 6 });
    await o.page.mouse.up();
    assert.ok(await dialog.isVisible(), 'pressed outside, let go inside: stays open');
    await o.page.mouse.click(x, y);
    await dialog.waitFor({ state: 'detached' });
    await button(o, 'Remove').click();
    await o.page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await button(o, 'Remove').and(o.page.locator(':focus')).waitFor();
    const note = path.join(data(o, 'tide-clock'), 'memory', 'who-signs-off.md');
    await button(o, 'Remove').click();
    await button(o, 'Remove note').click();
    await o.page.getByRole('status').getByText('Note removed').waitFor();
    assert.equal(await there(note), false);
    await o.page.locator('main h1:focus').waitFor();
    await o.page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await o.page.getByText('Undone').waitFor();
    assert.ok(await there(note));
  }],
  ['text from a note or a picture can’t run, load or reach anything', async (o) => {
    await search(o).fill('hostile');
    await o.page.getByLabel('Results').getByRole('button', { name: /hostile/i }).first().click();
    await o.page.locator('main .prose').getByText('hostile').first().waitFor();
    assert.equal(await o.page.locator('main .prose :is(script, iframe, [onerror])').count(), 0);
    assert.equal(await o.page.locator('main .prose a[href^="javascript"]').count(), 0);
    await o.page.evaluate('globalThis.__name = (work) => work'); // The test runner's compiler expects it.
    const tried = await o.page.evaluate(async () => {
      const load = (url: string): Promise<boolean> => new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      });
      return {
        outside: await load('sienna://file/?path=%2Fusr%2Fshare%2Fpixmaps%2Fdebian-logo.png'),
        secret: await fetch('sienna://file/?path=%2Fetc%2Fpasswd').then((r) => r.ok, () => false),
        up: await fetch('sienna://app/../main/main.cjs').then((r) => r.ok, () => false),
        network: await fetch('https://example.com').then(() => true, () => false),
        window: window.open('https://example.com') !== null,
        node: typeof (globalThis as { require?: unknown }).require,
        ran: (globalThis as { hacked?: boolean }).hacked ?? false,
        wrong: await window.sienna.call('host', 'constructor', []).then((answer) => answer.ok),
        file: await window.sienna.call('host', 'openLink', ['file:///etc/passwd']).then((answer) => answer.ok),
        show: await window.sienna.call('host', 'saveCopy', ['/etc/passwd']).then((answer) => answer.ok),
      };
    });
    assert.deepEqual(tried, { outside: false, secret: false, up: false, network: false, window: false, node: 'undefined', ran: false, wrong: false, file: false, show: false });
    o.complaints.length = 0; // Being refused is noted in the console, which is the point here.
  }, { prepare: (sample) => fsp.writeFile(path.join(sample.configDir, 'projects', folderName(sample.code('postcards')), 'memory', 'hostile.md'), '---\nname: hostile\ndescription: A hostile note\n---\n\nhostile <img src=x onerror="hacked=true"> <script>hacked=true</script> [x](javascript:hacked=true) ![](https://example.com/a.png)\n') }],
  ['explains itself when Claude Code has never been used', async (o) => {
    await heading(o, /hasn’t kept anything/).waitFor();
    await button(o, 'Restore a backup').waitFor();
  }, { prepare: (sample) => fsp.rm(path.join(sample.configDir, 'projects'), { recursive: true }) }],
  ['nothing sticks out in the smallest window', async (o) => {
    const fits = async (where: string): Promise<void> => {
      await o.page.waitForTimeout(120);
      const wide = await o.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main, main article, nav, section, header, search')].filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => `${one.tagName} ${one.scrollWidth} > ${one.clientWidth}`));
      assert.deepEqual(wide, [], where);
    };
    await fits('project');
    await button(o, 'Reconnect').click();
    await button(o, /^Move to/).waitFor();
    await fits('reconnect');
    await button(o, 'Back up everything').click();
    await button(o, 'Save backup').waitFor();
    await fits('backup');
    await button(o, 'Changes').click();
    await fits('changes');
    await button(o, 'Sienna').click();
    await fits('about');
    await search(o).fill('harbour office');
    await o.page.getByText(/^[78] results/).waitFor();
    for (const [i, row] of (await o.page.locator('section [data-row]').all()).entries()) {
      await row.click();
      await fits(`result ${i}`);
    }
    await o.page.keyboard.press('Control+k');
    await o.page.keyboard.press('Escape');
    await nav(o, /^Files/).click();
    await fits('the folder of the last result');
    await files(o).getByRole('button', { name: 'All projects' }).click();
    await fits('all projects');
    await row(o, 'tide-clock').click();
    await row(o, 'Fix the spring tide drift').click();
    for (const how of ['Gallery', 'Latest', 'Folders'] as const) {
      await show(o, how).click();
      await fits(how);
    }
    for (const name of ['compare.csv', 'notes-for-marta.md', 'phone.svg', 'tide-bell.wav', 'a-day.webm']) {
      await row(o, name).click();
      await heading(o, name).waitFor();
      await fits(name);
      assert.ok(await files(o).isVisible(), 'the folder stays beside the file');
    }
  }, { width: 900, height: 620 }],
  ['with a large zoom everything can still be read and reached', async (o) => {
    const reach = async (what: string, one: Locator): Promise<void> => {
      await one.scrollIntoViewIfNeeded();
      assert.ok(await one.evaluate((node) => {
        const { left, top, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }), what);
    };
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1.75));
    await reach('back up', button(o, 'Back up everything'));
    await button(o, 'Reconnect').click();
    await reach('move', button(o, /^Move to/));
    await reach('the last project', nav(o, /field-notes/));
    // There is room for one of them: the list, or the page.
    const list = o.page.getByLabel('Results');
    assert.equal(await list.isVisible(), false);
    await button(o, 'Show the list').click();
    await list.waitFor();
    assert.equal(await o.page.locator('main').isVisible(), false);
    await nav(o, /^Memory notes/).click();
    await list.getByText('Marta signs off').click();
    await heading(o, /^Marta signs off/).waitFor();
    await button(o, 'Back').click();
    await list.waitFor();
    await nav(o, /^Files/).click();
    for (const name of ['tide-clock', 'Fix the spring tide drift', 'compare.csv']) await row(o, name).click();
    await o.page.locator('main').getByLabel('Table').click();
    const text = o.page.locator('main .reader .text');
    await text.scrollIntoViewIfNeeded();
    const { y = 0, height = 0 } = (await text.boundingBox()) ?? {};
    const bottom = await o.page.evaluate(() => innerHeight);
    assert.ok(Math.min(y + height, bottom) - y > 100, 'some lines of a text');
  }, { width: 900, height: 620 }],
  ['the list is one tab stop, and Enter goes on to the page', async (o) => {
    await nav(o, /^harbour-map/).click();
    await o.page.getByLabel('Results').getByText('Who to ask about buoys').click();
    await heading(o, 'Who to ask about buoys').waitFor();
    assert.equal(await o.page.locator('section [data-row][tabindex="0"]').count(), 1);
    await o.page.keyboard.press('ArrowDown');
    const focused = () => o.page.evaluate(() => [document.activeElement?.tagName, document.activeElement?.textContent?.trim() ?? '']);
    const [, row = ''] = await focused();
    await o.page.keyboard.press('Enter');
    await o.page.waitForFunction(() => document.activeElement?.tagName === 'H1');
    const [, title = ''] = await focused();
    assert.ok(title && row.startsWith(title), `${row} opened ${title}`);
    // Walking is no step: Back leads to where the walk began.
    await o.page.keyboard.press('Alt+ArrowLeft');
    await heading(o, 'harbour-map').waitFor();
  }],
  ['puts back a change that was cut off, and says so', async (o) => {
    await o.page.getByRole('status').getByText('A change was cut off half-way, so everything was put back').waitFor();
    assert.deepEqual([await there(data(o, 'postcards')), await there(data(o, 'letters'))], [true, false]);
    await button(o, 'Changes').click();
    await o.page.getByText('cut off and put back').waitFor();
  }, { prepare: async (sample) => {
    const [from, to] = ['postcards', 'letters'].map((name) => path.join(sample.configDir, 'projects', folderName(sample.code(name)))) as [string, string];
    await fsp.rename(from, to);
    const folder = path.join(path.dirname(sample.root), 'app-data', 'activity', 'cut');
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, 'journal.jsonl'), `${JSON.stringify({ id: 'cut', time: Date.now(), title: 'postcards moved to letters', detail: '' })}\n${JSON.stringify({ step: { op: 'move', from, to } })}\n{"step":{"op":"mo`);
  } }],
  ['closing the window lets a running backup finish', async (o) => {
    const file = path.join(o.root, 'big.sienna');
    await button(o, 'Back up everything').click();
    await o.answer(file);
    await button(o, 'Save backup').click();
    await o.page.getByRole('progressbar').waitFor();
    assert.equal(await there(file), false, 'it is still busy');
    const mac = process.platform === 'darwin';
    const closed = mac ? null : o.app.waitForEvent('close');
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => undefined);
    await closed;
    // On macOS an app stays when its window is closed. Quitting has to wait for the backup just the same.
    if (mac) await Promise.all([o.app.waitForEvent('close'), o.app.evaluate(({ app }) => app.quit()).catch(() => undefined)]);
    assert.deepEqual([await there(file), await there(`${file}.part`)], [true, false]);
  }, { prepare: async (sample) => {
    const pad = path.join(sample.temp, (await fsp.readdir(sample.temp))[0] ?? '', folderName(sample.code('postcards')), '11111111-2222-4333-8444-555555555555', 'scratchpad');
    await fsp.mkdir(pad, { recursive: true });
    const noise = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7919) % 251));
    await Promise.all(Array.from({ length: 24 }, (_, i) => fsp.writeFile(path.join(pad, `noise-${i}.txt`), noise)));
  } }],
  ['notices what Claude writes while it is open', async (o) => {
    await fsp.writeFile(path.join(data(o, 'postcards'), 'memory', 'stamps.md'), '---\nname: stamps\ndescription: Buy them in the village\n---\n\nThe kiosk by the pier.\n');
    await o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await nav(o, /^postcards 4/).click();
    await o.page.getByLabel('Results').getByText('Buy them in the village').waitFor();
  }],
];

const wanted = process.argv[2]?.toLowerCase() ?? '';
const queue = [...scenarios, ...moveScenarios, ...readerScenarios, ...fileScenarios].filter(([name]) => name.toLowerCase().includes(wanted));
const started = Date.now();
let failed = 0;
const worker = async (): Promise<void> => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, run, options] = next;
    let opened: Opened | undefined;
    try {
      opened = await open(options);
      await run(opened);
      assert.deepEqual(opened.complaints, [], 'the page reported nothing');
      console.log(`ok     ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAILED ${name}\n       ${String((error as Error).message).split('\n').slice(0, 14).join('\n       ')}`);
      await opened?.page.screenshot({ path: path.join('.impeccable', 'review', `failed-${name.slice(0, 24).replaceAll(' ', '-')}.png`) }).catch(() => undefined);
    }
    await opened?.close().catch(() => undefined);
  }
};
await Promise.all(Array.from({ length: AT_ONCE }, worker));
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failed ? 1 : 0;
