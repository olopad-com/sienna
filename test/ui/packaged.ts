/**
 * Starts a packaged Sienna, the file people download, and checks that it reads a library.
 *
 *   npx tsx test/ui/packaged.ts release/Sienna-1.0.0-linux-x86_64.AppImage
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { makeSample } from '../../scripts/sample-library.ts';

const binary = path.resolve(process.argv[2] ?? '');
const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-packaged-')));
const sample = await makeSample(path.join(root, 'sample'));
const data = path.join(root, 'app-data');
await fsp.mkdir(data);
// As in open.ts: SIENNA_SCREEN=1024x681 shows what the small screen of another computer does.
const [width, height] = process.env.SIENNA_SCREEN?.split('x').map(Number) ?? [];
if (width && height) await fsp.writeFile(path.join(data, 'window.json'), JSON.stringify({ width, height }));
const { ELECTRON_RUN_AS_NODE: _, ...inherited } = process.env;
const child = spawn(binary, ['--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=2600,1500'] : [])], { env: { ...inherited, ...sample.env, SIENNA_DATA: data }, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe'] });
let said = '';
let over = '';
child.stderr.on('data', (chunk: Buffer) => (said += chunk.toString()));
child.once('error', (error) => (over = error.message)); // No such file, or not allowed to start it.
// By a signal when macOS doesn't accept the signature.
const ended = new Promise<void>((resolve) => child.once('exit', (code, signal) => resolve(void (over = `it ended with ${signal ?? code}`))));
let page: Page | undefined;
try {
  const started = Date.now();
  let address: string | undefined;
  const known = async (): Promise<string | undefined> => {
    // Windows programs often say nothing, but Chromium also writes the port down.
    const [port, where] = (await fsp.readFile(path.join(data, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n');
    return /DevTools listening on (ws:\S+)/.exec(said)?.[1] ?? (port && where ? `ws://127.0.0.1:${port}${where}` : undefined);
  };
  while (!(address = await known())) {
    // The first start is the slowest: the system looks through everything in a program it doesn't know.
    if (over || Date.now() - started > 120_000) throw new Error(`It did not start: ${over || 'nothing for two minutes'}. ${said.slice(0, 1500)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const browser = await chromium.connectOverCDP(address);
  page = browser.contexts()[0]!.pages()[0] ?? (await browser.contexts()[0]!.waitForEvent('page'));
  page.setDefaultTimeout(30_000);
  await page.getByRole('heading', { name: 'tide-clock', level: 1 }).waitFor();
  await page.getByLabel('Search', { exact: true }).fill('harbour office');
  await page.getByText(/^[78] results in 2 projects/).waitFor(); // The last one is a file, and those are counted a moment later.
  await page.getByRole('button', { name: 'Sienna', exact: true }).click();
  const title = await page.locator('main h1').textContent();
  assert.match(title ?? '', /^Sienna \d/);
  console.log(`ok     ${path.basename(binary)}: ${title}, started and searched in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} catch (error) {
  console.log(`FAILED ${path.basename(binary)}: ${(error as Error).message}`);
  await page?.screenshot({ path: path.join('.impeccable', 'review', 'failed-packaged.png') }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  if (child.pid && !over) {
    process.kill(process.platform === 'win32' ? child.pid : -child.pid);
    await ended;
  }
  // Windows lets go of the files only when the last of its processes is gone. What stays behind says nothing about the program.
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((error: Error) => console.log(`Left behind: ${error.message}`));
}
