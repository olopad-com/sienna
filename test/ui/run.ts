/**
 * Drives the built app the way a person would, on an invented library.
 * Scenarios run side by side, each with its own window and its own files.
 *
 *   npm run build && npm run test:ui [-- <part of a name>]
 */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../../src/core/paths.ts';
import { open, type Opened } from './open.ts';

const AT_ONCE = 4;
const there = (file: string): Promise<boolean> => fsp.lstat(file).then(() => true, () => false);
const search = (o: Opened) => o.page.getByLabel('Search', { exact: true });
const nav = (o: Opened, name: RegExp) => o.page.getByLabel('What to show').getByRole('button', { name });
const button = (o: Opened, name: string | RegExp) => o.page.getByRole('button', { name, exact: typeof name === 'string' });
const data = (o: Opened, name: string): string => path.join(o.sample.configDir, 'projects', folderName(o.sample.code(name)));
const heading = (o: Opened, name: string | RegExp) => o.page.locator('main').getByRole('heading', { name, level: 1 });

type Options = Parameters<typeof open>[0];
const scenarios: [name: string, run: (o: Opened) => Promise<void>, options?: Options][] = [
  ['starts on the project that needs help and offers the renamed folder', async (o) => {
    await heading(o, 'tide-clock').waitFor();
    await o.page.getByText('~/code/harbour-clock').waitFor();
    assert.equal(await o.page.getByLabel('Results').getByText('kiosk', { exact: true }).count(), 0, 'a folder inside a lost one is not a second problem');
  }],
  ['search finds, the arrow keys open, and Escape clears', async (o) => {
    await search(o).fill('harbour office');
    await o.page.getByText('7 results in 2 projects').waitFor();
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
    await o.answer(file);
    await button(o, 'Save backup').click();
    await heading(o, 'Backup saved and checked').waitFor();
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
    await o.page.mouse.move(text.x + 20, text.y + 10);
    await o.page.mouse.down();
    await o.page.mouse.move(60, 700, { steps: 6 });
    await o.page.mouse.up();
    assert.ok(await dialog.isVisible(), 'pressed inside, let go outside: stays open');
    await o.page.mouse.move(60, 700);
    await o.page.mouse.down();
    await o.page.mouse.move(text.x + 20, text.y + 10, { steps: 6 });
    await o.page.mouse.up();
    assert.ok(await dialog.isVisible(), 'pressed outside, let go inside: stays open');
    await o.page.mouse.click(60, 700);
    await dialog.waitFor({ state: 'detached' });
    await button(o, 'Remove').click();
    await o.page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    const note = path.join(data(o, 'tide-clock'), 'memory', 'who-signs-off.md');
    await button(o, 'Remove').click();
    await button(o, 'Remove note').click();
    await o.page.getByRole('status').getByText('Note removed').waitFor();
    assert.equal(await there(note), false);
    await o.page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await o.page.getByText('Undone').waitFor();
    assert.ok(await there(note));
  }],
  ['shows pictures, text, formatted notes and PDFs', async (o) => {
    await nav(o, /^Scratchpad files/).click();
    await o.page.getByRole('button', { name: 'spring-tide.svg' }).click();
    assert.equal(await o.page.locator('main img').evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0)), true);
    await o.page.getByRole('button', { name: /^compare.csv/ }).click();
    await o.page.locator('main pre').getByText('13:58,5.38,5.41').waitFor();
    await o.page.getByRole('button', { name: /^notes-for-marta.md/ }).click();
    await o.page.locator('main .prose strong').getByText('8 minutes').waitFor();
    await button(o, 'Show source').click();
    await o.page.locator('main pre').getByText('**8 minutes**').waitFor();
    await o.page.getByRole('button', { name: /^chart.pdf/ }).click();
    await o.page.locator('main iframe').waitFor();
    await o.page.waitForTimeout(700);
    assert.ok(o.page.frames().some((frame) => frame.url().startsWith('sienna://file/')), 'the PDF is in its frame');
    const copy = path.join(o.root, 'copy.csv');
    await o.page.getByRole('button', { name: /^compare.csv/ }).click();
    await o.answer(copy);
    await button(o, 'Save a copy').click();
    await o.page.getByText('Copy saved').waitFor();
    assert.match(await fsp.readFile(copy, 'utf8'), /13:58/);
  }, { prepare: async (sample) => {
    const [session = ''] = (await fsp.readdir(path.join(sample.temp, `claude-${process.getuid?.()}`, folderName(sample.code('tide-clock')))));
    const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    await fsp.writeFile(path.join(sample.temp, `claude-${process.getuid?.()}`, folderName(sample.code('tide-clock')), session, 'scratchpad', 'chart.pdf'), pdf);
  } }],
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
    await o.page.getByText('7 results').waitFor();
    for (const [i, row] of (await o.page.locator('section [data-row]').all()).entries()) {
      await row.click();
      await fits(`result ${i}`);
    }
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
    const closed = o.app.waitForEvent('close');
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => undefined);
    await closed;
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
const queue = scenarios.filter(([name]) => name.toLowerCase().includes(wanted));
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
