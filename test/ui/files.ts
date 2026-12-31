/** The file browser, the gallery and the reader, with a real mouse and keyboard. */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { shortScratchpadName } from '../../src/core/paths.ts';
import { drift } from '../../scripts/sample-pictures.ts';
import type { Opened } from './open.ts';
import { expires } from '../../src/ui/words.ts';
import { back, button, counted, data, drag, files, focused, forgets, heading, nav, pads, row, search, show, slow, tile, twice, until, wayTo, withTalk, zoomed, type Scenario } from './steps.ts';

const place = (o: Opened, name: string) => files(o).getByRole('heading', { level: 1, name });
export const inTide = async (o: Opened): Promise<void> => {
  await nav(o, /^Files/).click();
  await row(o, 'tide-clock').click();
  await row(o, 'Fix the spring tide drift').click();
  await place(o, 'Fix the spring tide drift').waitFor();
};
const DAY = 86_400_000;
/** One folder with 480 pictures of five shapes. */
const lots = async (sample: Opened['sample']): Promise<void> => {
  const folder = path.join(await pads({ sample }, 'tide-clock'), 'lots');
  await fsp.mkdir(folder);
  const kinds = [[320, 200], [96, 200], [200, 200], [560, 200], [150, 200]].map(([width, height]) => drift(width, height));
  await Promise.all(Array.from({ length: 480 }, (_, i) => fsp.writeFile(path.join(folder, `${String(i).padStart(3, '0')}.png`), kinds[(i * 7 + Math.floor(i / 11)) % kinds.length]!)));
};
const FOUR = ['one.txt', 'two.txt', 'three.txt', 'four.txt'];
const line = (i: number): string => `2026-03-14 16:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} ${i % 100 === 50 ? 'ERROR' : 'INFO '} display: line ${i} drawn${i === 1234 ? ' needle' : ''}\n`;
export const lines = (from: number, n: number): string => Array.from({ length: n }, (_, i) => line(from + i)).join('');
export const footer = (o: Opened) => o.page.locator('main .reader footer');
interface Seen {
  first: string;
  last: string;
  /** How far below the edge the first one begins. */
  at: number;
}
/** The first and the last line a person can see, once they are the same for so many frames. What is changed but not painted yet nobody sees. */
export const seen = (o: Opened, frames = 1): Promise<Seen> => o.page.evaluate(async (frames) => {
  let now: Seen | null = null;
  for (let same = 0; same < frames; ) {
    // Tells of a new element after the text is laid out and right before it is painted.
    await new Promise<void>((resolve) => new ResizeObserver((_, one) => (one.disconnect(), resolve())).observe(document.body));
    const box = document.querySelector('main .text > div')?.shadowRoot?.querySelector('.cm-scroller');
    const { top, bottom } = box?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
    const all = [...box?.querySelectorAll('.cm-line') ?? []].filter((one) => one.textContent && !one.textContent.startsWith('Waiting for') && one.getBoundingClientRect().bottom > top + 1 && one.getBoundingClientRect().top < bottom - 1);
    const next: Seen = { first: all[0]?.textContent ?? '', last: all.at(-1)?.textContent ?? '', at: (all[0]?.getBoundingClientRect().top ?? 0) - top };
    same = now?.first === next.first && now.last === next.last && now.at === next.at ? same + 1 : 1;
    now = next;
  }
  return now!;
}, frames);
/** Long enough to tell that nothing moves any more, however slow the computer is. */
export const REST = 8;
/** What was read is where it was, but for the pixel that the editor lets pass and the half that rounding costs. */
export const stands = async (o: Opened, { first, at }: Seen, why: string): Promise<void> => {
  const now = await o.page.evaluate((first) => {
    const box = document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!;
    const line = [...box.querySelectorAll('.cm-line')].find((one) => one.textContent === first);
    return line ? line.getBoundingClientRect().top - box.getBoundingClientRect().top : null;
  }, first);
  assert.ok(now !== null && Math.abs(now - at) < 1.51, `${why}: ${first} went from ${at} to ${now}`);
};
export const over = async (o: Opened): Promise<void> => {
  const box = (await o.page.locator('main .well .text').boundingBox())!;
  await o.page.mouse.move(box.x + 200, box.y + 100);
};

export const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';

export const fileScenarios: Scenario[] = [
  ['the file browser walks down, back, up, and by keyboard', async (o) => {
    await inTide(o);
    assert.equal(await nav(o, /tide-clock/).getAttribute('aria-current'), 'true', 'the menu follows');
    await row(o, 'check').click();
    await place(o, 'check').waitFor();
    await row(o, 'node_modules').click();
    await place(o, 'node_modules').waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    await place(o, 'check').waitFor();
    await o.page.keyboard.press('Backspace');
    await place(o, 'Fix the spring tide drift').waitFor();
    await until('the folder it came from has the keyboard', async () => (await focused(o)).startsWith('check'));
    await o.page.keyboard.press('ArrowDown');
    await o.page.keyboard.press('Enter');
    await place(o, 'frames').waitFor();
    await wayTo(o, 'tide-clock');
    await place(o, 'tide-clock').waitFor();
    await files(o).getByRole('button', { name: 'Back', exact: true }).click();
    await place(o, 'frames').waitFor();
  }],
  ['a file Claude writes appears in the open folder by itself', async (o) => {
    await inTide(o);
    await fsp.writeFile(path.join(await pads(o, 'tide-clock'), 'just-now.log'), lines(1, 5));
    const written = files(o).getByRole('row').filter({ hasText: 'just-now.log' });
    await written.getByText('Being written').waitFor();
    // The whole row does it, also where the dot beats. A button says so where there is room for one.
    await written.locator('.dot').scrollIntoViewIfNeeded();
    const dot = (await written.locator('.dot').boundingBox())!;
    await o.page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await heading(o, 'just-now.log').waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    const follow = written.getByRole('button', { name: 'Follow' });
    await written.getByText('Being written').waitFor();
    const room = (await files(o).boundingBox())!.width > 860;
    assert.equal(await follow.isVisible(), room);
    await (room ? follow : row(o, 'just-now.log')).click();
    await heading(o, 'just-now.log').waitFor();
    await footer(o).getByText('Following').first().waitFor();
    assert.ok(await footer(o).getByText('Scroll up to stop').evaluate((one) => one.scrollWidth <= one.clientWidth && one.scrollHeight <= one.clientHeight), 'how to stop it can be read');
  }],
  ['the second press of a double click only counts for what the first one was on', async (o) => {
    await inTide(o);
    await twice(o, row(o, 'check'), () => row(o, 'result.json').waitFor());
    await o.page.waitForTimeout(200);
    assert.ok(await place(o, 'check').isVisible(), 'nothing in the folder is opened');
    await row(o, 'result.json').click();
    await o.page.getByRole('heading', { level: 1, name: 'result.json' }).waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    await o.page.keyboard.press('Alt+ArrowLeft');
    await show(o, 'Gallery').click();
    const dialog = o.page.getByRole('dialog');
    await twice(o, tile(o, 'phone.svg'), () => dialog.waitFor());
    await o.page.waitForTimeout(200);
    assert.ok(await dialog.isVisible(), 'a picture that is opened stays');
    await o.page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // On a Mac the first press only brings the window to the front, and the page hears of the second alone.
    await back(o);
    await tile(o, 'phone.svg').click({ trial: true });
    await o.page.mouse.down({ clickCount: 2 });
    await o.page.mouse.up({ clickCount: 2 });
    await dialog.waitFor();
    await o.page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // Whoever just missed a button means it with the next press.
    const { x, y } = (await show(o, 'Latest').boundingBox())!;
    await o.page.mouse.click(x + 20, y - 2);
    await o.page.mouse.move(x + 20, y + 2);
    await o.page.mouse.down({ clickCount: 2 });
    await o.page.mouse.up({ clickCount: 2 });
    await until('the next press', async () => (await show(o, 'Latest').getAttribute('aria-pressed')) === 'true');
    await o.page.getByTitle('Back up everything').click();
    const box = o.page.locator('main label').filter({ hasText: 'Scratchpad files' });
    const was = await box.getByRole('checkbox').isChecked();
    await twice(o, box, () => until('the first press', async () => (await box.getByRole('checkbox').isChecked()) !== was));
    await until('both presses', async () => (await box.getByRole('checkbox').isChecked()) === was);
  }],
  ['Back that is pressed quickly goes back as often as it was pressed', async (o) => {
    await inTide(o);
    for (const name of FOUR) {
      await row(o, name).click();
      await heading(o, name).waitFor();
    }
    const { x, y, width, height } = (await o.page.locator('main').getByRole('button', { name: 'Back' }).boundingBox())!;
    await o.page.mouse.move(x + width / 2, y + height / 2);
    // The page is another one after each, and its button is, too.
    for (const [i, name] of FOUR.slice(0, 3).reverse().entries()) {
      await o.page.mouse.down({ clickCount: i + 1 });
      await o.page.mouse.up({ clickCount: i + 1 });
      await heading(o, name).waitFor();
    }
    // From a page to the files, something else can be where its button was.
    await nav(o, /^Files/).click();
    for (const name of ['deep', 'er', 'far.txt']) await row(o, name).click();
    await heading(o, 'far.txt').waitFor();
    const at = (await o.page.locator('main').getByRole('button', { name: 'Back' }).boundingBox())!;
    await o.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await row(o, 'far.txt').waitFor();
    if (await o.page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-again="back"]'), [at.x + at.width / 2, at.y + at.height / 2])) return;
    for (const clickCount of [2, 3, 4]) {
      await o.page.mouse.down({ clickCount });
      await o.page.mouse.up({ clickCount });
      await o.page.waitForTimeout(100);
      assert.ok(await place(o, 'er').isVisible(), `press ${clickCount} opens nothing`);
    }
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    for (const name of FOUR) await fsp.writeFile(path.join(pad, name), name);
    await fsp.mkdir(path.join(pad, 'deep', 'er'), { recursive: true });
    await fsp.writeFile(path.join(pad, 'deep', 'er', 'far.txt'), 'far');
  } }],
  ['from the first moment a number is right or not there, and the window says what it is doing', async (o) => {
    const look = () => o.page.evaluate(() => ({
      // By what stands before each: the number, or nothing as long as a sign takes its place.
      numbers: [...document.querySelectorAll('nav button')].map((one) => [one.querySelector('span:not(.n, .tone, .folder, .lost, .dot)')?.textContent ?? '', one.querySelector('.n .wait') ? '' : (one.querySelector('.n')?.textContent ?? '')] as const),
      status: document.querySelector('search [role="status"]')?.textContent?.trim() ?? '',
      turns: document.querySelector('header .turns') !== null, waits: document.querySelectorAll('.wait').length,
      heads: [...document.querySelectorAll('section[aria-label="Results"] h2, main .about h2')].map((one) => one.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
    }));
    await until('all is counted', async () => ((now) => !now.waits && !now.turns && !now.status)(await look()));
    const right = await look();
    const known = new Map(right.numbers);
    assert.ok([...known].filter(([, n]) => Number(n) > 0).length > 8);
    await slow(o, 90, 'tally');
    await slow(o, 700, 'browse');
    await forgets(o);
    await o.page.reload();
    const said = new Set<string>();
    let [waited, without] = [0, 0];
    await until('all is counted again', async () => {
      const now = await look().catch(() => null);
      if (!now?.numbers.length) return false;
      if (now.status) said.add(now.status.replace(/\d+/g, 'n'));
      if (now.status && !now.turns) without++;
      for (const [name, n] of now.numbers) {
        if (n === '') waited++;
        else assert.equal(n, known.get(name), `${name}, while it said “${now.status}”`);
      }
      for (const head of now.heads) assert.ok(right.heads.includes(head) || /counting|^Files|\d files?/i.test(head), head);
      return now.numbers.length === right.numbers.length && !now.waits && !now.turns;
    });
    assert.ok(waited > 0, 'a sign takes the place of a number');
    for (const one of ['counting files, n of n projects', 'looking at n files']) assert.ok(said.has(one), [...said].join('; '));
    assert.equal(without, 0, 'as long as it says so, the sign turns');
    assert.deepEqual((await look()).numbers, right.numbers);
  }],
  ['before the files are read, the browser says how many there are, and not how large', async (o) => {
    await nav(o, /^Files/).click();
    await row(o, 'tide-clock').waitFor();
    const lines = (): Promise<string[]> => files(o).locator('.row').evaluateAll((all) => all.map((one) => `${one.querySelector('.title')?.textContent?.trim()} ${one.querySelector('.detail')?.textContent?.trim()}`).sort());
    await until('all is counted', async () => (await files(o).locator('.wait').count()) === 0);
    const right = await lines();
    await slow(o, 3000, 'browse');
    // Nothing but the names is known, for as long as it takes to look.
    await o.app.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
      const answer = all.get('service')!;
      const held: (() => void)[] = [];
      all.set('service', async (event, method, args) => {
        if (method === 'measured' || (method === 'browse' && args[1])) await new Promise<void>((resolve) => held.push(resolve));
        return answer(event, method, args);
      });
      (globalThis as { letGo?: () => void }).letGo = () => {
        all.set('service', answer);
        for (const go of held) go();
      };
    });
    await forgets(o);
    await o.page.reload();
    await nav(o, /^Files/).click();
    await until('the same numbers', async () => JSON.stringify(await lines()) === JSON.stringify(right));
    assert.ok((await files(o).locator('.wait').count()) >= right.length, 'and a sign where the size will be');
    await files(o).getByText('Adding up their sizes').waitFor();
    await o.app.evaluate(() => (globalThis as { letGo?: () => void }).letGo!());
    await until('sizes, too', async () => (await files(o).locator('.wait').count()) === 0);
    assert.deepEqual(await lines(), right);
  }],
  ['a gallery and a list of files follow the disk by themselves', async (o) => {
    const pad = await pads(o, 'tide-clock');
    const old = new Date(Date.now() - 5 * 3_600_000);
    await inTide(o);
    await show(o, 'Gallery').click();
    await tile(o, 'phone.svg').waitFor();
    const media = async (): Promise<number> => Number((await nav(o, /^Media/).locator('.n').textContent())?.replace(/\D/g, ''));
    const before = await media();
    const first = (): Promise<string> => files(o).locator('button.one').first().getAttribute('title').then((title) => title ?? '');
    await fsp.writeFile(path.join(pad, 'fresh.png'), drift(320, 200));
    await tile(o, 'fresh.png').waitFor({ timeout: 6000 });
    assert.match(await first(), /^fresh\.png/, 'the newest first');
    await until('the menu says so, too', async () => (await media()) === before + 1, 6000);
    // Drawn again in its place: no folder changes with that, nor the number of files.
    await fsp.writeFile(path.join(pad, 'phone.svg'), (await fsp.readFile(path.join(pad, 'phone.svg'), 'utf8')).replace('<svg', '<svg '));
    await until('it comes first', async () => (await first()).startsWith('phone.svg'), 6000);
    await fsp.rm(path.join(pad, 'fresh.png'));
    await tile(o, 'fresh.png').waitFor({ state: 'detached', timeout: 6000 });
    await until('the menu as before', async () => (await media()) === before, 6000);

    await show(o, 'Latest').click();
    await fsp.mkdir(path.join(pad, 'late'));
    await fsp.writeFile(path.join(pad, 'late', 'words.txt'), 'one');
    await row(o, 'words.txt').waitFor({ timeout: 6000 });
    await fsp.utimes(path.join(pad, 'late', 'words.txt'), old, old);
    await until('further down', async () => !(await files(o).locator('button[data-row]').first().textContent())?.includes('words.txt'), 6000);
    await fsp.rename(path.join(pad, 'late'), path.join(pad, 'later'));
    await until('in its new folder', async () => (await row(o, 'words.txt').getAttribute('title')) === 'later/words.txt', 6000);
  }],
  ['notes and conversations come and go by themselves, too', async (o) => {
    const notes = async (): Promise<number> => Number((await nav(o, /^Memory notes/).locator('.n').textContent())?.trim());
    await until('they are counted', async () => (await notes()) > 0);
    const before = await notes();
    const file = path.join(data(o, 'postcards'), 'memory', 'stamps.md');
    await fsp.writeFile(file, '---\nname: stamps\ndescription: Buy them in the village\n---\n\nThe kiosk by the pier.\n');
    await until('one more', async () => (await notes()) === before + 1, 9000);
    await fsp.rm(file);
    await until('as before', async () => (await notes()) === before, 9000);
  }],
  ['a button and two keys read everything again, wherever one is', async (o) => {
    const again = button(o, 'Read everything again');
    const status = o.page.locator('search [role="status"]');
    const note = path.join(data(o, 'harbour-map'), 'memory');
    const name = (await fsp.readdir(note)).find((one) => one !== 'MEMORY.md')!;
    // As long as before and with its old date: nothing tells that it is another one.
    const rewrite = async (from: string, to: string): Promise<void> => {
      const { atime, mtime } = await fsp.stat(path.join(note, name));
      const text = await fsp.readFile(path.join(note, name), 'utf8');
      assert.ok(text.includes(from) && from.length === to.length);
      await fsp.writeFile(path.join(note, name), text.replace(from, to));
      await fsp.utimes(path.join(note, name), atime, mtime);
    };
    const body = (await fsp.readFile(path.join(note, name), 'utf8')).trim().split('\n').at(-1)!;
    const word = /[a-z]{5,}/.exec(body)![0];
    await nav(o, /^harbour-map/).click();
    await nav(o, /^Memory notes/).click();
    await o.page.getByLabel('Results').locator(`[data-row$=${JSON.stringify(path.sep + name)}]`).click();
    const main = o.page.locator('main');
    await main.getByText(new RegExp(word)).first().waitFor();
    const asked = await counted(o);
    await slow(o, 300, 'measured');
    let now = word;
    for (const [i, press] of [() => again.click(), () => o.page.keyboard.press('F5'), () => o.page.keyboard.press('ControlOrMeta+r')].entries()) {
      const next = `${'xyz'[i]!.repeat(word.length)}`;
      await rewrite(now, next);
      now = next;
      const before = await asked('measured');
      await press();
      await until('it says so', async () => /reading everything again/.test((await status.textContent()) ?? ''));
      assert.equal(await again.locator('.turns').count(), 1);
      await again.locator('.lucide-check').waitFor();
      await main.getByText(new RegExp(next)).first().waitFor();
      assert.ok((await asked('measured')) > before);
      await again.locator('.lucide-refresh-cw').waitFor();
    }
    // Also over the whole window, where it leaves the picture as it is.
    await nav(o, /^Files/).click();
    await show(o, 'Gallery').click();
    await files(o).locator('button.one').first().click();
    const viewer = o.page.getByRole('dialog');
    await viewer.locator('img.picture').waitFor();
    const before = await asked('scan');
    await o.page.keyboard.press('F5');
    await until('it was read again', async () => (await asked('scan')) > before);
    assert.ok(await viewer.locator('img.picture').isVisible());
  }],
  ['a gallery shows its pictures before all of them are measured, and nobody sees one move', async (o) => {
    const asked = await counted(o);
    // Every answer takes as long as with a virus scanner that looks into each picture.
    await slow(o, 300, 'sizes');
    await inTide(o);
    await row(o, 'lots').click();
    await place(o, 'lots').waitFor();
    await o.page.evaluate(() => {
      const page = globalThis as { moves?: string[] };
      page.moves = [];
      let [scrolled, before] = [-1, new Map<string, readonly number[]>()];
      setInterval(() => {
        const box = document.querySelector('section[aria-label="Files"] .scroll');
        const { top = 0, bottom = 0 } = box?.getBoundingClientRect() ?? {};
        const now = new Map([...box?.querySelectorAll<HTMLElement>('[data-row]') ?? []].flatMap((one) => ((at) => (at.bottom > top && at.top < bottom ? [[one.dataset.row!, [at.left, at.top, at.width]] as const] : []))(one.getBoundingClientRect())));
        if (box?.scrollTop === scrolled && [...now].some(([name, at]) => before.get(name)?.some((was, i) => Math.abs(was - at[i]!) > 1))) page.moves!.push([...now.keys()][0]!);
        [scrolled, before] = [box?.scrollTop ?? -1, now];
      }, 16);
    });
    const moves = (): Promise<string[]> => o.page.evaluate(() => (globalThis as { moves?: string[] }).moves!.splice(0));
    const began = Date.now();
    await show(o, 'Gallery').click();
    const shown = files(o).locator('.frame img');
    await until('the first pictures', () => shown.evaluateAll((all: HTMLImageElement[]) => all.some((one) => one.naturalWidth > 0)));
    const [first, answers] = [Date.now() - began, await asked('sizes')];
    assert.ok(answers <= 2, `${answers} answers were waited for, ${first} ms`);
    const rest = async (): Promise<void> => {
      for (let [was, now] = [-1, 0]; was !== now; ) {
        [was] = [now];
        await o.page.waitForTimeout(700);
        now = await asked('sizes');
      }
    };
    await rest();
    const all = await asked('sizes');
    assert.ok(all > 5, `the others are measured after that, in ${all} goes`);
    assert.deepEqual(await moves(), [], 'while the others are measured');
    // Each is as wide as it should be for its height, wherever one looks.
    const box = files(o).locator('.scroll');
    const wrong = (): Promise<string[]> => box.evaluate((box) => [...box.querySelectorAll('[data-row]')].flatMap((one) => {
      const [image, { width, height }] = [one.querySelector('img'), one.querySelector('.frame')!.getBoundingClientRect()];
      const ratio = image && image.naturalWidth / image.naturalHeight;
      return ratio && Math.abs(Math.min(3.4, Math.max(0.46, ratio)) - width / height) > 0.05 ? [`${one.getAttribute('data-row')}: ${ratio} in ${width} by ${height}`] : [];
    }));
    for (const part of [0, 0.4, 1]) {
      await box.evaluate((box, part) => box.scrollTo(0, part * box.scrollHeight), part);
      await until('the pictures there', () => box.evaluate((box) => {
        const { top, bottom } = box.getBoundingClientRect();
        const all = [...box.querySelectorAll('img')].filter((one) => one.getBoundingClientRect().bottom > top && one.getBoundingClientRect().top < bottom);
        return all.length > 0 && all.every((one) => one.naturalWidth > 0);
      }));
      assert.deepEqual(await wrong(), []);
    }
    assert.equal(await asked('sizes'), all, 'each is measured once');
  }, { prepare: lots }],
  ['far down a gallery that is not measured yet, what is there falls into place without running away', async (o) => {
    const asked = await counted(o);
    await inTide(o);
    await row(o, 'lots').click();
    await place(o, 'lots').waitFor();
    await slow(o, 250, 'sizes');
    await show(o, 'Gallery').click();
    const box = files(o).locator('.scroll');
    await box.locator('[data-row]').first().waitFor();
    await box.evaluate((box) => box.scrollTo(0, box.scrollHeight * 0.7));
    const inSight = (): Promise<string> => box.evaluate((box) => {
      const { top, bottom } = box.getBoundingClientRect();
      return JSON.stringify([...box.querySelectorAll<HTMLElement>('[data-row]')].map((one) => [one.dataset.row, one.getBoundingClientRect()] as const).filter(([, at]) => at.bottom > top && at.top < bottom).map(([name, at]) => [name, Math.round(at.left), Math.round(at.top - top), Math.round(at.width)]));
    });
    await o.page.waitForTimeout(100);
    const looks = new Set([await inSight()]);
    for (let [was, now, same] = [-1, 0, 0]; same < 20; same = was === now ? same + 1 : 0) {
      was = now;
      await o.page.waitForTimeout(35);
      looks.add(await inSight());
      now = await asked('sizes');
    }
    // Once when they are measured themselves, and once when all above them are.
    assert.ok(looks.size <= 3, `${looks.size} looks`);
    const all = [...looks].map((one) => JSON.parse(one) as [name: string, left: number, top: number][]);
    // The row at the top edge or, when most of it is above that, the one below it.
    const stays = all[0]!.some(([name, , top]) => all.every((one) => one.some((it) => it[0] === name && Math.abs(it[2] - top) < 2)));
    assert.ok(stays, `near the top stays what was there: ${JSON.stringify(all.map((one) => one.slice(0, 8).map(([name, left, top]) => [path.basename(name), left, top])))}`);
  }, { prepare: lots }],
  ['a drawing opens in the size it says it has, also before the gallery has measured it', async (o) => {
    await slow(o, 1200, 'sizes');
    await inTide(o);
    await show(o, 'Gallery').click();
    await tile(o, 'tall.svg').click();
    const picture = o.page.getByRole('dialog').locator('img.picture');
    await picture.waitFor();
    assert.equal(await picture.evaluate((one: HTMLElement) => `${one.style.width} ${one.style.height}`), '700px 1400px');
    await o.page.keyboard.press('Escape');
    // It came later than the gallery waits, and is in the right shape there all the same.
    await until('its shape', async () => ((at) => !!at && Math.abs(at.width / at.height - 0.5) < 0.02)(await tile(o, 'tall.svg').locator('.frame').boundingBox()));
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'tall.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 1400"><circle cx="350" cy="700" r="300" fill="#d97757"/></svg>') }],
  ['a picture that is closed before it could be shown leaves nothing behind', async (o) => {
    await inTide(o);
    await show(o, 'Gallery').click();
    await o.page.evaluate('{ const { prototype } = HTMLImageElement; const real = prototype.decode; prototype.decode = async function () { await real.call(this); await new Promise((done) => setTimeout(done, 200)); }; }');
    await tile(o, 'phone.svg').click();
    await o.page.getByRole('dialog').waitFor();
    await o.page.keyboard.press('Escape');
    await o.page.getByRole('dialog').waitFor({ state: 'detached' });
    await o.page.waitForTimeout(500); // What the page complains about fails every scenario.
  }],
  ['the gallery opens pictures over the whole window, and a drag never closes them', async (o) => {
    await inTide(o);
    await show(o, 'Gallery').click();
    await tile(o, 'phone.svg').click();
    const viewer = o.page.getByRole('dialog');
    const picture = viewer.locator('img.picture');
    await viewer.getByRole('heading', { name: 'phone.svg' }).waitFor();
    assert.ok(await picture.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0)));
    const [inside, stage] = [(await picture.boundingBox())!, (await viewer.locator('.stage').boundingBox())!];
    const [on, off]: [number, number][] = [[inside.x + inside.width / 2, inside.y + inside.height / 2], [stage.x + 200, stage.y + 60]];
    await drag(o, on!, off!);
    await o.page.waitForTimeout(150);
    assert.ok(await viewer.isVisible(), 'pressed on the picture, let go outside: stays open');
    await drag(o, off!, on!);
    await o.page.waitForTimeout(150);
    assert.ok(await viewer.isVisible(), 'pressed outside, let go on the picture: stays open');
    await o.page.keyboard.press('ArrowRight');
    await until('the next picture', async () => !/phone\.svg/.test((await viewer.getByRole('heading').first().textContent()) ?? ''));
    await o.page.keyboard.press('ArrowLeft');
    await until('its own picture', async () => Math.abs(((await picture.boundingBox())?.width ?? 0) - inside.width) < 1); // Until then the one before is on screen.
    await o.page.mouse.click(...off!);
    await viewer.waitFor({ state: 'detached' });
    assert.ok(await tile(o, 'phone.svg').evaluate((one) => one === document.activeElement), 'the keyboard is back on the picture');
    await tile(o, 'a-day.webm').click();
    const video = viewer.locator('video');
    await until('the video is read', () => video.evaluate((one: HTMLVideoElement) => one.readyState >= 2));
    assert.ok(await video.evaluate((one: HTMLVideoElement) => one.paused), 'it plays only when asked');
    await video.evaluate((one: HTMLVideoElement) => void (one.currentTime = 3));
    await until('it goes to another moment', () => video.evaluate((one: HTMLVideoElement) => !one.seeking && one.currentTime >= 2.9));
    await o.page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
  }],
  ['pictures over the whole window keep clear of the window’s own buttons', async (o) => {
    // The system draws them over everything, but only on a real screen. So the styles are told where they would be.
    await o.page.evaluate(([left, width]) => {
      for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) {
        if (rule instanceof CSSStyleRule && rule.cssText.includes('env(titlebar')) rule.style.cssText = rule.style.cssText.replace(/env\(titlebar-area-x[^)]*\)/g, left).replace(/env\(titlebar-area-width[^)]*\)/g, width);
      }
    }, ['90px', 'calc(100vw - 228px)'] as const);
    const viewer = o.page.getByRole('dialog');
    const right = (): Promise<number> => viewer.getByRole('button', { name: 'Close' }).evaluate((one) => innerWidth - one.getBoundingClientRect().right);
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' } };
    await fsp.appendFile(await talkOf(o), `${JSON.stringify({ type: 'user', uuid: crypto.randomUUID(), timestamp: '2026-03-15T10:00:00Z', message: { role: 'user', content: [image] } })}\n`);
    await nav(o, /^Conversations/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: /Fix the spring tide drift/ }).first().click();
    await button(o, 'Open the picture').click();
    assert.ok((await right()) >= 138);
    // Behind it is the header, and pressing that moves the window.
    assert.equal(await viewer.getByRole('button', { name: 'Close' }).evaluate((one) => getComputedStyle(one).getPropertyValue('app-region')), 'no-drag');
    await o.page.keyboard.press('Escape');
    await inTide(o);
    await show(o, 'Gallery').click();
    await tile(o, 'phone.svg').click();
    const name = viewer.getByRole('heading', { name: 'phone.svg' });
    await name.waitFor();
    // The round buttons of macOS are always in the same place, and the app keeps that free by itself.
    const left = (await o.app.evaluate(() => process.platform)) === 'darwin' ? 84 : 90;
    assert.deepEqual([(await name.boundingBox())!.x >= left, (await right()) >= 138], [true, true]);
  }],
  ['the pictures of a message are gone through by button and by key', async (o) => {
    await nav(o, /^Conversations/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: /Fix the spring tide drift/ }).first().click();
    await button(o, 'Open the picture 1 of 2').click();
    const viewer = o.page.getByRole('dialog');
    const at = (text: string): Promise<void> => viewer.getByText(text, { exact: true }).waitFor();
    await at('1 of 2');
    await viewer.getByRole('button', { name: 'Next picture' }).click();
    await at('2 of 2');
    // The button that had the keyboard is switched off here.
    await o.page.keyboard.press('ArrowLeft');
    await at('1 of 2');
    await o.page.keyboard.press('ArrowRight');
    await at('2 of 2');
    await viewer.getByRole('button', { name: 'Previous picture' }).click();
    await at('1 of 2');
    await o.page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
  }, { prepare: async (sample) => {
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: drift(60, 40).toString('base64') } };
    await fsp.appendFile(await talkOf({ sample }), `${JSON.stringify({ type: 'user', uuid: crypto.randomUUID(), timestamp: '2026-03-15T10:00:00Z', message: { role: 'user', content: [picture, picture] } })}\n`);
  } }],
  ['the page of a project and the file browser count the same files', async (o) => {
    const kept = () => o.page.locator('main .kept h2').last();
    const told = async (): Promise<string[]> => /^([\d,]+ files?)([\d.,]+ (?:bytes|[KM]B))Browse files$/.exec((await kept().textContent()) ?? '')?.slice(1) ?? [];
    const same = async (what: RegExp): Promise<void> => {
      await until(`the page says ${what}`, async () => what.test((await told())[0] ?? ''));
      const [many = '', size = ''] = await told();
      await kept().getByRole('button', { name: 'Browse files' }).click();
      await wayTo(o, 'All projects');
      const line = files(o).getByRole('row').filter({ hasText: 'tide-clock' });
      await line.getByText(many, { exact: true }).waitFor({ state: 'attached' });
      assert.equal((await line.locator('.size').textContent())?.trim(), size);
      // The menu beside it says so as well, and the question before all of them go.
      await until(`the menu says ${many}`, async () => (await nav(o, /tide-clock/).textContent())?.trim().endsWith(many.split(' ')[0]!) ?? false);
      await nav(o, /^Everything/).click();
      await nav(o, /tide-clock/).click();
      await button(o, 'Remove everything Claude keeps for this project').click();
      await o.page.getByRole('dialog').getByText(` and ${many}. The project folder`).waitFor();
      await o.page.keyboard.press('Escape');
      // From its first moment, also before all of them were asked for.
      await nav(o, /harbour-map/).click();
      await heading(o, 'harbour-map').waitFor();
      await slow(o, 1500, 'browse');
      await nav(o, /tide-clock/).click();
      await heading(o, 'tide-clock').waitFor();
      assert.deepEqual(await told(), [many, size]);
    };
    await nav(o, /tide-clock/).click();
    await same(/^\d\d files$/);
    // So does the page of a conversation, and its button leads to them.
    const talk = 'Fix the spring tide drift';
    await nav(o, /^Conversations/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: new RegExp(talk) }).click();
    const all = o.page.getByRole('region', { name: 'Files of this conversation' }).getByRole('button', { name: /^All \d+ files$/ });
    const many = (await all.textContent())!.trim().replace('All ', '');
    await all.click();
    await wayTo(o, 'tide-clock');
    await files(o).getByRole('row').filter({ hasText: talk }).getByText(many, { exact: true }).waitFor({ state: 'attached' });
    // After a restart, only what Claude Code saved beside the conversations is left.
    const root = path.join(o.sample.temp, (await fsp.readdir(o.sample.temp))[0]!);
    await o.app.close();
    await fsp.rm(root, { recursive: true });
    await o.again();
    await nav(o, /tide-clock/).click();
    await same(/^1 file$/);
  }, { prepare: async (sample) => {
    // Seven of them in one folder of downloaded packages.
    for (let i = 1; i < 7; i++) await fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'check', 'node_modules', 'left-pad', `${i}.js`), 'module.exports = 1;\n');
  } }],
  ['the numbers of a project go on during a search', async (o) => {
    const talk = 'Fix the spring tide drift';
    const kept = o.page.locator('main .kept h2').last();
    const says = (what: RegExp): Promise<void> => until(`the page says ${what}`, async () => what.test((await kept.textContent()) ?? ''));
    await nav(o, /tide-clock/).click();
    await says(/^40 files/);
    await search(o).fill('spring tide drift');
    await o.page.getByText(/^\d+ results?/).waitFor();
    await o.page.locator('aside button, section button').filter({ hasText: talk }).first().click();
    await heading(o, talk).waitFor();
    await withTalk(o, 'Remove');
    await button(o, 'Remove conversation').click();
    await heading(o, 'tide-clock').waitFor();
    await says(/^1 file(?!s)/);
    assert.equal(await search(o).inputValue(), 'spring tide drift');
    await button(o, 'Remove everything Claude keeps for this project').click();
    await o.page.getByRole('dialog').getByText(' and 1 file. The project folder').waitFor();
  }],
  ['the latest files go by sort and by name', async (o) => {
    await nav(o, /^Files/).click();
    await nav(o, /^Logs/).click();
    assert.equal(await show(o, 'Latest').getAttribute('aria-pressed'), 'true');
    await row(o, 'Watch the display for an hour').waitFor();
    assert.equal(await row(o, 'phone.svg').count(), 0);
    const left = files(o).getByText('1 file of downloaded packages is not listed.');
    assert.equal(await left.count(), 0, 'no log is left out');
    const all = files(o).getByRole('group', { name: 'Which files' }).getByRole('button', { name: /^All/ });
    await all.click();
    await left.waitFor({ state: 'attached' });
    // The keys reach the edges, with what stands there.
    const list = files(o).locator('.scroll');
    const inSight = (one: typeof left): Promise<boolean> => one.evaluate((one) => {
      const [a, b] = [one.getBoundingClientRect(), one.closest('.scroll')!.getBoundingClientRect()];
      return a.top >= b.top && a.bottom <= b.bottom + 1;
    });
    await list.locator('button[data-row]').first().focus();
    await o.page.keyboard.press('End');
    await until('the last words are in sight', () => inSight(left));
    await o.page.keyboard.press('Home');
    await until('the first heading is in sight', async () => (await list.evaluate((one) => one.scrollTop)) === 0 && inSight(list.locator('.period').first()));
    const [listed = 0, there = 0] = (await Promise.all([all, nav(o, /^Files/)].map((one) => one.textContent()))).map((one) => Number(/\d+/.exec(one ?? '')?.[0]));
    assert.ok(listed > 30 && there === listed + 1, `the menu says ${there}, the list ${listed}`);
    const field = files(o).getByLabel('Name contains');
    await field.fill('hour frames');
    await until('only the frames', async () => (await files(o).locator('button[data-row]').count()) > 5 && (await row(o, 'phone.svg').count()) === 0);
    await field.fill('no-such-name');
    await files(o).getByText('No file is called that').waitFor();
    await field.press('Escape');
    await row(o, 'phone.svg').waitFor();
  }],
  ['Back brings back the place in the list, its row and the keyboard', async (o) => {
    const list = files(o).locator('.scroll');
    const back = async (): Promise<void> => o.page.keyboard.press('Alt+ArrowLeft');
    const top = (): Promise<number> => list.evaluate((one) => one.scrollTop);
    const stays = (what: string, at: number): Promise<void> => until(`${what}: at ${at} again`, async () => (await list.count()) === 1 && Math.abs((await top()) - at) < 2);
    const wheel = async (): Promise<number> => {
      await list.hover();
      const before = await top();
      for (let i = 0; i < 4; i++) await o.page.mouse.wheel(0, 400);
      // A busy computer can take its time with that, or stop a little before.
      await until('all of it', async () => (await top()) === before + 1600, 5000).catch(() => undefined);
      const now = await top();
      assert.ok(now >= before + 800, `it has scrolled from ${before} to ${now}`);
      return now;
    };
    /** The pictures that are in sight as a whole, from the top. */
    const inSight = (): Promise<string[]> => list.evaluate((one) => {
      const { top, bottom } = one.getBoundingClientRect();
      const found = [...one.querySelectorAll<HTMLElement>('[data-row$=".png"]')].filter((row) => row.getBoundingClientRect().top > top && row.getBoundingClientRect().bottom < bottom);
      return found.map((row) => row.dataset.row!.split(/[\\/]/).at(-1)!).sort();
    });
    const reading = async (): Promise<void> => {
      await o.page.keyboard.press('Enter');
      await until('the page has the keyboard', async () => (await o.page.evaluate(() => document.activeElement?.tagName)) === 'H1');
    };
    const onto = (name: string) => until(`the keyboard is on ${name}`, () => o.page.evaluate((name) => (document.activeElement as HTMLElement).dataset.row?.split(/[\\/]/).at(-1) === name, name));
    await inTide(o);
    await row(o, 'many').click();
    await row(o, 'n-000.png').waitFor();
    let at = await wheel();
    await button(o, 'Changes').click();
    await heading(o, 'Changes').waitFor();
    await back();
    await stays('folders', at);
    // Opened, walked on, and read: one step back leads out of all that.
    const [first, second, third, fourth] = (await inSight()) as [string, string, string, string];
    await row(o, first).click();
    await heading(o, first).waitFor();
    for (const name of [second, third]) {
      await o.page.keyboard.press('ArrowDown');
      await heading(o, name).waitFor();
    }
    await reading();
    await back();
    await place(o, 'many').waitFor();
    await stays('folders after a file', at);
    await onto(third);
    await o.page.keyboard.press('ArrowDown');
    await onto(fourth);
    // Walked on to where the list did not reach, the row that was read last comes into sight, and no more than that.
    const numbered = (name: string): number => Number(/\d+/.exec(name)![0]);
    const below = numbered((await inSight()).at(-1)!) + 2;
    await row(o, fourth).press('Enter');
    await heading(o, fourth).waitFor();
    for (let i = numbered(fourth) + 1; i <= below; i++) {
      await o.page.keyboard.press('ArrowDown');
      await heading(o, `n-0${i}.png`).waitFor();
    }
    await reading();
    await back();
    await place(o, 'many').waitFor();
    await onto(`n-0${below}.png`);
    await until('it is the last in sight', async () => (await inSight()).at(-1) === `n-0${below}.png`);
    await o.page.keyboard.press('Backspace');
    await place(o, 'Fix the spring tide drift').waitFor();
    await show(o, 'Latest').click();
    await row(o, 'n-000.png').waitFor();
    const latest = (at = await wheel());
    const [file] = (await inSight()) as [string];
    await row(o, file).click();
    await heading(o, file).waitFor();
    await reading();
    await back();
    await stays('latest after a file', at);
    await onto(file);
    await show(o, 'Gallery').click();
    await row(o, 'n-000.png').waitFor();
    at = await wheel();
    await nav(o, /^harbour-map/).click();
    await row(o, 'moorings-today.svg').waitFor();
    await back();
    await stays('gallery', at);
    // From the full window to its folder or its conversation, and back.
    const [name] = (await inSight()) as [string];
    const viewer = o.page.getByRole('dialog');
    await row(o, name).click();
    await viewer.getByRole('button', { name: 'Open in its folder' }).click();
    await place(o, 'many').waitFor();
    await onto(name);
    await back();
    await stays('gallery after its folder', at);
    await onto(name);
    await row(o, name).click();
    await viewer.getByRole('button', { name: 'Open its conversation' }).click();
    await until('the conversation has the keyboard', async () => (await o.page.evaluate(() => document.activeElement?.tagName)) === 'H1');
    await back();
    await stays('gallery after its conversation', at);
    await onto(name);
    // Other names are another list: the newest of them is in sight.
    await show(o, 'Latest').click();
    await stays('latest', latest);
    await files(o).getByLabel('Name contains').fill('9.png');
    await stays('names with a 9', 0);
    await files(o).getByLabel('Name contains').fill('');
    await stays('every name', latest);
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    await fsp.mkdir(path.join(pad, 'many'));
    const [one, now] = [drift(320, 200), Date.now() / 1000];
    for (let i = 0; i < 150; i++) {
      const file = path.join(pad, 'many', `n-${String(i).padStart(3, '0')}.png`);
      await fsp.writeFile(file, one);
      await fsp.utimes(file, now - i, now - i);
    }
  } }],
  ['Back, the menu and a search lead to the files they belong to', async (o) => {
    const talk = 'Fix the spring tide drift';
    await inTide(o);
    await row(o, 'check').click();
    await place(o, 'check').waitFor();
    await nav(o, /^Media/).click();
    await tile(o, 'phone.svg').waitFor(); // As many as the menu says, not only those of the folder that was open.
    await show(o, 'Latest').click();
    await row(o, 'phone.svg').click();
    await heading(o, 'phone.svg').waitFor();
    await nav(o, /^harbour-map/).click();
    await row(o, 'unplaced.json').waitFor();
    await o.page.keyboard.press('Alt+ArrowLeft');
    await heading(o, 'phone.svg').waitFor();
    await files(o).getByRole('button', { name: 'tide-clock' }).waitFor();
    assert.equal(await row(o, 'phone.svg').getAttribute('aria-current'), 'true', 'its own list is beside it');
    // A search that began here leaves the page that was found, and the names of conversations.
    await nav(o, /^All projects/).click();
    await place(o, 'All projects').waitFor();
    await search(o).fill('harbour office');
    await o.page.getByText(/results in 2 projects/).waitFor();
    await nav(o, /^harbour-map/).click();
    await o.page.waitForTimeout(150);
    assert.ok((await files(o).getByText(talk).count()) > 0);
    assert.equal(await files(o).getByText('A conversation that is gone').count(), 0);
    await nav(o, /tide-clock/).click();
    await nav(o, /^Everything/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: new RegExp(talk) }).first().click();
    await heading(o, talk).waitFor();
    await button(o, 'Clear the search').click();
    await button(o, 'Clear the search').waitFor({ state: 'detached' });
    await o.page.waitForTimeout(150);
    assert.ok(await heading(o, talk).isVisible(), 'it stays open');
    // What was removed is no place to go back to.
    await nav(o, /^Files/).click();
    await nav(o, /^harbour-map/).click();
    await show(o, 'Folders').click();
    await row(o, 'Map the old moorings').click();
    await row(o, 'unplaced.json').click();
    await button(o, /^Open its conversation/).click();
    await heading(o, 'Map the old moorings').waitFor();
    await withTalk(o, 'Remove');
    await button(o, 'Remove conversation').click();
    await o.page.getByRole('status').getByText('Conversation removed').waitFor();
    await place(o, 'harbour-map').waitFor();
  }],
  ['the full window follows what happens to a file, and a PDF does not keep its keys', async (o) => {
    const at = async (name: string): Promise<string> => path.join(await pads(o, 'tide-clock'), 'new', name);
    await inTide(o);
    await row(o, 'new').click();
    await show(o, 'Gallery').click();
    const viewer = o.page.getByRole('dialog');
    const picture = viewer.locator('img.picture');
    const shape = () => picture.evaluate((one: HTMLImageElement) => [one.naturalWidth, one.naturalHeight, parseFloat(one.style.width), parseFloat(one.style.height)].join());
    await row(o, 'a.png').click();
    await until('the picture', async () => (await picture.count()) === 1 && (await shape()) === '600,400,600,400');
    const lie = await picture.getAttribute('style');
    await o.page.keyboard.press('+');
    await until('it is larger', async () => (await picture.getAttribute('style')) !== lie);
    const large = await picture.getAttribute('style');
    const source = await picture.getAttribute('src');
    await fsp.writeFile(await at('a.png'), drift(600, 400));
    await until('it is drawn again', async () => (await picture.getAttribute('src')) !== source);
    assert.equal(await picture.getAttribute('style'), large, 'as large as before');
    await fsp.writeFile(await at('a.png'), drift(400, 600));
    await until('its new shape', async () => (await shape()) === '400,600,400,600');
    await viewer.getByText('400 × 600').waitFor();
    await fsp.rm(await at('b.png'));
    await o.page.keyboard.press('ArrowRight');
    await viewer.getByText('Deleted', { exact: true }).waitFor(); // It may be painted already, and stays then.
    await o.page.keyboard.press('ArrowRight');
    await viewer.getByRole('heading', { name: 'c.svg' }).waitFor();
    await until('a drawing that only fades in', async () => (await picture.count()) === 1);
    await o.page.keyboard.press('ArrowRight');
    await viewer.getByText('This video can’t be played here').waitFor();
    await viewer.getByRole('button', { name: 'Open in its own program' }).waitFor();
    await o.page.keyboard.press('ArrowRight');
    await viewer.getByRole('heading', { name: 'e.pdf' }).waitFor();
    const page = (await viewer.locator('iframe').boundingBox())!;
    const held = (): Promise<boolean> => o.page.evaluate(() => document.activeElement?.tagName === 'IFRAME');
    const press = async (): Promise<void> => {
      // Until all of it is there, it may lose the keyboard again.
      await until('the PDF is in its frame', async () => o.page.frames().filter((frame) => frame.url().startsWith('sienna://file/')).length === 2);
      await until('the PDF has the keyboard', async () => {
        await o.page.mouse.click(page.x + page.width / 2, page.y + page.height / 2);
        return held();
      });
    };
    await press();
    await o.page.mouse.move(page.x - 40, page.y + 100, { steps: 3 });
    await until('the page has the keyboard again', async () => !(await held()));
    await o.page.keyboard.press('ArrowLeft');
    await viewer.getByRole('heading', { name: 'd.mp4' }).waitFor();
    await o.page.keyboard.press('ArrowRight');
    await viewer.getByRole('heading', { name: 'e.pdf' }).waitFor();
    await press();
    // Sent like this the key also reaches the page around the PDF, as one that is typed does not: that way is closed here.
    await o.page.evaluate(() => document.addEventListener('cancel', (event) => { event.preventDefault(); event.stopImmediatePropagation(); }, true));
    await o.app.evaluate(({ BrowserWindow }) => { for (const type of ['keyDown', 'keyUp'] as const) BrowserWindow.getAllWindows()[0]!.webContents.sendInputEvent({ type, keyCode: 'Escape' }); });
    await viewer.waitFor({ state: 'detached' });
    await show(o, 'Folders').click();
    await row(o, 'd.mp4').click();
    await o.page.locator('main').getByText('This video can’t be played here').waitFor();
    assert.ok(o.complaints.every((one) => /404/.test(one)), o.complaints.join());
    o.complaints.length = 0; // The deleted picture was asked for.
  }, { prepare: async (sample) => {
    const folder = path.join(await pads({ sample }, 'tide-clock'), 'new');
    await fsp.mkdir(folder);
    const now = Date.now() / 1000 - 60;
    const all: [string, string | Buffer][] = [
      ['a.png', drift(600, 400)], ['b.png', drift(600, 400)], ['d.mp4', 'nothing like a film'], ['e.pdf', PDF],
      ['c.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><style>@keyframes in{from{opacity:0}} rect{animation:in 1s 0.2s both}</style><rect width="400" height="300" fill="#2b6"/></svg>'],
    ];
    for (const [name, content] of all) {
      await fsp.writeFile(path.join(folder, name), content);
      await fsp.utimes(path.join(folder, name), now, now - name.charCodeAt(0));
    }
  } }],
  ['a log is followed as it grows, and waits for someone who scrolls up', async (o) => {
    const log = path.join(await pads(o, 'tide-clock'), 'serve.log');
    await inTide(o);
    await row(o, 'serve.log').click();
    await until('it opens at its end', async () => (await seen(o)).last.includes('line 3000 '));
    await fsp.appendFile(log, lines(3001, 40));
    await until('new lines come into sight', async () => (await seen(o)).last.includes('line 3040 '));
    await button(o, /^30 errors/).waitFor();
    await over(o);
    await o.page.mouse.wheel(0, -900);
    await footer(o).getByText('Following stopped').waitFor();
    const was = await seen(o, REST);
    assert.ok(!was.last.includes('line 3040 '), 'it went up');
    await fsp.appendFile(log, lines(3041, 12));
    await button(o, /12 new lines/).waitFor();
    await stands(o, was, 'the text does not move while someone reads it');
    await button(o, /12 new lines/).click();
    await until('back at the end', async () => (await seen(o)).last.includes('line 3052 '));
    await fsp.writeFile(log, lines(1, 20));
    await footer(o).getByText('Written anew').waitFor();
    await until('the new text', async () => (await seen(o)).last.includes('line 20 '));
    await fsp.rm(log);
    await footer(o).getByText('has been deleted').waitFor();
    assert.ok((await seen(o)).last.includes('line 20 '), 'what was read stays');
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'serve.log'), lines(1, 3000)) }],
  ['a very long log stands still for its reader, and following outlasts bursts and an emptied file', async (o) => {
    const log = path.join(await pads(o, 'tide-clock'), 'pump.log');
    await inTide(o);
    await row(o, 'pump.log').click();
    await until('the end', async () => (await seen(o)).last === 'line 340000');
    await over(o);
    await o.page.mouse.wheel(0, -900);
    await footer(o).getByText('Following stopped').waitFor();
    const was = await seen(o, REST);
    assert.notEqual(was.last, 'line 340000', 'it went up');
    for (const added of ['20', '40', '60']) {
      await fsp.appendFile(log, 'pumping\n'.repeat(20));
      await button(o, `${added} new lines`).waitFor();
      await seen(o, REST);
      await stands(o, was, 'the text does not move, however long it is');
    }
    await button(o, '60 new lines').click();
    for (const from of [1, 40_001]) {
      await fsp.appendFile(log, lines(from, 40_000)); // More than is read in one go.
      await until('the end of the burst', async () => (await seen(o)).last.includes(`line ${from + 39_999} `));
    }
    const program = await fsp.open(log, 'r+');
    let at = (await program.stat()).size;
    const write = async (i: number): Promise<void> => void (at += (await program.write(line(i), at)).bytesWritten);
    await program.truncate(0);
    await write(50);
    await until('what came after it was emptied', async () => (await seen(o)).first === line(50).trimEnd());
    await o.page.keyboard.press('Control+f');
    await o.page.getByLabel('Find in this file').fill('ERROR');
    const status = o.page.locator('main .reader').getByRole('status');
    await until('the count is told', async () => (await status.textContent()) === '1 of 1');
    await write(150);
    await o.page.locator('main .reader .count').getByText('1 of 2').waitFor();
    assert.equal(await status.textContent(), '1 of 1', 'it is not told again with every new line');
    await o.page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await o.page.evaluate(() => { const light = document.querySelector('main .text > div')?.shadowRoot?.querySelector('.cm-waiting i'); return light && getComputedStyle(light).animationName; }), 'none');
    await program.close();
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'pump.log'), Array.from({ length: 340_000 }, (_, i) => `line ${i + 1}\n`).join('')) }],
  ['a log can be read back, searched while typing, and starts anew under its reader', async (o) => {
    const log = path.join(await pads(o, 'tide-clock'), 'long.log');
    const first = async (frames?: number): Promise<number> => Number(/line (\d+)/.exec((await seen(o, frames)).first)?.[1]);
    const scroller = (top: number): Promise<void> => o.page.evaluate((top) => void (document.querySelector('main .text > div')!.shadowRoot!.querySelector('.cm-scroller')!.scrollTop = top), top);
    await inTide(o);
    await row(o, 'long.log').click();
    await until('its end', async () => (await seen(o)).last.includes('line 100000 '));
    // Letter by letter: the newest match, not the first of the first letter.
    await o.page.keyboard.press('Control+f');
    await o.page.keyboard.type('ERROR', { delay: 60 });
    await until('the newest error', async () => (await o.page.locator('main .count').textContent())?.replace(/^(.+) of \1$/, 'last') === 'last');
    await o.page.keyboard.press('Escape');
    await over(o);
    await o.page.mouse.wheel(0, -200);
    // The part before is read on the way up. No line may be skipped.
    await scroller(2600);
    const start = await first(REST);
    assert.ok(start > 59_672 && start < 59_800, `near the start of what is loaded: line ${start}`);
    for (let [before, turns] = [start, 0]; before > start - 150; turns++) {
      assert.ok(turns < 200, `it goes on up: from line ${start} to ${before}`);
      await o.page.mouse.wheel(0, -110);
      const now = await first(3);
      assert.ok(before - now <= 12 && now <= before, `from line ${before} to ${now}`);
      before = now;
    }
    await o.page.getByTitle('Go to the end (End)').click();
    await until('its end again', async () => (await seen(o)).last.includes('line 100000 '));
    // It starts anew with fewer lines than the place that is read. This went wrong at one height in eleven.
    for (const top of [22_000, 22_021, 22_022]) {
      await fsp.writeFile(log, lines(1, 1500));
      await o.page.getByTitle('Go to the end (End)').click();
      await until('all of it', async () => (await seen(o)).last.includes('line 1500 '));
      await over(o);
      await o.page.mouse.wheel(0, -900);
      await footer(o).getByRole('button', { name: 'Follow', exact: true }).waitFor();
      await scroller(top);
      await o.page.waitForTimeout(120);
      await fsp.writeFile(log, lines(1, 40));
      await until(`the new text, read at ${top}`, async () => (await seen(o)).last.includes('line 40 '));
      await fsp.appendFile(log, lines(41, 5));
      await o.page.waitForTimeout(700);
      await o.page.getByTitle('Go to the end (End)').click();
      await until('what came after it', async () => (await seen(o)).last.includes('line 45 '));
    }
    // Or with more than it had, while someone reads its start and the end isn't loaded.
    await fsp.writeFile(log, lines(1, 100_000));
    await row(o, 'compare.csv').click();
    await row(o, 'long.log').click(); // Followed as it was written, it could be loaded whole.
    await footer(o).getByText('The last 2.1 MB').waitFor();
    await o.page.getByTitle('Go to the start (Home)').click();
    await footer(o).getByText('The first 2.1 MB').waitFor();
    await fsp.writeFile(log, lines(200_001, 110_000));
    await until('what it says now', async () => (await seen(o)).first.includes('line 200001 '));
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'long.log'), lines(1, 100_000)) }],
  ['a computer that draws late loses neither the place in a log nor a turn of the wheel', async (o) => {
    const first = async (): Promise<number> => Number(/line (\d+)/.exec((await seen(o, REST)).first)?.[1]);
    const box = o.page.locator('main .cm-scroller');
    await inTide(o);
    // Longer than it takes to look at the file again, and shorter than the wheel turns.
    for (const [late, turns] of [[1300, 1], [150, 8]] as const) {
      await row(o, 'compare.csv').click();
      await row(o, 'long.log').click();
      await until('its end', async () => (await seen(o)).last.includes('line 100000 '));
      await over(o);
      await o.page.mouse.wheel(0, -200);
      await seen(o, REST); // It scrolls a moment after the turn.
      // Just before the part above it is fetched.
      await box.evaluate((el) => void (el.scrollTop = el.clientHeight * 3 + 100));
      const [start, height] = [await first(), await box.evaluate((el) => el.scrollHeight)];
      await o.page.evaluate((late) => {
        const { requestAnimationFrame: soon } = window;
        Object.assign(window, { soon });
        window.requestAnimationFrame = (then) => window.setTimeout(() => soon(then), late);
      }, late);
      for (let i = 0; i < turns; i++) {
        await o.page.mouse.wheel(0, -220);
        await o.page.waitForTimeout(40);
      }
      await until('the part above it', async () => (await box.evaluate((el) => el.scrollHeight)) > height * 1.5);
      await o.page.waitForTimeout(late * 2);
      await o.page.evaluate(() => void Object.assign(window, { requestAnimationFrame: (window as unknown as { soon: typeof requestAnimationFrame }).soon }));
      const now = await first();
      // In a narrow window a line takes two rows.
      const right = start - (turns * 220) / (await box.locator('.cm-line').first().evaluate((el) => el.getBoundingClientRect().height));
      assert.ok(Math.abs(now - right) <= 1.5, `${turns} turns, drawn ${late} ms late: from line ${start} to ${now}, not ${right}`);
      assert.ok((await box.evaluate((el) => el.scrollHeight)) < height * 2.2, 'only one more part is loaded');
    }
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'long.log'), lines(1, 100_000)) }],
  ['lines of JSON grow formatted, and new lines are counted from what was there', async (o) => {
    const pad = await pads(o, 'tide-clock');
    await inTide(o);
    await row(o, 'events.jsonl').click();
    await until('formatted', async () => (await seen(o)).first === '{');
    await fsp.appendFile(path.join(pad, 'events.jsonl'), '{"last":"record"}\n');
    await until('the new one', async () => o.page.evaluate(() => document.querySelector('main .text > div')?.shadowRoot?.textContent?.includes('"record"') ?? false));
    assert.equal(await footer(o).getByText('Written anew').count(), 0, 'it only grew');
    await row(o, 'words.txt').click();
    await until('its start', async () => (await seen(o)).first.includes('line 1 '));
    const more = footer(o).getByRole('button', { name: 'Load more' });
    for (const part of ['4.2 MB of 5.2 MB', null]) {
      await more.click();
      await (part ? footer(o).getByText(part).waitFor() : more.waitFor({ state: 'detached' }));
    }
    await fsp.appendFile(path.join(pad, 'words.txt'), lines(1, 1));
    await button(o, '1 new line').waitFor();
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    await fsp.writeFile(path.join(pad, 'events.jsonl'), `{"at":1,"what":"${'tide '.repeat(40)}"}\n{"at":2,"what":"tide"}\n`);
    await fsp.writeFile(path.join(pad, 'words.txt'), lines(1, 100_000));
  } }],
  ['a table answers to the keys, and shows every row and cell', async (o) => {
    await inTide(o);
    await row(o, 'parts.csv').press('Enter');
    const table = o.page.locator('main').getByRole('table');
    await table.getByRole('cell', { name: 'extra three' }).waitFor();
    assert.deepEqual(await table.getByRole('columnheader').allTextContents(), ['name', 'size', 'Column 3', 'Column 4', 'Column 5']);
    await footer(o).getByText('503 rows').waitFor();
    const top = (): Promise<number> => table.evaluate((one) => one.scrollTop);
    await o.page.keyboard.press('Enter'); // The first opened it beside the list, this one goes on to it.
    await until('the page has the keyboard', async () => (await focused(o)) === 'parts.csv' && (await o.page.evaluate(() => document.activeElement?.tagName)) === 'H1');
    await o.page.keyboard.press('PageDown');
    await until('a page further', async () => (await top()) > 200);
    await o.page.keyboard.press('End');
    await table.getByRole('cell', { name: 'bolt 500' }).waitFor();
    await o.page.keyboard.press('Home');
    await until('back at the start', async () => (await top()) === 0);
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'parts.csv'), `name,size\npipe a,5" wide\nnut,2,extra one,extra two,extra three\npipe b,6" wide\n${Array.from({ length: 500 }, (_, i) => `bolt ${i + 1},${i % 9}\n`).join('')}`) }],
  ['a word is found in a part of a large log that was not read yet', async (o) => {
    await inTide(o);
    await row(o, 'soak.log').click();
    await until('the end', async () => (await seen(o)).last.includes('line 200000 '));
    await o.page.keyboard.press('Control+f');
    await o.page.getByLabel('Find in this file').fill('needle');
    await button(o, /Look in the rest/).click();
    await until('the line', async () => { const { first, last } = await seen(o); const at = (text: string): number => Number(/line (\d+)/.exec(text)?.[1]); return at(first) <= 1234 && at(last) >= 1234; });
    await o.page.keyboard.press('Escape');
  }, { prepare: async (sample) => fsp.writeFile(path.join(await pads({ sample }, 'tide-clock'), 'soak.log'), lines(1, 200_000)) }],
  ['shows pictures, text, tables, formatted notes and PDFs', async (o) => {
    await inTide(o);
    await row(o, 'spring-tide.svg').click();
    await heading(o, 'spring-tide.svg').waitFor();
    assert.equal(await o.page.locator('main img').first().evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0)), true);
    const ground = (where: string) => o.page.locator(`${where} img`).evaluateAll((all) => all.map((one) => getComputedStyle(one).backgroundColor));
    const light = async (where: string): Promise<void> => until(`dark ink on a light ground: ${where}`, async () => (await ground(where)).includes('rgb(220, 210, 187)'));
    await row(o, 'ink.svg').click();
    await light('main .well');
    await button(o, /its conversation/i).click();
    await light('main');
    await light('[aria-label="Results"]');
    await o.page.keyboard.press('Alt+ArrowLeft');
    await heading(o, 'ink.svg').waitFor();
    await row(o, 'ink.md').click();
    await light('main .prose');
    await row(o, 'compare.csv').click();
    await o.page.locator('main').getByRole('cell', { name: '5.41' }).waitFor();
    await o.page.locator('main').getByRole('switch', { name: 'Table' }).click();
    await until('its text', async () => (await seen(o)).first.startsWith('time,api'));
    await row(o, 'notes-for-marta.md').click();
    await o.page.locator('main .prose strong').getByText('8 minutes').waitFor();
    await button(o, 'Source').click();
    await until('the source', async () => /\*\*8 minutes\*\*/.test(await o.page.evaluate(() => document.querySelector('main .text > div')?.shadowRoot?.textContent ?? '')));
    await row(o, 'chart.pdf').click();
    await o.page.locator('main iframe').waitFor();
    await until('the PDF is in its frame', async () => o.page.frames().some((frame) => frame.url().startsWith('sienna://file/')));
    const copy = path.join(o.root, 'copy.csv');
    await row(o, 'compare.csv').click();
    await heading(o, 'compare.csv').waitFor();
    await o.answer(copy);
    await button(o, 'Save a copy').click();
    await o.page.getByText('Copy saved').waitFor();
    assert.match(await fsp.readFile(copy, 'utf8'), /13:58/);
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    await fsp.writeFile(path.join(pad, 'chart.pdf'), PDF);
    await fsp.writeFile(path.join(pad, 'ink.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><circle cx="150" cy="100" r="60" fill="#14181c"/></svg>');
    await fsp.writeFile(path.join(pad, 'ink.md'), 'The pump, seen from above:\n\n![The pump](ink.svg)\n');
  } }],
  ['the archives of Electron apps are files like any other, in a backup, too', async (o) => {
    const pad = await pads(o, 'tide-clock');
    // Electron itself takes both for folders, and stops at the second and the third.
    const all: [string, string | Buffer][] = [['app.asar', archive('main.js', 'the pump')], ['broken.asar', 'no archive at all\n'], [path.join('taken-apart.asar', 'pump.png'), drift(60, 40)]];
    await inTide(o);
    await row(o, 'app.asar').click();
    await heading(o, 'app.asar').waitFor();
    for (const [i, [name, content]] of all.slice(0, 2).entries()) {
      await row(o, name).click();
      await heading(o, name).waitFor();
      const copy = path.join(o.root, `copy-${i}`);
      await o.answer(copy);
      await button(o, 'Save a copy').first().click();
      await until(`a copy of ${name}`, async () => (await fsp.readFile(copy).catch(() => Buffer.of())).equals(Buffer.from(content)));
    }
    await row(o, 'taken-apart.asar').click();
    await row(o, 'pump.png').click();
    await until('the picture', () => o.page.locator('main .picture img').evaluate((image: HTMLImageElement) => image.naturalWidth === 60));

    const file = path.join(o.root, 'all.sienna');
    await button(o, 'Back up everything').click();
    await o.answer(file);
    await button(o, 'Save backup').click();
    await heading(o, 'Backup saved and checked').waitFor();
    for (const place of [data(o, 'tide-clock'), path.dirname(path.dirname(pad))]) await fsp.rm(place, { recursive: true });
    await button(o, 'Restore').click();
    await button(o, 'Restore 9 projects').click();
    await heading(o, 'tide-clock restored').waitFor();
    for (const [name, content] of all) assert.ok((await fsp.readFile(path.join(pad, name))).equals(Buffer.from(content)), `${name} is back as it was`);
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    await fsp.mkdir(path.join(pad, 'taken-apart.asar'));
    await fsp.writeFile(path.join(pad, 'app.asar'), archive('main.js', 'the pump'));
    await fsp.writeFile(path.join(pad, 'broken.asar'), 'no archive at all\n');
    await fsp.writeFile(path.join(pad, 'taken-apart.asar', 'pump.png'), drift(60, 40));
  } }],
  ['a conversation with two scratchpads, its project folder kept elsewhere, and a login in it', async (o) => {
    await inTide(o);
    await row(o, 'frames').waitFor();
    assert.equal(await files(o).locator('button[data-row]').filter({ hasText: 'frames' }).count(), 1, 'one row for both folders');
    const plans = files(o).locator('button[data-row]').filter({ hasText: 'plan.txt' });
    for (const i of [0, 1]) {
      const words = (await plans.nth(i).getAttribute('data-row'))!.includes(`${path.sep}s${path.sep}`) ? 'The newer plan' : 'The older plan';
      await plans.nth(i).click();
      await until(words, async () => (await seen(o)).first === words);
      assert.equal(await plans.nth(i).getAttribute('aria-current'), 'true');
      const copy = path.join(o.root, `copy-${i}.txt`);
      await o.answer(copy);
      await button(o, 'Save a copy').click();
      // On Windows it can't be read while it is being written.
      await until('the copy', async () => (await fsp.readFile(copy, 'utf8').catch(() => '')) === `${words}\n`);
    }

    await row(o, '.credentials.json').click();
    await o.page.locator('main').getByRole('heading', { name: 'Login details' }).waitFor();
    const pad = await pads(o, 'tide-clock');
    const id = path.basename(path.dirname(pad));
    for (const file of ['.credentials.json', 'way-out.json']) {
      const { dev, ino } = await fsp.stat(path.join(pad, file));
      const ref = { projectId: path.basename(data(o, 'tide-clock')), sessionId: id, area: 'scratchpad', file };
      const answers = await o.page.evaluate((args) => Promise.all([window.sienna.call('service', 'text', [args.ref, 'start']), window.sienna.call('service', 'follow', [args.ref, args.known])]), { ref, known: { to: 0, size: 0, modified: 0, mark: '', encoding: 'utf-8', id: `${dev}:${ino}` } });
      assert.deepEqual(answers.map((one) => one.ok && one.value), [null, { state: 'new' }], file);
    }

    await row(o, 'Saved results').click();
    await row(o, 'chart.png').click();
    await until('the picture', () => o.page.locator('main .picture img').evaluate((image: HTMLImageElement) => image.naturalWidth > 0));
    await o.app.evaluate(({ shell }) => void (shell.showItemInFolder = (file) => void ((globalThis as { shown?: string }).shown = file)));
    await button(o, 'Show in folder').click();
    await until('its folder is shown', () => o.app.evaluate(() => (globalThis as { shown?: string }).shown?.endsWith('chart.png') ?? false));
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    const id = path.basename(path.dirname(pad));
    const short = path.join(path.dirname(path.dirname(path.dirname(pad))), 's', shortScratchpadName(id), 'scratchpad');
    await fsp.mkdir(path.join(short, 'frames'), { recursive: true });
    await fsp.writeFile(path.join(short, 'frames', 'last.txt'), 'The last frame\n');
    await fsp.writeFile(path.join(short, 'plan.txt'), 'The newer plan\n');
    await fsp.writeFile(path.join(pad, 'plan.txt'), 'The older plan\n');
    await fsp.writeFile(path.join(pad, '.credentials.json'), '{"accessToken":"not for the screen"}\n');
    await fsp.symlink(path.join(sample.configDir, '.credentials.json'), path.join(pad, 'way-out.json'));
    const projects = path.join(sample.configDir, 'projects');
    await fsp.copyFile(path.join(pad, 'drift-by-hour.png'), path.join(projects, path.basename(path.dirname(path.dirname(pad))), id, 'tool-results', 'chart.png'));
    await fsp.rename(projects, path.join(sample.root, 'elsewhere'));
    await fsp.symlink(path.join(sample.root, 'elsewhere'), projects, 'junction');
  } }],
  ['a damaged conversation is read once, and a deleted one leaves the list', async (o) => {
    const look = () => o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const damaged = await talkOf(o);
    await o.page.evaluate(() => {
      const page = globalThis as { told?: number };
      page.told = 0;
      window.sienna.on('indexed', () => void page.told!++);
    });
    const told = () => o.page.evaluate(() => (globalThis as { told?: number }).told ?? 0);
    await fsp.appendFile(damaged, '{"type":"user","message":{"role":"user","content":"cut off he');
    await look();
    await o.page.waitForTimeout(800);
    assert.ok((await told()) < 12, `read ${await told()} times`);

    await nav(o, /^Conversations/).click();
    const rows = o.page.getByLabel('Results').locator('[data-row]');
    const before = await rows.count();
    const { dir } = path.parse(damaged);
    const other = (await fsp.readdir(dir)).find((one) => one.endsWith('.jsonl') && one !== path.basename(damaged))!;
    await fsp.rm(path.join(dir, other));
    await o.page.getByLabel('Results').locator(`[data-row$="${other}"]`).click();
    await o.page.locator('main').getByText('That conversation is no longer there.').waitFor();
    await look();
    await until('it left the list', async () => (await rows.count()) === before - 1);
  }],
  ['says what goes by itself, and what goes next', async (o) => {
    const talk = await talkOf(o);
    const last = Date.now() - 2.6 * DAY;
    const [first, later] = [expires(last + 3 * DAY), expires(Date.now() + 2 * DAY)];
    await nav(o, /^Files/).click();
    const dates = async (): Promise<string[]> => (await files(o).locator('.row .expires').allTextContents()).map((one) => one.trim());
    await until('a date for both projects', async () => (await dates()).filter(Boolean).length === 2);
    await files(o).getByText(/Claude Code deletes a conversation and its files 3 days after it was last used\.$/).waitFor();
    await files(o).getByRole('columnheader', { name: 'Expires' }).getByRole('button').click();
    await until('the first to go is on top', async () => (await files(o).locator('.row .name').first().textContent())?.includes('tide-clock') ?? false);
    assert.deepEqual(await dates(), [first, later]);
    await row(o, 'tide-clock').click();
    await row(o, 'Fix the spring tide drift').click();
    await row(o, 'compare.csv').click();
    await o.page.locator('main .meta').getByText(`Expires ${first}`).waitFor();
    await o.page.locator('main .project').click();
    await o.page.locator('main').getByText(`Deleted by Claude Code 3 days after they were last used. The first can go ${first}.`).waitFor();
    await o.page.locator('main').getByText(/^Deleted with their conversation.*\. Saved results also go 3 days after they were written\. The first can go from /).waitFor();
    await o.page.locator('main').getByRole('button', { name: 'Show conversations' }).click();
    await o.page.locator('section [data-row]').filter({ hasText: 'Fix the spring tide drift' }).first().click();
    await o.page.locator('main .meta').getByText(`Expires ${first}`).waitFor();
    // Whoever goes on with it keeps it.
    await fsp.appendFile(talk, `${JSON.stringify({ type: 'user', uuid: 'said-now', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Go on' } })}\n`);
    await back(o);
    await until('its date moves', async () => !(await o.page.locator('main .meta').textContent())?.includes(`Expires ${first}`));
    // Nothing but a restart or the system deletes a scratchpad that is left without its conversation, and a saved result has its own date.
    await fsp.rm(talk);
    await nav(o, /^All projects/).click();
    await search(o).fill('');
    await nav(o, /tide-clock/).click();
    await back(o);
    await until('what still deletes its files', async () => ((text) => /Saved results (also )?go 3 days after they were written/.test(text) && !text.includes('with their conversation'))((await o.page.locator('main .kept').textContent()) ?? ''));
  }, { prepare: async (sample) => {
    await fsp.writeFile(path.join(sample.configDir, 'settings.json'), '{ "cleanupPeriodDays": 3 }');
    for (const name of ['tide-clock', 'harbour-map']) {
      const folder = data({ sample }, name);
      const drift = path.basename(path.dirname(await pads({ sample }, 'tide-clock')));
      for (const one of await fsp.readdir(folder, { recursive: true, withFileTypes: true })) {
        if (!one.isFile()) continue;
        const at = (Date.now() - (one.name.startsWith(drift) ? 2.6 : 1) * DAY) / 1000;
        await fsp.utimes(path.join(one.parentPath, one.name), at, at);
      }
    }
  } }],
  ['a list by what goes next stays in its order while someone goes through it', async (o) => {
    // Every look at a file moves its date, as it does where the system deletes what was not used.
    await o.app.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
      const answer = all.get('service')!;
      const seen = new Set<string>();
      const day = 86_400_000;
      // Close together, so that whatever this system has rules for doesn’t come in between. Those that were seen last go first.
      const due: Record<string, [before: number, after: number]> = { 'a.txt': [1, 9.2], 'b.txt': [1.1, 9.1], 'c.txt': [1.2, 9] };
      all.set('service', async (event, method, args) => {
        const said = (await answer(event, method, args)) as { value?: { files?: { path: string; goes: number | null }[] } };
        if (method === 'text') seen.add((args[0] as { file: string }).file);
        if (method === 'folder') for (const one of said.value?.files ?? []) one.goes = Date.now() + day * ((name) => due[name]?.[seen.has(name) ? 1 : 0] ?? 12)(one.path.split(/[\\/]/).at(-1)!);
        return said;
      });
    });
    await inTide(o);
    await files(o).getByRole('columnheader', { name: 'Expires' }).getByRole('button').click();
    const names = async (): Promise<string[]> => (await files(o).locator('.row .name').allTextContents()).map((one) => one.trim()).filter((one) => /^[abc]\.txt/.test(one)).map((one) => one.slice(0, 5));
    await until('what goes next is on top', async () => (await names()).join() === 'a.txt,b.txt,c.txt');
    const dates = async (): Promise<string> => (await row(o, 'a.txt').locator('xpath=ancestor::*[@role="row"]').locator('.expires').textContent())?.trim() ?? '';
    assert.equal(await dates(), 'from tomorrow');
    await row(o, 'a.txt').click();
    await heading(o, 'a.txt').waitFor();
    await back(o);
    await o.page.waitForTimeout(300);
    for (const next of ['b.txt', 'c.txt']) {
      await row(o, next === 'b.txt' ? 'a.txt' : 'b.txt').focus();
      await o.page.keyboard.press('ArrowDown');
      await heading(o, next).waitFor();
      await back(o);
    }
    assert.deepEqual(await names(), ['a.txt', 'b.txt', 'c.txt']);
    // But not for ever: left open, it is right again the next day.
    await o.page.evaluate('{ const real = Date.now; Date.now = () => real() + 86_400_000; }');
    await until('the order of the next day', async () => (await names()).join() === 'c.txt,b.txt,a.txt');
  }, { prepare: async (sample) => {
    const pad = await pads({ sample }, 'tide-clock');
    for (const name of ['a.txt', 'b.txt', 'c.txt']) await fsp.writeFile(path.join(pad, name), name);
  } }],
  ['a small window keeps the column its list is sorted by', async (o) => {
    await o.app.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
      const answer = all.get('service')!;
      all.set('service', async (event, method, args) => {
        const said = (await answer(event, method, args)) as { value?: { folders?: { type: string; running: boolean; goes: number | null }[] } };
        if (method === 'folder') for (const one of said.value?.folders ?? []) if (one.type === 'project') [one.running, one.goes] = [true, Date.now() - 60_000];
        return said;
      });
    });
    const head = (name: string) => files(o).getByRole('columnheader', { name });
    const heads = (): Promise<string[]> => files(o).getByRole('columnheader').evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => `${one.textContent?.trim()}${one.ariaSort === 'none' ? '' : ' *'}`));
    const zoom = (by: number): Promise<void> => o.app.evaluate(({ BrowserWindow }, by) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(by), by);
    /** Nothing in a row may lie over what stands beside it or in the next row. */
    const apart = (): Promise<boolean> => files(o).locator('.row').evaluateAll((rows) => rows.every((one) => {
      const [row, cells] = [one.getBoundingClientRect(), [...one.children].filter((cell) => cell.checkVisibility()).map((cell) => cell.getBoundingClientRect())];
      return cells.every((cell, i) => cell.top >= row.top - 1 && cell.bottom <= row.bottom + 1 && (i === 0 || cell.left >= cells[i - 1]!.right - 1));
    }));
    await nav(o, /^Files/).click();
    await row(o, 'tide-clock').waitFor();
    for (const [column, middle, narrow] of [['Kind', ['Name', 'Kind *', 'Size'], ['Name', 'Kind *']], ['Size', ['Name', 'Size *', 'Changed'], ['Name', 'Size *']], ['Expires', ['Name', 'Size', 'Expires *'], ['Name', 'Expires *']]] as const) {
      await zoom(0.8);
      await head(column).getByRole('button').click();
      for (const [by, wanted] of [[1.2, middle], [1.5, narrow], [1.75, ['Name']]] as const) {
        await zoom(by);
        await until(`${column} at ${by}`, async () => (await heads()).join() === wanted.join());
        assert.ok(await apart(), `${column} at ${by}`);
        const date = files(o).locator('.row .expires').first();
        if (column === 'Expires' && by < 1.7) assert.deepEqual([await date.isVisible(), (await date.textContent())?.trim()], [true, 'any time now'], 'that it is open says nothing about its files');
      }
    }
    // The longest kinds are those in a conversation.
    await zoom(0.8);
    await row(o, 'tide-clock').click();
    await row(o, 'Fix the spring tide drift').click();
    await row(o, 'Command output').waitFor();
    await head('Kind').getByRole('button').click();
    for (const by of [1.2, 1.35, 1.4, 1.5, 1.6]) {
      await zoomed(o, by);
      assert.deepEqual([(await heads()).includes('Kind *'), await apart()], [true, true], `the kinds in a conversation at ${by}`);
    }
  }, { width: 900, height: 620 }],
  ['an open conversation grows while Claude works in it', async (o) => {
    await search(o).fill('Fix the spring tide drift');
    await o.page.getByLabel('Results').getByRole('button', { name: /Fix the spring tide drift/ }).first().click();
    await heading(o, 'Fix the spring tide drift').waitFor();
    const said = { type: 'user', uuid: 'said-now', timestamp: new Date().toISOString(), message: { role: 'user', content: 'And what does the moon do?' } };
    await fsp.appendFile(await talkOf(o), `${JSON.stringify(said)}\n`);
    await o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until('the new message', async () => (await o.page.locator('main article').textContent())?.includes('And what does the moon do?') ?? false);
  }],
];

/** The transcript of "Fix the spring tide drift". */
async function talkOf(o: Pick<Opened, 'sample'>): Promise<string> {
  const session = path.basename(path.dirname(await pads(o, 'tide-clock')));
  return path.join(data(o, 'tide-clock'), `${session}.jsonl`);
}

/** What Electron packs apps into, with one file in it: four numbers, a list of what is where, and the files one after the other. */
function archive(name: string, content: string): Buffer {
  const list = Buffer.from(JSON.stringify({ files: { [name]: { size: content.length, offset: '0' } } }));
  const long = Math.ceil(list.length / 4) * 4;
  const numbers = Buffer.alloc(16);
  [4, long + 8, long + 4, list.length].forEach((one, i) => numbers.writeUInt32LE(one, i * 4));
  return Buffer.concat([numbers, list, Buffer.alloc(long - list.length), Buffer.from(content)]);
}
