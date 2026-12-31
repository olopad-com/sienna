/**
 * Packages Sienna twice, the second time as a newer version, and lets the older one update itself: an AppImage on Linux, an installed Sienna on
 * Windows. The newer one comes from this computer, in the way GitHub hands out files.
 *
 *   npm run build && npm run test:update
 *
 * On Windows it installs and removes Sienna for the person who runs it, so there it only runs where nobody lives.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build } from 'electron-builder';
import { makeSample } from '../../scripts/sample-library.ts';
import { listensAt, reach, start, type Started } from './start.ts';

const windows = process.platform === 'win32';
if (process.platform === 'darwin') throw new Error('On macOS Sienna does not replace itself.');
if (windows && !process.env.CI) throw new Error('This would replace the Sienna that is installed here.');

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, holds: () => unknown, ms = 90_000): Promise<void> {
  for (const end = Date.now() + ms; !(await holds()); await wait(100)) if (Date.now() > end) throw new Error(`Not within ${ms / 1000} s: ${what}`);
}

/* Two versions. */

const packed = path.resolve('release', 'update-test');
const { version } = JSON.parse(await fsp.readFile('package.json', 'utf8')) as { version: string };
const newer = '99.0.0';
const asked: { url: string; agent: string; id: string; sent: number }[] = [];
const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '', 'http://here').pathname;
  const one = { url, agent: String(request.headers['user-agent']), id: String(request.headers['x-user-staging-id'] ?? ''), sent: 0 };
  asked.push(one);
  // What was released before is still there: from it Sienna learns what it has already. Its own latest.yml is not.
  const file = ['newer', 'older'].map((folder) => path.join(packed, folder, path.basename(url))).find((one) => fs.existsSync(one)) ?? '';
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
  if (size === undefined) return void response.writeHead(404).end();
  // One range at a time, as GitHub has it.
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '') ?? [];
  const range = from && to ? { start: Number(from), end: Number(to) } : { start: 0, end: size - 1 };
  one.sent = range.end - range.start + 1;
  response.writeHead(from ? 206 : 200, { 'content-length': one.sent, 'accept-ranges': 'bytes', ...(from ? { 'content-range': `bytes ${range.start}-${range.end}/${size}` } : {}) });
  fs.createReadStream(file, range).on('error', () => response.destroy()).pipe(response);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

await fsp.rm(packed, { recursive: true, force: true });
for (const [folder, as] of [['older', version], ['newer', newer]] as const) {
  await build({
    [windows ? 'win' : 'linux']: [windows ? 'nsis' : 'AppImage'], [process.arch]: true, publish: 'never',
    // On top of electron-builder.yml. A list takes the place of what is there; anything else would be mixed with it.
    config: {
      extraMetadata: { version: as }, directories: { output: path.join(packed, folder) },
      publish: [{ provider: 'generic', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, useMultipleRangeRequest: false }],
    },
  });
}
const made = async (folder: string): Promise<string> => path.join(packed, folder, (await fsp.readdir(path.join(packed, folder))).find((name) => name.endsWith(windows ? '.exe' : '.AppImage')) ?? '');
const [older, latest] = [await made('older'), await made('newer')];

/* What a person does. */

const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-update-')));
const sample = await makeSample(path.join(root, 'sample'));
const installed = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'sienna');
let sienna: Started | undefined;

/** Fresh files, and the older version under this name. */
async function fresh(name: string, preferences = {}): Promise<{ binary: string; data: string; env: Record<string, string | undefined> }> {
  const home = path.join(root, name);
  const data = path.join(home, 'data');
  await fsp.mkdir(data, { recursive: true });
  await fsp.writeFile(path.join(data, 'preferences.json'), JSON.stringify(preferences));
  asked.length = 0;
  const env = { ...sample.env, XDG_CACHE_HOME: path.join(home, 'cache') };
  if (windows) {
    // Windows lets only one installer of Sienna run at a time.
    const since = Date.now();
    if (runs('Sienna-Setup')) console.log('       the installer before is still there');
    await until('the installer before is done', () => !runs('Sienna-Setup') && !runs('Sienna.exe'));
    if (Date.now() - since > 1000) console.log(`       gone after ${((Date.now() - since) / 1000).toFixed(1)} s`);
    execFileSync(older, ['/S']);
    await until('it is installed', () => fs.existsSync(path.join(installed, 'Sienna.exe')));
    return { binary: path.join(installed, 'Sienna.exe'), data, env };
  }
  const binary = path.join(home, name);
  await fsp.copyFile(older, binary);
  return { binary, data, env };
}
const titleOf = async ({ page }: Pick<Started, 'page'>): Promise<string> => {
  if (!(await page.locator('.stands').isVisible())) await page.getByRole('button', { name: 'Sienna', exact: true }).click();
  return (await page.locator('main h1').textContent()) ?? '';
};
const same = async (a: string, b: string): Promise<boolean> => (await fsp.readFile(a)).equals(await fsp.readFile(b));
/** Whether a program runs whose name begins like this. */
const runs = (name: string): boolean => execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).includes(`"${name}`);
/** Nothing while it is being replaced. */
const versionInstalled = (): string => {
  try {
    return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${path.join(installed, 'Sienna.exe')}').VersionInfo.ProductVersion`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};

const steps: [string, () => Promise<void>][] = [
  ['the button at the top brings the new version, and opens it', async () => {
    const { binary, data, env } = await fresh(path.basename(older));
    sienna = await start(binary, data, env);
    assert.equal(await titleOf(sienna), `Sienna ${version}`);
    await sienna.page.getByText(`Version ${newer} is ready. Sienna installs it when you close it.`).waitFor({ timeout: 90_000 });
    assert.deepEqual([...new Set(asked.map(({ id }) => id))].filter((id) => id !== 'none' && id !== ''), [], 'nothing tells one computer from another');
    assert.equal(fs.existsSync(path.join(data, '.updaterId')), false);
    const full = (await fsp.stat(latest)).size;
    const sent = asked.reduce((sum, one) => sum + one.sent, 0);
    console.log(`       ${asked.length} requests, ${(sent / 1e6).toFixed(1)} of ${(full / 1e6).toFixed(1)} MB downloaded`);
    assert.ok(sent < full / 2, 'only what changed is downloaded');
    const before = await listensAt(data);
    const clicked = Date.now();
    await sienna.page.getByRole('button', { name: 'Restart to update' }).click().catch(() => undefined); // It can be gone before the click is over.
    assert.equal(await sienna.ended, 'it ended with 0');
    if (windows) {
      await until('the new version is installed', () => versionInstalled().startsWith(newer));
      await until('it is opened again', () => runs('Sienna.exe'));
      console.log(`       opened again ${((Date.now() - clicked) / 1000).toFixed(1)} s after the click`);
      execFileSync('taskkill', ['/F', '/IM', 'Sienna.exe']);
      return;
    }
    await until('it is opened again', async () => ![undefined, before].includes(await listensAt(data)));
    const again = await reach((await listensAt(data)) as string);
    assert.equal(await titleOf(again), `Sienna ${newer}`);
    await again.page.getByText('This is the latest version.').waitFor();
    assert.deepEqual((await fsp.readdir(path.dirname(binary))).filter((name) => name.includes('AppImage')), [path.basename(latest)], 'the old file is gone, and the name says what it is');
    assert.ok(await same(path.join(path.dirname(binary), path.basename(latest)), latest));
    await again.page.evaluate(() => window.close()).catch(() => undefined);
  }],
  ['closing the window is enough', async () => {
    const { binary, data, env } = await fresh('Sienna.AppImage');
    sienna = await start(binary, data, env);
    await sienna.page.getByRole('button', { name: 'Restart to update' }).waitFor({ timeout: 90_000 });
    await sienna.page.evaluate(() => window.close()).catch(() => undefined);
    assert.equal(await sienna.ended, 'it ended with 0');
    if (windows) return until('the new version is installed', () => versionInstalled().startsWith(newer));
    assert.ok(await same(binary, latest), 'it has its place before the end, under the name the person gave it');
    sienna = await start(binary, data, env);
    assert.equal(await titleOf(sienna), `Sienna ${newer}`);
  }],
  ['whoever does not want it is left alone, until they ask', async () => {
    const { binary, data, env } = await fresh('Quiet.AppImage', { checkForUpdates: false });
    sienna = await start(binary, data, env);
    await titleOf(sienna);
    await wait(6000);
    assert.equal(asked.length, 0, 'nothing is asked');
    await sienna.page.getByRole('button', { name: 'Look now' }).click();
    await sienna.page.getByText(`Version ${newer} is ready.`, { exact: true }).waitFor({ timeout: 90_000 });
    await sienna.page.evaluate(() => window.close()).catch(() => undefined);
    await sienna.ended;
    await wait(1000);
    assert.ok(windows ? versionInstalled().startsWith(version) : await same(binary, older), 'and nothing is replaced behind their back');
  }],
];
if (!windows) steps.push(['a version that can’t be put in place leaves the old one, and that is opened again', async () => {
  const { binary, data, env } = await fresh('Locked.AppImage');
  const folder = path.dirname(binary);
  sienna = await start(binary, data, env);
  const button = sienna.page.getByRole('button', { name: 'Restart to update' });
  await button.waitFor({ timeout: 90_000 });
  const before = await listensAt(data);
  await fsp.chmod(folder, 0o555);
  try {
    await button.click().catch(() => undefined);
    await sienna.ended;
    await until('it is opened again', async () => ![undefined, before].includes(await listensAt(data)), 20_000);
  } catch (error) {
    await fsp.chmod(folder, 0o755);
    throw error;
  }
  const again = await reach((await listensAt(data)) as string);
  assert.equal(await titleOf(again), `Sienna ${version}`);
  await again.page.getByText(`Version ${newer} is available.`).waitFor(); // In this folder it can't do it, and now it knows.
  await again.page.evaluate(() => window.close()).catch(() => undefined);
  await fsp.chmod(folder, 0o755);
  assert.ok(await same(binary, older));
}], ['a file that belongs to another AppImage is never touched', async () => {
  const { binary, data, env } = await fresh('Other.AppImage');
  // As when Sienna was unpacked, or installed as .deb, and is started from the terminal of an editor that is an AppImage.
  const folder = path.join(packed, 'older', process.arch === 'arm64' ? 'linux-arm64-unpacked' : 'linux-unpacked');
  // Unpacked by hand, it has no sandbox where the system wants an administrator to allow that. An AppImage sees to it by itself.
  sienna = await start(path.join(folder, 'sienna'), data, { ...env, APPIMAGE: binary, APPDIR: path.dirname(binary) }, ['--no-sandbox']);
  await titleOf(sienna);
  await sienna.page.getByText(`Version ${newer} is available.`).waitFor();
  await sienna.page.evaluate(() => window.close()).catch(() => undefined);
  await sienna.ended;
  assert.ok(await same(binary, older));
}]);

for (const [name, run] of steps) {
  const began = Date.now();
  await run().then(
    () => console.log(`ok     ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`),
    async (error: Error) => {
      console.log(`FAILED ${name}\n       ${error.message}`);
      await sienna?.page.screenshot({ path: path.join('.impeccable', 'review', 'failed-update.png') }).catch(() => undefined);
      for (const at of await fsp.readdir(root)) console.log(await fsp.readFile(path.join(root, at, 'data', 'updates.log'), 'utf8').catch(() => ''));
      process.exitCode = 1;
    },
  );
  await sienna?.stop();
}
server.close();
await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((error: Error) => console.log(`Left behind: ${error.message}`));
await fsp.rm(packed, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit();
