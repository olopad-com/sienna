import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Browser } from '../src/core/browse.ts';
import { ageOf, clearing, DAY, keeping, ownRules, ruleFor, type Clearing } from '../src/core/expiry.ts';
import { ClaudeLibrary } from '../src/core/library.ts';
import { folderName, shortScratchpadName } from '../src/core/paths.ts';
import type { Conversation, Expiry, Temp } from '../src/core/types.ts';
import { expires, isSoon, rulesOf, savedRule, tempOf } from '../src/ui/words.ts';
import { bench, type Bench } from './help.ts';

const HOUR = 3_600_000;
const pad = '/tmp/claude-1000';
const rule = (rules: string, folder = pad): [number | null, boolean] => (({ age, boot }): [number | null, boolean] => [age && age / DAY, boot])(ruleFor(rules, folder));

test('what the usual systems do with /tmp', () => {
  // As their packages have it, with other lines around it.
  const around = `# /usr/lib/tmpfiles.d/x11.conf
D! /tmp/.X11-unix 1777 root root 10d
r! /tmp/.X[0-9]*-lock
x /tmp/systemd-private-%b-*
X /tmp/systemd-private-%b-*/tmp
x /tmp/podman-run-*
d /run/lock 0755 root root -
f+! %h/x 0644 root root - "a b"
`;
  assert.deepEqual(rule(`${around}q /tmp 1777 root root 10d\nq /var/tmp 1777 root root 30d`), [10, false], 'Ubuntu 26.04, Fedora, Arch');
  assert.deepEqual(rule(`${around}D /tmp 1777 root root 30d`), [30, true], 'Ubuntu 24.04');
  assert.deepEqual(rule(`${around}D /tmp 1777 root root -`), [null, true], 'Ubuntu 22.04, Debian 12');
  assert.deepEqual(rule(`${around}D! /tmp 1777 root root`), [null, true], 'NixOS, when it is asked to');
  assert.deepEqual(rule(around), [null, false]);
  assert.deepEqual(rule('q /tmp 1777 root root 10d', '/home/anna/tmp/claude-1000'), [null, false], 'somewhere else');
  assert.deepEqual(rule('v /tmp 1777 root root 10d', '/tmp'), [10, false]);
});

test('the rule that is nearest to the files counts', () => {
  const system = 'q /tmp 1777 root root 10d\n';
  assert.deepEqual(rule(`${system}x /tmp/claude-*`), [null, false], 'kept');
  assert.deepEqual(rule(`${system}d /tmp/claude-1000 0700 anna anna`), [null, false], 'a line of its own without an age keeps it, too');
  assert.deepEqual(rule(`${system}d "/tmp/claude-1000" 0700 anna anna 2d`), [2, false]);
  assert.deepEqual(rule(`${system}X /tmp/claude-1000`), [10, false], 'X keeps the folder, not what is in it');
  assert.deepEqual(rule(`${system}x /tmp/claude-1001\nx /tmp/claude\nx /tmp/claude-100`), [10, false], 'about another folder');
  assert.deepEqual(rule(`q /tmp 1777 root root 10d\nq /tmp 1777 root root 1d`), [10, false], 'the first line for a path wins');
  assert.deepEqual(rule(`${system}e /tmp - - - 3d`), [3, false], 'but this one comes on top, and the shorter time counts');
  assert.deepEqual(rule(`${system}x! /tmp/claude-1000`), [10, false], 'only at a start of the system');
  assert.deepEqual(rule(`${system}R! /tmp/claude-*`), [10, true]);
  // What a restart does was tried with systemd 255 and 259, which don't agree here. The older ones empty /tmp all the same.
  for (const line of ['x /tmp/claude-*', 'd /tmp/claude-1000 0700 - - -']) assert.deepEqual(rule(`D /tmp 1777 root root 10d\n${line}`), [null, true], line);
  assert.deepEqual(rule('D /tmp 1777 root root 10d\nx /tmp/claude-1000/-home-anna'), [10, true], 'what is kept in there keeps nothing else');
  assert.deepEqual(rule('q /tmp 1777 root root -\nD /tmp 1777 root root 30d'), [null, false], 'an earlier line for the same path replaces it');
  assert.deepEqual(rule('q /tmp 1777 root root 10d\nD /tmp 1777 root root 10d'), [10, true], 'but not when it asks for the same');
  assert.deepEqual(rule(`${system}e /tmp/claude-* - - - 30d\ne /tmp/claude-1000 - - - 3d`), [3, false], 'two patterns are two rules');
  assert.deepEqual(rule(`${system}x /tmp/claude-*\ne /tmp/claude-1000 - - - 3d`), [3, false]);
  assert.deepEqual(rule(`${system}x /tmp/claude-1000\ne /tmp/claude-1000 - - - 3d`), [null, false], 'the same path twice');
  for (const type of ['d', 'D', 'v', 'q', 'Q', 'C']) assert.deepEqual(rule(`${system}${type} /tmp/claude-* 0700 - - 30d`), [10, false], `a star is a star after ${type}`);
  assert.deepEqual(rule(`${system}z /tmp/claude-10?0 0700`), [null, false], 'any line for a folder takes it out of the rule above it');
  assert.deepEqual(rule(`${system}x /tmp/claude-[!2]*`), [null, false]);
  assert.deepEqual(rule(`${system}X /tmp/*\nx /tmp/claude-*`), [10, false], 'which of these goes first is a question of their order');
});

test('where it isn’t clear which rules count, the shortest time does', () => {
  const system = 'q /tmp 1777 root root 10d\n';
  // About something in there, or for the system to settle.
  for (const line of ['x /tmp/claude-1000/-home-anna', 'x /tmp/claude-1000/-home-*', 'x /tmp/*/scratch', 'x /tmp/claude-%U', 'e /tmp/claude-1000/* - - - 30d', 'x "/tmp/claude\\0551000"', 'x /%b', 'e /tmp/[[:graph:]]laude-1000 - - - 30d']) assert.deepEqual(rule(system + line), [10, false], line);
  for (const line of ['e /tmp/claude-1000/* - - - 1d', 'e /tmp/claude-*/*/*/scratchpad - - - 1d', 'e /tmp/[[:graph:]]laude-1000 - - - 1d', 'e "/tmp/claude\\0551000" - - - 1d', 'e /tmp/../tmp/claude-1000 - - - 1d']) assert.deepEqual(rule(system + line), [1, false], line);
  assert.deepEqual(rule(`${system}d /tmp/claude-1000 0700 - - 30d\nx /tmp/claude-1000/-home-anna`), [30, false], 'the rule above the nearest is no part of it');
  assert.deepEqual(rule('D /tmp 1777 root root -\nx /tmp/claude-1000/-home-anna'), [null, true]);
  // Names in braces are cleared, but not taken out of the rule above them.
  assert.deepEqual(rule(`${system}e /tmp/{claude-1000,scratch} - - - 1d`), [1, false]);
  for (const line of ['x /tmp/{claude-1000,scratch}', 'x /tmp/{claude-1000}', 'e /tmp/{claude-1000} - - - 30d', 'x /tmp/{a,b}', 'x /tmp/other-{a,b}\nd /tmp/{claude-1000,x} - - - 1d']) assert.deepEqual(rule(system + line), [10, false], line);
  // X goes by the time of a folder above, or by one of its own.
  for (const line of ['D /tmp 1777 root root -', 'q /tmp 1777 root root 10d', 'e /tmp - - - 10d']) assert.equal(rule(`${line}\nX /tmp/claude-1000 - - - 1d`)[0], 1, line);
  assert.deepEqual(rule(`${system}X /tmp/claude-1000 - - - 30d`), [10, false]);
  assert.deepEqual(rule(`${system}x /tmp/claude-1000\nX /tmp/claude-1000/-home-anna`), [10, false]);
  assert.deepEqual(rule('q /tmp 1777 root root 10d\nq /tmp 1777 root root 1d\nX /tmp/claude-1000'), [10, false], 'the second line for a path is none');
});

test('reads a line the way the system does', () => {
  const system = 'q /tmp 1777 root root 10d\n';
  assert.deepEqual(rule(`${system}x "/tmp/claude\\x2d1000"`), [null, false]);
  assert.deepEqual(rule(`${system}e /tmp/claude-[[:digit:]]* - - - 1d`), [1, false]);
  assert.deepEqual(rule(`${system}x /tmp/*`, '/tmp/.work/claude-1000'), [10, false], 'a star is not for hidden folders');
  for (const line of ['x /tmp/[', 'x /tmp/claude-[9-0]*', 'x /tmp/../tmp/claude-1000']) assert.deepEqual(rule(system + line), [10, false], line);
  for (const line of ['x /tmp/claude-[!9-0]*', 'x /tmp/./claude-1000', 'x //tmp//claude-1000/', 'x /tmp/claude-1000 "" ""', 'x /tmp/claude-1000 :0700', 'x /tmp/claude-1000 - - - - keep it', 'd /tmp/claude-1000 0700 1000 1000', 'x+- /tmp/claude-1000']) assert.deepEqual(rule(system + line), [null, false], line);
  // What it can’t read it skips, and says so in its log only.
  for (const line of ['x /tmp/claude-* # Claude Code', 'x /tmp/claude-1000 #keep', 'x /tmp/claude-1000 - # keep', 'x /tmp/claude-1000 30d', 'e /tmp/claude-1000 - - 30d', 'xx /tmp/claude-1000', 'y /tmp/claude-1000', 'e /tmp/claude-1000 - - - "3 fortnights"', 'x']) assert.deepEqual(rule(system + line), [10, false], line);
  // Only a blank or a tab divides words, whatever else looks like one.
  for (const line of ['x\u00a0/tmp/claude-1000', 'x /tmp/claude-1000\u00a0', 'x\u3000/tmp/claude-1000', '\ufeffx /tmp/claude-1000', 'e /tmp/claude-1000 - - - 30d\u00a0']) assert.deepEqual(rule(system + line), [10, false], JSON.stringify(line));
  assert.deepEqual(rule(`${system}x\t/tmp/claude-1000  -\t- - -\r`), [null, false]);
  const began = performance.now();
  assert.deepEqual(rule(`# saved by hand on 20241224153000123456-backup\n${system}`), [10, false]);
  assert.ok(performance.now() - began < 1000, 'a long number is read at once, too');
});

test('says when everything goes at the start of the system', () => {
  const system = 'q /tmp 1777 root root 10d\n';
  for (const line of ['R! /tmp/claude-1000/*', 'R! /tmp/claude-*/*', 'R! "/tmp/claude\\x2d1000"', 'R! /tmp/{claude-1000,scratch}', 'D! /tmp/claude-1000', 'R! /tmp/./claude-1000', 'D! /tmp/../tmp/claude-1000', 'R! /tmp/claude-1000/-*', 'R! /tmp/claude-1000/[!.]*', 'R! /tmp/claude-*/*/*/scratchpad', 'R! /tmp/claude-*/*/*/scratchpad/*']) assert.deepEqual(rule(system + line), [10, true], line);
  for (const line of ['R! /tmp/claude-1000/-home-anna', 'R! /tmp/{a,b}', 'D! /tmp/claude-1000/*', 'R! /tmp/claude-*/*/*/scratchpad/*.log', 'R! /tmp/claude-1000/*/*/*/*/*', 'R! /tmp/claude-1000 # all']) assert.deepEqual(rule(system + line), [10, false], `${line} doesn’t empty all of it`);
  // A dash and nothing at all are the same, so both of these count.
  for (const lines of ['q /tmp 1777 root root -\nD! /tmp 1777 root root', 'D! /tmp 1777 root root -\nq /tmp 1777 root root', 'x /tmp/claude-1000 - - - -\nR! /tmp/claude-1000', 'q /tmp 1777 root root ""\nD! /tmp 1777 root root -']) assert.deepEqual(rule(lines), [null, true], lines);
});

test('fills in what letters stand for in someone’s own rules', { skip: process.platform === 'win32' }, () => {
  const mine = `/tmp/claude-${process.getuid!()}`;
  for (const line of ['e /tmp/claude-%U - - - 2d', 'e %h/pads - - - 2d']) assert.deepEqual(rule(ownRules(line), line.includes('%h') ? path.join(os.homedir(), 'pads') : mine), [2, false], line);
  assert.deepEqual(rule(ownRules('R! /tmp/claude-%U'), mine), [null, true]);
  assert.equal(ownRules('x /tmp/100%%u/%b'), 'x /tmp/100%%u/%b', 'and leaves the rest as it is');
});

test('reads an age', () => {
  const days = (text: string): number | null | undefined => ((age) => age && age / DAY)(ageOf(text));
  assert.deepEqual(['10d', '1w 2d', '1w2d', '~10d', '12h', '2 weeks', '1440min', '86400', '1.5d', '.5d', '1M', '2 months', '1y', '-', '', 'infinity', '0', ' 1w  2 days '].map(days), [10, 9, 9, 10, 0.5, 14, 1, 1, 1.5, 0.5, 30.4375, 60.875, 365.25, null, null, null, 0, 9]);
  assert.deepEqual(['ten days', '3 fortnights', '10D', '-1d', '1w,2d', '~', 'q:1d', '300.s', '1.5.5d', '10d\u00a0'].map(days), Array(10).fill(undefined), 'as the system does');
  assert.deepEqual(['m:10d', 'mM:10d', '~a:1d', 'a:infinity'].map(days), [0, 0, 0, null], 'by some of its dates only, a file can go at any time');
});

test('asks this system', async () => {
  const { after, known, restart } = await clearing(process.platform === 'darwin' ? '/private/tmp/claude-501' : process.platform === 'win32' ? path.join(fs.realpathSync.native(os.tmpdir()), 'claude') : '/tmp/claude-1000');
  assert.ok(after === null ? typeof known === 'boolean' : known && after >= 0 && after % 1000 === 0);
  if (process.platform === 'darwin') assert.deepEqual([after, restart], [4 * DAY, true]);
  if (process.platform === 'win32') assert.deepEqual([after, known, restart], [null, false, false]);
  // Kept somewhere else, nothing of the system gets at them.
  assert.deepEqual(await clearing(process.platform === 'win32' ? 'C:\\pads\\claude' : '/home/anna/pads/claude-1000'), { after: null, known: true, restart: false });
});

test('how long Claude Code keeps a conversation, by everyone’s settings', async (t) => {
  const b = await bench(t);
  const [config, folder, other, managed] = [path.join(b.root, 'config'), path.join(b.root, 'a'), path.join(b.root, 'b'), path.join(b.root, 'managed')];
  const put = async (file: string, settings: unknown): Promise<void> => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, typeof settings === 'string' ? settings : JSON.stringify(settings));
  };
  const look = async (): Promise<unknown[]> => (({ days, desktop, by, paused }) => [days, desktop, by && path.basename(by), paused && path.basename(paused)])(await keeping(config, [folder, other], managed));
  const user = path.join(config, 'settings.json');
  assert.deepEqual(await look(), [30, null, null, null], 'without any settings');
  await put(user, { cleanupPeriodDays: 365 });
  assert.deepEqual(await look(), [365, null, null, null]);
  await put(path.join(folder, '.claude', 'settings.json'), { cleanupPeriodDays: 5 });
  assert.deepEqual(await look(), [5, null, 'a', null], 'a session started there cleans up everywhere');
  await put(path.join(folder, '.claude', 'settings.local.json'), { cleanupPeriodDays: 400 });
  assert.deepEqual(await look(), [365, null, null, null], 'the local settings go first');
  await put(path.join(folder, '.claude', 'settings.local.json'), '{ oh');
  assert.deepEqual(await look(), [365, null, null, null], 'one started there deletes nothing');
  for (const one of [other, folder]) await put(path.join(one, '.claude', 'settings.local.json'), { cleanupPeriodDays: 7 });
  for (let i = 0; i < 20; i++) assert.deepEqual(await look(), [7, null, 'a', null], 'always the same of two');
  for (const one of [other, folder]) await put(path.join(one, '.claude', 'settings.local.json'), {});
  await put(path.join(folder, '.claude', 'settings.json'), {});
  await put(user, { cleanupPeriodDays: 20, desktopSessionCleanupPeriodDays: 60 });
  assert.deepEqual(await look(), [20, 60, null, null]);
  await put(user, { desktopSessionCleanupPeriodDays: 10 });
  assert.deepEqual(await look(), [30, 30, null, null], 'both periods have to be over');
  for (const wrong of ['0', '-1', '5.5', '"5"', 'null']) {
    await put(user, `{ "cleanupPeriodDays": ${wrong} }`);
    assert.deepEqual(await look(), [null, null, null, 'settings.json'], wrong);
  }
  await put(user, '{ "cleanupPeriodDays": 30, }');
  assert.deepEqual(await look(), [null, null, null, 'settings.json']);
  await put(path.join(managed, 'managed-settings.json'), { cleanupPeriodDays: 90 });
  assert.deepEqual(await look(), [90, 90, null, null], 'an organisation has the last word');
  await put(path.join(managed, 'managed-settings.d', '10-short.json'), { cleanupPeriodDays: 7 });
  assert.deepEqual(await look(), [7, 7, null, null]);
});

/** The sample library on a system that behaves as told. */
async function on(b: Bench, system: Clearing): Promise<{ library: ClaudeLibrary; browser: Browser; talk: Conversation; look: () => Promise<Expiry> }> {
  await fsp.writeFile(path.join(b.configDir, 'settings.json'), '{}');
  const library = new ClaudeLibrary({ ...b.library.at, managedDir: path.join(b.root, 'none') }, () => Promise.resolve(system));
  const look = async (): Promise<Expiry> => {
    library.forget();
    const { expiry } = await library.scan();
    for (const one of library.projects) await library.files(one.id);
    return expiry;
  };
  await look();
  return { library, browser: new Browser(library), talk: library.conversations(folderName(b.code('tide-clock'))).find((one) => one.title === 'Fix the spring tide drift')!, look };
}

test('a file goes with its conversation, or when the system clears away what was left alone', async (t) => {
  const b = await bench(t);
  const { library, browser, talk, look } = await on(b, { after: 10 * DAY, known: true, restart: true });
  const { projectId, sessionId } = talk;
  const at = { projectId, sessionId, area: 'scratchpad', folder: '' } as const;
  const talkOver = async (days: number): Promise<void> => {
    const last = (Date.now() - days * DAY) / 1000;
    await fsp.utimes(talk.path, last, last);
    await look();
  };
  const near = (goes: number | null | undefined, days: number, why?: string): void => assert.ok(goes != null && Math.abs(goes - (Date.now() + days * DAY)) < 2 * HOUR, `${why ?? ''} ${goes === null ? 'no date' : ((goes ?? 0) - Date.now()) / DAY}`);
  const file = async (area: 'scratchpad' | 'output' | 'results' = 'scratchpad'): Promise<number | null> => (await browser.below({ ...at, area }, 'all')).files.at(-1)!.goes;

  const [answer] = (await browser.below({ ...at, area: 'results' }, 'all')).files;
  const answered = (days: number): Promise<void> => fsp.utimes(answer!.path, (Date.now() - days * DAY) / 1000, (Date.now() - days * DAY) / 1000);
  await answered(1);
  await talkOver(1);
  near(library.conversation(projectId, sessionId).goes, 29);
  near(await file(), 10, 'however old its date is, it came here just now');
  await talkOver(25);
  near(await file(), 5, 'with the conversation');
  near(await file('output'), 5);
  near((await browser.folder({ ...at, sessionId: null })).folders.find((one) => one.place.sessionId === sessionId)?.goes, 5, 'the first of them');
  near((await browser.folder(at)).files[0]?.goes, 5);
  // Many files are not asked one by one.
  await talkOver(1);
  const all = await library.files(projectId);
  all.at(-1)!.used = Date.now() - 8 * DAY;
  assert.ok(all.length > 10 && library.firstToGo(projectId).length < 5);
  near(library.firstOf(library.firstToGo(projectId)), 2);
  assert.equal(library.firstOf(library.firstToGo(projectId)), library.firstOf(all));
  await talkOver(25);
  near(browser.file({ projectId, sessionId, area: 'scratchpad', file: 'notes-for-marta.md' }).goes, 5);
  assert.ok(!('used' in browser.file({ projectId, sessionId, area: 'scratchpad', file: 'notes-for-marta.md' })), 'or a page would be told of every look at the file');
  await talkOver(31);
  assert.ok((await file())! < Date.now(), 'any time now');

  // Long answers also go by their own date.
  await answered(28);
  await talkOver(1);
  near(await file('results'), 2);

  // Without its conversation, only the system deletes a scratchpad.
  await fsp.rm(talk.path);
  await look();
  near(await file(), 10);
});

test('says nothing where nothing is known', async (t) => {
  const b = await bench(t);
  const { library, browser, talk, look } = await on(b, { after: null, known: false, restart: false });
  const { projectId, sessionId } = talk;
  const place = { projectId, sessionId, area: 'scratchpad', folder: '' } as const;
  const goes = async (): Promise<(number | null)[]> => [...new Set((await browser.below(place, 'all')).files.filter((one) => one.area !== 'results').map((one) => one.goes))];
  assert.deepEqual(await goes(), [Math.floor(talk.goes! / HOUR) * HOUR], 'all of them with the conversation');

  // The desktop app keeps its own, unless it is told otherwise.
  const text = await fsp.readFile(talk.path, 'utf8');
  await fsp.writeFile(talk.path, `${text}${JSON.stringify({ type: 'user', uuid: 'x', timestamp: '2026-03-14T10:00:00Z', entrypoint: 'claude-desktop-3p', message: { role: 'user', content: 'Go on' } })}\n`);
  await look();
  assert.deepEqual([library.conversation(projectId, sessionId).goes, ...(await goes())], [null, null]);
  await library.index(projectId, sessionId);
  await look();
  assert.equal(library.conversation(projectId, sessionId).goes, null, 'also once it has been read');
  await fsp.writeFile(path.join(b.configDir, 'settings.json'), '{ "cleanupPeriodDays": 3, "desktopSessionCleanupPeriodDays": 50 }');
  assert.deepEqual((({ days, desktop }) => [days, desktop])(await look()), [3, 50]);
  assert.equal(library.conversation(projectId, sessionId).goes, fs.statSync(talk.path).mtimeMs + 50 * DAY);

  await fsp.writeFile(path.join(b.configDir, 'settings.json'), '{ "cleanupPeriodDays": 0 }');
  const root = library.at.tempRoots[0]!;
  assert.deepEqual(await look(), { days: null, by: null, paused: path.join(b.configDir, 'settings.json'), temp: [{ root, unused: null, known: false, restart: false }] });
  assert.deepEqual([...new Set(library.conversations().map((one) => one.goes)), ...(await goes())], [null, null]);
});

test('each temp folder has its own rules', async (t) => {
  const b = await bench(t);
  const { talk } = await on(b, { after: null, known: true, restart: false });
  const [here, there] = [b.library.at.tempRoots[0]!, path.join(b.root, 'pads', 'claude-1000')];
  const pads = path.join(there, talk.projectId, talk.sessionId, 'scratchpad');
  await fsp.mkdir(pads, { recursive: true });
  await fsp.writeFile(path.join(pads, 'plan.txt'), 'plan');
  await fsp.utimes(talk.path, new Date(), new Date());
  const library = new ClaudeLibrary({ ...b.library.at, tempRoots: [there, here], managedDir: path.join(b.root, 'none') }, (root) => Promise.resolve({ after: root === here ? 2 * DAY : null, known: true, restart: root === here }));
  const { expiry } = await library.scan();
  assert.deepEqual(expiry.temp, [{ root: there, unused: null, known: true, restart: false }, { root: here, unused: 2, known: true, restart: true }]);
  const goes = new Map(library.dated(await library.files(talk.projectId)).filter((one) => one.area === 'scratchpad' && one.sessionId === talk.sessionId).map((one) => [tempOf(expiry.temp, one.path)[0]?.root, one.goes]));
  const inDays = (root: string): number => Math.round((goes.get(root)! - Date.now()) / DAY);
  assert.deepEqual([inDays(there), inDays(here)], [30, 2], 'with the conversation, and when the system clears it');
});

test('a scratchpad filed under another project goes with the last conversation of its number', async (t) => {
  const b = await bench(t);
  const { browser, talk, look } = await on(b, { after: null, known: true, restart: false });
  const elsewhere = folderName(b.code('harbour-map'));
  const pads = path.join(b.library.at.tempRoots[0]!, elsewhere, talk.sessionId, 'scratchpad');
  await fsp.mkdir(pads, { recursive: true });
  await fsp.writeFile(path.join(pads, 'plan.txt'), 'plan');
  await look();
  const goes = (projectId: string, file: string): number | null => browser.file({ projectId, sessionId: talk.sessionId, area: 'scratchpad', file }).goes;
  assert.equal(goes(elsewhere, 'plan.txt'), Math.floor(talk.goes! / HOUR) * HOUR);

  // Where Claude Code keeps the scratchpads of all projects side by side, it belongs to both conversations of that number.
  const short = path.join(b.library.at.tempRoots[0]!, 's', shortScratchpadName(talk.sessionId), 'scratchpad');
  await fsp.mkdir(short, { recursive: true });
  await fsp.writeFile(path.join(short, 'both.txt'), 'both');
  const newer = path.join(b.library.projectFolder(elsewhere), `${talk.sessionId}.jsonl`);
  await fsp.copyFile(talk.path, newer);
  await fsp.utimes(newer, new Date(talk.modified + 5 * DAY), new Date(talk.modified + 5 * DAY));
  await look();
  const [first, last] = [talk.goes!, talk.goes! + 5 * DAY].map((one) => Math.floor(one / HOUR) * HOUR);
  assert.deepEqual([goes(talk.projectId, 'both.txt'), goes(elsewhere, 'both.txt'), goes(elsewhere, 'plan.txt')], [last, last, last]);
  assert.equal(browser.file({ ...(await browser.below({ projectId: talk.projectId, sessionId: talk.sessionId, area: 'scratchpad', folder: '' }, 'all')).files.find((one) => !one.path.startsWith(path.join(b.library.at.tempRoots[0]!, 's')))! }).goes, first);
});

test('a period counts wherever Claude Code was started, and one that is meant as never is never', async (t) => {
  const b = await bench(t);
  const { talk, library, look } = await on(b, { after: null, known: true, restart: false });
  const [config, folder] = [JSON.parse(await fsp.readFile(b.library.at.configFile, 'utf8')) as { projects: Record<string, object> }, b.code('nothing-kept')];
  config.projects[folder] = {};
  await fsp.writeFile(b.library.at.configFile, JSON.stringify(config));
  await fsp.mkdir(path.join(folder, '.claude'), { recursive: true });
  await fsp.writeFile(path.join(folder, '.claude', 'settings.json'), '{ "cleanupPeriodDays": 5 }');
  assert.deepEqual((({ days, by }) => [days, by])(await look()), [5, folder]);
  await fsp.rm(folder, { recursive: true });
  await fsp.writeFile(path.join(b.configDir, 'settings.json'), '{ "cleanupPeriodDays": 999999999 }');
  await look();
  assert.equal(library.conversation(talk.projectId, talk.sessionId).goes, null);
  assert.deepEqual([...new Set(library.dated(await library.files(talk.projectId)).map((one) => one.goes))], [null]);
});

test('says it in the words of a person', () => {
  const now = new Date(2026, 11, 24, 15).getTime();
  assert.deepEqual([-1, 3, 12, 60, 14 * 24, 79 * 24, 300 * 24].map((hours) => expires(now + hours * HOUR, now)), ['any time now', 'from today', 'from tomorrow', 'from 27 Dec', 'from 7 Jan', 'from 13 Mar 2027', 'from 20 Oct 2027']);
  assert.deepEqual([null, now - DAY, now + 12 * HOUR, now + 40 * HOUR].map((goes) => isSoon(goes, now)), [false, true, true, false]);
  const usual: Temp = { root: '/tmp/claude-1000', unused: null, known: true, restart: false };
  const say = (temp: Partial<Temp>[], over: Partial<Expiry> = {}): string => rulesOf({ days: 30, by: null, paused: null, temp: temp.map((one) => ({ ...usual, ...one })), ...over }, (id) => id, (file) => file);
  assert.equal(say([{}]), 'Claude Code deletes a conversation and its files 30 days after it was last used.');
  assert.equal(say([{ unused: 10, restart: true }], { days: 1, by: 'tides' }), 'Restarting the computer deletes all scratchpads. The system deletes files that nothing has read or changed for 10 days. Claude Code deletes a conversation and its files 1 day after it was last used, because of the settings of tides.');
  assert.match(say([{ unused: 0.5 }]), /for 12 hours\. /);
  assert.match(say([{ unused: 10.5 }]), /for 10 days\. /, 'not longer than it is');
  assert.match(say([{ unused: 0 }]), /^The system deletes the files in its temp folder every day\. /);
  assert.equal(say([{ known: false }], { days: null, paused: '~/x.json' }), 'The system can clear its temp folder, too, and doesn’t say when. Claude Code deletes nothing by itself at the moment, because it can’t make sense of ~/x.json.');
  // Two temp folders are only told apart where it makes a difference.
  assert.match(say([{ root: '/a/claude-1000', restart: true }, { restart: true }]), /^Restarting the computer deletes all scratchpads\. Claude Code/);
  assert.match(say([{ root: '~/pads/claude-1000' }, { restart: true, unused: 10 }]), /^Restarting the computer deletes all scratchpads in \/tmp\/claude-1000\. The system deletes files in \/tmp\/claude-1000 that nothing has read or changed for 10 days\. Claude Code/);
  assert.match(say([{ root: '~/pads/claude-1000' }, { known: false }]), /^The system can clear \/tmp\/claude-1000, too, and doesn’t say when\. Claude Code/);
  assert.match(say([{}], { desktop: null }), / after it was last used\. Those of its desktop app stay\.$/);
  assert.match(say([{}], { desktop: 60 }), / Those of its desktop app go after 60 days\.$/);
  // What Claude Code saved beside a conversation is in no temp folder, and has a date of its own.
  assert.equal(savedRule({ days: 5, by: 'tides', paused: null, temp: [usual] }, (id) => id), 'Claude Code deletes a saved result 5 days after it was written, or earlier with its conversation, because of the settings of tides.');
  assert.deepEqual(['/tmp/claude-1000/a/b.txt', '/tmp/claude-10000/a/b.txt', '/home/anna/.claude/projects/a/b.txt'].map((file) => tempOf([usual], file).length), [1, 0, 0]);
});
