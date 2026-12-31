/**
 * Drives the built app the way a person would, on an invented library.
 * Scenarios run side by side, each with its own window and its own files.
 *
 *   npm run build && npm run test:ui [-- <part of a name>]
 */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Locator } from 'playwright-core';
import { folderName } from '../../src/core/paths.ts';
import { fileScenarios } from './files.ts';
import { moveScenarios } from './moves.ts';
import { readerScenarios } from './reader.ts';
import { open, type Opened } from './open.ts';
import { back, button, counted, data, files, heading, nav, pads, row, search, show, slow, there, twice, until, withTalk, type Scenario } from './steps.ts';

const AT_ONCE = Math.max(4, Math.min(8, os.availableParallelism() / 2));
const RUNNING = '33333333-2222-4333-8444-555555555555';
const record = (role: 'user' | 'assistant', content: unknown): string => `${JSON.stringify({ type: role, uuid: crypto.randomUUID(), timestamp: '2026-03-14T10:00:00Z', message: { role, content } })}\n`;
const asked = (id: string, command: string, more = {}): string => record('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command, description: `Step ${id}`, ...more } }]);
const answered = (id: string, content: string): string => record('user', [{ type: 'tool_result', tool_use_id: id, content }]);
/** So many files of 3 MB. */
const muchToBackUp = (many: number) => async (sample: Opened['sample']): Promise<void> => {
  const pad = path.join(sample.temp, (await fsp.readdir(sample.temp))[0] ?? '', folderName(sample.code('postcards')), '11111111-2222-4333-8444-555555555555', 'scratchpad');
  await fsp.mkdir(pad, { recursive: true });
  const noise = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7919) % 251));
  await Promise.all(Array.from({ length: many }, (_, i) => fsp.writeFile(path.join(pad, `noise-${i}.txt`), noise)));
};
const LONG_NAME = ({ sample }: Pick<Opened, 'sample'>): string => sample.code('customer-relationship-management-platform-frontend');
const said = (text: string): string => record('assistant', [{ type: 'text', text }]);
/** A conversation that is open in Claude Code now, and says so until its session file goes. */
const running = (text: string) => async (sample: Opened['sample']): Promise<void> => {
  const cwd = sample.code('harbour-map');
  await fsp.writeFile(path.join(sample.configDir, 'projects', folderName(cwd), `${RUNNING}.jsonl`), text);
  await fsp.mkdir(path.join(sample.configDir, 'sessions'), { recursive: true });
  await fsp.writeFile(sessionOf({ sample }), JSON.stringify({ pid: process.pid, sessionId: RUNNING, cwd, name: 'moorings' }));
};
const sessionOf = ({ sample }: Pick<Opened, 'sample'>): string => path.join(sample.configDir, 'sessions', `${process.pid}.json`);
const moorings = (n: number): string => record('user', 'Try all four') + Array.from({ length: n }, (_, i) => said(`Mooring ${i}`)).join('');
/** Opens it, and gives its file. */
const openRunning = async (o: Opened): Promise<string> => {
  await nav(o, /^harbour-map/).click();
  await o.page.getByLabel('Results').getByRole('button', { name: /Try all four/ }).click();
  await o.page.locator('main .piece').first().waitFor();
  return path.join(data(o, 'harbour-map'), `${RUNNING}.jsonl`);
};
const talk = (o: Opened) => o.page.locator('main article');
const scrollTalk = (o: Opened, to: number): Promise<void> => talk(o).evaluate((page, to) => page.scrollTo(0, to), to);
const scenarios: Scenario[] = [
  ['starts on the project that needs help and offers the renamed folder', async (o) => {
    await heading(o, 'tide-clock').waitFor();
    await o.page.getByText(/~[\\/]code[\\/]harbour-clock/).waitFor();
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
    const file = await openRunning(o);
    const group = o.page.locator('main .steps > details');
    const says = async (...ends: string[]): Promise<void> => until(`the steps say ${ends.join(', ')}`, async () => {
      const rows = await group.locator('details > summary').evaluateAll((all) => all.map((one) => one.querySelector('.got')?.textContent?.trim()));
      return rows.join() === ends.join();
    });
    // Two of the steps are in the first part that is read, and two in the next. The group moves when that comes, perhaps from under the mouse.
    await group.scrollIntoViewIfNeeded();
    await group.getByText('4 steps').waitFor();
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
  }, { prepare: running(moorings(77) + asked('a', 'cat <<EOF\ndescription: Hello\nEOF', { dangerouslyDisableSandbox: true, timeout: 300_000 }) + asked('b', 'npm test') + asked('c', 'mkdir x') + asked('d', 'npm run build')) }],
  ['what Claude says shows soon, also where every answer of the disk takes its time', async (o) => {
    const file = await openRunning(o);
    await slow(o, 250);
    for (const words of ['The first buoy', 'The second buoy', 'The third buoy']) {
      await fsp.appendFile(file, said(words));
      await talk(o).getByText(words).waitFor();
    }
  }, { prepare: running(moorings(20)) }],
  ['a conversation that was left is not looked at any more', async (o) => {
    await openRunning(o);
    await slow(o, 700, 'transcript');
    const asked = await counted(o);
    await until('it is being looked at', async () => (await asked('transcript')) > 0);
    await nav(o, /^Files/).click();
    await until('another page', async () => (await asked('folder')) > 0);
    const before = await asked('transcript');
    await until('the other page has looked four times', async () => (await asked('folder')) > 3);
    assert.equal(await asked('transcript'), before);
  }, { prepare: running(moorings(20)) }],
  ['an answer that comes while the next part is being read is not taken for missing', async (o) => {
    const file = await openRunning(o);
    await slow(o, 400, 'transcript');
    await fsp.appendFile(file, answered('a', 'found') + record('user', 'And now the rest.'));
    await scrollTalk(o, 1e6);
    await talk(o).getByText('And now the rest.').waitFor();
    await until('the step has its answer', async () => (await talk(o).locator('.got').first().textContent())?.trim() === '1 line');
  }, { prepare: running(moorings(78) + asked('a', 'npm test') + moorings(8).split('\n').slice(1).join('\n')) }],
  ['the last words are not lost while something else is being read', async (o) => {
    const file = await openRunning(o);
    await fsp.rm(sessionOf(o));
    await back(o);
    await o.page.locator('main').getByText('Open in Claude Code now').waitFor({ state: 'detached' });
    await button(o, 'Go to the end').click();
    await talk(o).getByText('Mooring 239', { exact: true }).waitFor();
    await slow(o, 1500, 'transcript');
    await fsp.appendFile(file, said('These are the last words.'));
    await scrollTalk(o, 0); // Reads what came before.
    await back(o);
    await talk(o).getByText('These are the last words.').waitFor();
  }, { prepare: running(moorings(240)) }],
  ['a conversation that is written anew is shown anew, also with as many messages as before', async (o) => {
    const file = await openRunning(o);
    await talk(o).getByText('Mooring 19', { exact: true }).waitFor();
    await fsp.writeFile(file, moorings(19) + said('Something else instead'));
    await talk(o).getByText('Something else instead').waitFor();
    assert.equal(await talk(o).getByText('Mooring 19', { exact: true }).count(), 0);
  }, { prepare: running(moorings(20)) }],
  ['a conversation that is written anew, and then as long as it was at the last look, is not taken for that', async (o) => {
    const file = await openRunning(o);
    await fsp.rm(sessionOf(o));
    await back(o);
    await o.page.locator('main').getByText('Open in Claude Code now').waitFor({ state: 'detached' });
    await slow(o, 1000, 'transcript');
    const times = await counted(o);
    await fsp.appendFile(file, said('One more')); // 22 of them.
    await back(o);
    await until('it is asked how long it is', async () => (await times('transcript')) > 0);
    await fsp.writeFile(file, moorings(18).replaceAll('Mooring', 'Buoy') + asked('a', 'npm test'));
    const answer = async (): Promise<string | undefined> => (await talk(o).locator('.got').allTextContents())[0]?.trim();
    await until('the step is there', async () => (await answer()) === 'No answer');
    await fsp.appendFile(file, answered('a', 'done') + said('Now it is as long.'));
    await back(o);
    await until('the step has its answer', async () => (await answer()) === '1 line');
  }, { prepare: running(moorings(20)) }],
  ['parts of a conversation that is written anew between them are not put together', async (o) => {
    const file = await openRunning(o);
    await fsp.rm(sessionOf(o));
    await back(o);
    await o.page.locator('main').getByText('Open in Claude Code now').waitFor({ state: 'detached' });
    const buoys = moorings(150).replaceAll('Mooring', 'Buoy').split('\n');
    // Shorter while the second part is read, and longer than before when it is looked at again.
    await slow(o, 1000, 'transcript');
    const asked = await counted(o);
    await fsp.writeFile(file, `${buoys.slice(0, 70).join('\n')}\n`);
    await scrollTalk(o, 1e6);
    await until('the second part is being read', async () => (await asked('transcript')) > 0);
    await fsp.appendFile(file, buoys.slice(70).join('\n'));
    await back(o);
    const all = Array.from({ length: 150 }, (_, i) => `Buoy ${i}`).join();
    await until('each of the new ones once, and none of the old', async () => {
      await scrollTalk(o, 1e6);
      return (await talk(o).locator('.piece').allTextContents()).map((one) => one.trim()).filter((one) => /^(Buoy|Mooring)/.test(one)).join() === all;
    });
  }, { prepare: running(moorings(120)) }],
  ['a conversation that can’t be read at first is shown when it can', async (o) => {
    const file = path.join(data(o, 'harbour-map'), `${RUNNING}.jsonl`);
    await nav(o, /^harbour-map/).click();
    const row = o.page.getByLabel('Results').getByRole('button', { name: /Try all four/ });
    await row.waitFor();
    await fsp.rename(file, `${file}.away`);
    await row.click();
    await o.page.locator('main').getByText('That conversation is no longer there.').waitFor();
    await fsp.rename(`${file}.away`, file);
    await back(o);
    await talk(o).getByText('Mooring 19', { exact: true }).waitFor();
  }, { prepare: running(moorings(20)) }],
  ['a conversation that is gone for a moment comes back, with what was added to it', async (o) => {
    const file = await openRunning(o);
    await fsp.rename(file, `${file}.away`);
    await back(o);
    await o.page.locator('main').getByText('That conversation is no longer there.').waitFor();
    await fsp.appendFile(`${file}.away`, said('And here it is again.'));
    await fsp.rename(`${file}.away`, file);
    await back(o);
    await talk(o).getByText('And here it is again.').waitFor();
  }, { prepare: running(moorings(20)) }],
  ['a step has its answer, also when the person has spoken in the middle of it', async (o) => {
    const file = await openRunning(o);
    await scrollTalk(o, 1e6);
    await talk(o).getByText('/status', { exact: true }).waitFor();
    await fsp.appendFile(file, answered('a', 'done'));
    await until('the step has its answer', async () => (await talk(o).locator('.got').first().textContent())?.trim() === '1 line');
    // The last of the first part, and the first of the next.
  }, { prepare: running(moorings(78) + asked('a', 'npm test') + record('user', '/status')) }],
  ['a file can be opened as soon as Claude has written it', async (o) => {
    const file = await openRunning(o);
    const pad = path.join(o.sample.temp, (await fsp.readdir(o.sample.temp))[0] ?? '', folderName(o.sample.code('harbour-map')), RUNNING, 'scratchpad');
    await fsp.mkdir(pad, { recursive: true });
    const plan = path.join(pad, 'plan.md');
    await fsp.writeFile(plan, '# The plan\n');
    await fsp.appendFile(file, record('assistant', [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: plan, content: '# The plan\n' } }]) + answered('w', 'Saved'));
    await talk(o).locator('.steps').getByRole('button', { name: 'plan.md' }).click();
    await heading(o, 'plan.md').waitFor();
  }, { prepare: running(moorings(20)) }],
  ['a note that is edited shows it, also when nothing else tells', async (o) => {
    await nav(o, /postcards/).click();
    await o.page.getByLabel('Results').getByRole('button', { name: /prints at home/ }).click();
    await o.page.locator('main .prose').getByText('a white border of 4 mm').waitFor();
    // As long as before, and in a folder that counts for no project.
    const note = path.join(o.root, 'shared', 'postcards.md');
    await fsp.writeFile(note, (await fsp.readFile(note, 'utf8')).replaceAll('4 mm', '6 mm'));
    await back(o);
    await o.page.locator('main .prose').getByText('a white border of 6 mm').waitFor();
  }, { prepare: async (sample) => {
    const memory = path.join(sample.configDir, 'projects', folderName(sample.code('postcards')), 'memory');
    const shared = path.join(path.dirname(sample.root), 'shared');
    await fsp.rename(memory, shared);
    await fsp.symlink(shared, memory, process.platform === 'win32' ? 'junction' : 'dir');
  } }],
  ['a file is shown, however long the disk takes to answer', async (o) => {
    await nav(o, /^Files/).click();
    for (const name of ['tide-clock', 'Fix the spring tide drift']) await row(o, name).click();
    await row(o, 'notes-for-marta.md').waitFor();
    await slow(o, 2600, 'file');
    await row(o, 'notes-for-marta.md').click();
    await o.page.locator('main .prose').getByText('The clock now follows').waitFor();
  }],
  ['a folder that is renamed while the person is away is offered when they come back', async (o) => {
    await o.page.locator('main').getByText(/harbour-clock/).first().waitFor();
    await fsp.rename(o.sample.code('harbour-clock'), o.sample.code('harbour-watch'));
    await back(o);
    await o.page.locator('main').getByText(/harbour-watch/).first().waitFor();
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
    await button(o, 'Copy or move to another folder').click();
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
  ['copies only the conversations, and says so on whatever page is open by then', async (o) => {
    const check = (name: string) => o.page.locator('main label', { hasText: name });
    const start = async (project: RegExp, to: string): Promise<void> => {
      await nav(o, project).click();
      await button(o, 'Copy or move to another folder').click();
      await o.answer(o.sample.code(to));
      await button(o, 'Choose a folder').click();
      await o.page.locator('main .lines li').first().waitFor();
    };
    // These two share one memory, and nobody asked to end that.
    await start(/^field-app/, 'field-notes');
    await o.page.getByText('go on sharing it').waitFor();
    assert.equal(await check('Memory notes').getByRole('checkbox').isChecked(), false);
    await check('Memory notes').click();
    await o.page.getByText('Copying the notes ends that').waitFor();

    await fsp.mkdir(o.sample.code('river-map'));
    await start(/^harbour-map/, 'river-map');
    assert.equal(await check('Memory notes').getByRole('checkbox').isChecked(), true);
    await check('Memory notes').click();
    await o.page.locator('main .lines').getByText(/notes? copied/).waitFor({ state: 'detached' });
    await slow(o, 2500, 'carry');
    await button(o, 'Copy to river-map').click();
    await o.page.locator('main').getByRole('progressbar', { name: /^Copying conversation 1 of 1/ }).waitFor();
    assert.equal(await o.page.getByRole('progressbar').count(), 1);
    await button(o, 'Changes').click();
    await o.page.getByRole('progressbar').getByText('Copying harbour-map to river-map').waitFor();
    await o.page.getByRole('status').getByText('harbour-map’s conversations copied to river-map').waitFor();
    assert.equal(await o.page.getByRole('progressbar').count(), 0);
    assert.deepEqual([await there(path.join(data(o, 'river-map'), 'memory')), (await fsp.readdir(data(o, 'river-map'))).filter((one) => one.endsWith('.jsonl')).length], [false, 1]);
    await o.page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await o.page.getByRole('status').getByText('Undone').waitFor();
    assert.equal(await there(data(o, 'river-map')), false);
  }],
  ['messages that lie on each other close as fast as they are pressed away', async (o) => {
    await openRunning(o);
    // Not while it is open, and what went wrong stays until someone closes it.
    const all = o.page.locator('.toasts .toast');
    for (const n of [1, 2, 3]) {
      await withTalk(o, 'Remove');
      await until(`message ${n}`, async () => (await all.count()) === n);
    }
    await o.page.waitForTimeout(400); // They rise from below.
    const { x, y, width, height } = (await all.last().getByRole('button', { name: 'Close' }).boundingBox())!;
    await o.page.mouse.move(x + width / 2, y + height / 2);
    for (const clickCount of [1, 2, 3]) {
      await o.page.mouse.down({ clickCount });
      await o.page.mouse.up({ clickCount });
      await until(`${3 - clickCount} left`, async () => (await all.count()) === 3 - clickCount);
    }
    // Pointing at a green dot, one is told what it means.
    const dot = nav(o, /^harbour-map/).locator('.dot');
    assert.equal(await dot.evaluate((one) => { const { left, top, width, height } = one.getBoundingClientRect(); return document.elementFromPoint(left + width / 2, top + height / 2)?.closest<HTMLElement>('[title]')?.title; }), 'Open in Claude Code now');
  }, { prepare: running(moorings(3)) }],
  ['backs up, loses everything, and restores', async (o) => {
    const file = path.join(o.root, 'all.sienna');
    await button(o, 'Back up everything').click();
    await o.page.locator('main label', { hasText: 'Your own instructions and settings' }).waitFor();
    await o.page.locator('main label', { hasText: 'Downloaded packages' }).waitFor(); // The one that is off comes once everything is counted.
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
    await button(o, 'Select all').click();
    await button(o, 'Select none').click();
    await button(o, 'Choose a project first').and(o.page.locator(':disabled')).waitFor();
    await button(o, 'Select all').click();
    await o.page.getByRole('checkbox', { name: /^night-bus/ }).uncheck({ force: true });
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
    await twice(o, button(o, 'Remove'), () => dialog.waitFor());
    await o.page.waitForTimeout(200);
    assert.ok(await dialog.isVisible(), 'the second press of a double click doesn’t close it either');
    await o.page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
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
    // The first project opens as soon as there is one.
    const memory = path.join(data(o, 'postcards'), 'memory');
    await fsp.mkdir(memory, { recursive: true });
    await fsp.writeFile(path.join(memory, 'stamps.md'), '---\nname: stamps\ndescription: Buy them in the village\n---\n\nThe kiosk by the pier.\n');
    await o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await heading(o, 'postcards').waitFor();
  }, { prepare: (sample) => fsp.rm(path.join(sample.configDir, 'projects'), { recursive: true }) }],
  ['a start that fails says why, and goes on when it can', async (o) => {
    await heading(o, 'tide-clock').waitFor();
    await o.app.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: all } = ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, method: string, args: unknown[]) => Promise<unknown>> };
      const answer = all.get('service')!;
      // Until the person says so: Sienna also tries again by itself, every few seconds.
      all.set('service', async (event, method, args) => (method !== 'scan' || args[0] ? answer(event, method, args) : { ok: false, error: 'The disk is asleep.' }));
    });
    await o.page.reload();
    await heading(o, /can’t read Claude Code’s files/).waitFor();
    await o.page.getByText('The disk is asleep.').waitFor();
    await button(o, 'Try again').click();
    await heading(o, 'tide-clock').waitFor();
    // From then on it notices what is new, as after any other start.
    await fsp.writeFile(path.join(data(o, 'postcards'), 'memory', 'stamps.md'), '---\nname: stamps\ndescription: Buy them in the village\n---\n\nThe kiosk by the pier.\n');
    await o.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await nav(o, /^postcards 4/).waitFor();
  }],
  ['a newer version is offered at the top, and explained where Sienna tells about itself', async (o) => {
    const top = o.page.getByRole('banner');
    const update = (now: object): Promise<void> => o.app.evaluate(({ BrowserWindow }, now) => BrowserWindow.getAllWindows()[0]?.webContents.send('event:update', now), now);
    const status = o.page.locator('.stands');
    await button(o, 'Sienna').click();
    await status.getByText('Sienna hasn’t looked for a new version since it was opened.').waitFor();
    await status.getByRole('button', { name: 'Look now' }).click();
    await status.getByText('Sienna couldn’t find out whether there is a new version.').waitFor(); // This one was never packaged.
    await status.getByRole('button', { name: 'Try again' }).waitFor();
    await update({ itself: true, state: 'loading', version: '9.8.7', percent: 43 });
    await status.getByText('Downloading version 9.8.7, 43% so far').waitFor();
    assert.equal(await status.getByRole('button').count() + (await top.locator('.update').count()), 0, 'nothing to do while it is downloaded');
    await update({ itself: true, state: 'ready', version: '9.8.7', percent: 100 });
    await status.getByText('Version 9.8.7 is ready. Sienna installs it when you close it.').waitFor();
    await o.page.getByRole('checkbox', { name: /^Keep Sienna up to date/ }).uncheck({ force: true });
    await status.getByText('Version 9.8.7 is ready.', { exact: true }).waitFor();
    assert.equal(JSON.parse(await fsp.readFile(path.join(o.root, 'app-data', 'preferences.json'), 'utf8')).checkForUpdates, false);
    await update({ itself: false, state: 'newer', version: '9.8.7' });
    await o.page.getByRole('checkbox', { name: /^Look for new versions/ }).waitFor();
    await status.getByRole('button', { name: 'Open the download page' }).waitFor();
    await o.app.evaluate(({ shell }) => void (shell.openExternal = (url) => Promise.resolve(void ((globalThis as { went?: string }).went = url))));
    await top.getByRole('button', { name: 'Version 9.8.7 is available' }).click();
    await until('the page with the new version opens', async () => (await o.app.evaluate(() => (globalThis as { went?: string }).went)) === 'https://github.com/olopad-com/sienna/releases/latest');
    await update({ itself: true, state: 'ready', version: '9.8.7' });
    const gone = o.app.waitForEvent('close');
    await top.getByRole('button', { name: 'Restart to update' }).click().catch(() => undefined); // It can be gone before the click is over.
    await gone;
  }],
  ['nothing sticks out in the smallest window', async (o) => {
    const fits = async (where: string): Promise<void> => {
      await o.page.waitForTimeout(120);
      const wide = await o.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main, main article, main footer, nav, section, header, search')].filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => `${one.tagName} ${one.scrollWidth} > ${one.clientWidth}`));
      assert.deepEqual(wide, [], where);
    };
    await fits('project');
    await button(o, 'Reconnect').click();
    await button(o, /^Move to/).waitFor();
    await fits('reconnect');
    await o.answer(LONG_NAME(o));
    await button(o, 'Choose another folder').click();
    await button(o, /^Move to customer-/).waitFor();
    await fits('a project with a long name');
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
  }, { width: 900, height: 620, prepare: (sample) => fsp.mkdir(LONG_NAME({ sample }), { recursive: true }).then(() => undefined) }],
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
    await button(o, /^Move to/).and(o.page.locator(':enabled')).waitFor(); // What will happen is known, and has its room above it.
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
  ['a window that is closed while files are being changed asks first, and tells how it went the next time', async (o) => {
    const file = path.join(o.root, 'big.sienna');
    const asked = o.page.getByRole('dialog', { name: 'Sienna isn’t finished yet' });
    const closeWindow = (): Promise<unknown> => o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => undefined);
    await button(o, 'Back up everything').click();
    await o.answer(file);
    await button(o, 'Save backup').click();
    await o.page.getByRole('progressbar').waitFor();
    for (const answer of ['Keep it open', 'Close the window']) {
      await closeWindow();
      await asked.getByText(/^Backing up everything\. If you close/).waitFor();
      assert.equal(await there(file), false, 'it is still busy');
      const mac = process.platform === 'darwin';
      const closed = answer === 'Close the window' && !mac ? o.app.waitForEvent('close') : null;
      await asked.getByRole('button', { name: answer }).click().catch((error) => { if (!closed) throw error; });
      if (answer === 'Keep it open') await asked.waitFor({ state: 'detached' });
      await closed;
      // On macOS an app stays when its window is closed. Quitting has to wait for the backup just the same.
      if (mac && answer === 'Close the window') await Promise.all([o.app.waitForEvent('close'), o.app.evaluate(({ app }) => app.quit()).catch(() => undefined)]);
    }
    assert.deepEqual([await there(file), await there(`${file}.part`)], [true, false]);
    await o.again();
    const told = o.page.getByRole('status').locator('.toast', { hasText: 'Backup saved and checked' });
    await told.getByRole('button', { name: 'Show', exact: true }).waitFor();
    await told.getByRole('button', { name: 'Close' }).click();
    await told.waitFor({ state: 'detached' });
    assert.equal(await there(path.join(o.root, 'app-data', 'ended.json')), false, 'it is told once');
  }, { prepare: muchToBackUp(60) }],
  ['restarting for an update asks first, too, while files are being changed', async (o) => {
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.send('event:update', { itself: true, state: 'ready', version: '9.8.7' }));
    await button(o, 'Back up everything').click();
    await o.answer(path.join(o.root, 'big.sienna'));
    await button(o, 'Save backup').click();
    await o.page.getByRole('progressbar').waitFor();
    await button(o, 'Restart to update').click();
    await o.page.getByRole('dialog', { name: 'Sienna isn’t finished yet' }).getByRole('button', { name: 'Keep it open' }).click();
    await heading(o, 'Backup saved and checked').waitFor();
    await button(o, 'Restart to update').waitFor();
  }, { prepare: muchToBackUp(60) }],
  ['what ends while the window asks whether to close is shown in it', async (o) => {
    await button(o, 'Back up everything').click();
    await o.answer(path.join(o.root, 'big.sienna'));
    await button(o, 'Save backup').click();
    await o.page.getByRole('progressbar').waitFor();
    await o.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    const asked = o.page.getByRole('dialog', { name: 'Sienna isn’t finished yet' });
    await asked.waitFor();
    await asked.waitFor({ state: 'detached' });
    await heading(o, 'Backup saved and checked').waitFor();
    assert.equal(await o.page.getByRole('status').locator('.toast').count(), 0, 'the page says it already');
  }, { prepare: muchToBackUp(24) }],
  ['opened again while it waits to quit, it stays, and says what still goes on', async (o) => {
    await button(o, 'Back up everything').click();
    await o.answer(path.join(o.root, 'big.sienna'));
    await button(o, 'Save backup').click();
    await o.page.getByRole('progressbar').waitFor();
    await o.app.evaluate(({ app }) => app.quit());
    const yes = button(o, 'Close the window');
    await yes.waitFor();
    // `activate` is a click in the Dock of macOS. Elsewhere nobody sends it, but it does the same.
    const [page] = await Promise.all([o.app.waitForEvent('window'), o.app.evaluate(async ({ app, Menu }) => {
      await new Promise<void>((done) => app.once('window-all-closed', done));
      app.emit('activate');
      app.on('before-quit', () => Menu.setApplicationMenu(null));
    }), yes.click().catch(() => undefined)]);
    await page.getByText('Finishing what you started before you closed the window').waitFor();
    await page.getByRole('status').getByText('Backup saved and checked').waitFor();
    assert.equal(await page.getByRole('progressbar').count(), 0);
    assert.ok(await o.app.evaluate(({ Menu }) => Menu.getApplicationMenu() !== null), 'nobody asked it to quit since');
    assert.ok(await o.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.some(({ submenu }) => submenu?.items.some(({ role }) => String(role) === 'close'))), 'Cmd+W, or Ctrl+W, closes the window');
  }, { prepare: muchToBackUp(60) }],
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
if (!queue.length) {
  failed++;
  console.log(`FAILED No scenario has “${wanted}” in its name`);
}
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
      await opened?.page.screenshot({ path: path.join('.impeccable', 'review', `failed-${name.replace(/\W+/g, '-').slice(0, 60)}.png`) }).catch(() => undefined);
    }
    await opened?.close().catch(() => undefined);
  }
};
await Promise.all(Array.from({ length: AT_ONCE }, worker));
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failed ? 1 : 0;
