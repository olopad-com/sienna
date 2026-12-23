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
import { chromium } from 'playwright-core';
import { makeSample } from '../../scripts/sample-library.ts';

const binary = path.resolve(process.argv[2] ?? '');
const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-packaged-')));
const sample = await makeSample(path.join(root, 'sample'));
const data = path.join(root, 'app-data');
await fsp.mkdir(data);
const { ELECTRON_RUN_AS_NODE: _, ...inherited } = process.env;
const child = spawn(binary, ['--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : [])], { env: { ...inherited, ...sample.env, SIENNA_DATA: data }, detached: process.platform !== 'win32' });
let said = '';
child.stderr.on('data', (chunk: Buffer) => (said += chunk.toString()));
try {
  const started = Date.now();
  let address: string | undefined;
  const known = async (): Promise<string | undefined> => {
    // Windows programs often say nothing, but Chromium also writes the port down.
    const [port, where] = (await fsp.readFile(path.join(data, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n');
    return /DevTools listening on (ws:\S+)/.exec(said)?.[1] ?? (port && where ? `ws://127.0.0.1:${port}${where}` : undefined);
  };
  while (!(address = await known())) {
    if (Date.now() - started > 25_000 || child.exitCode !== null) throw new Error(`It did not start: ${said.slice(0, 1500)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const browser = await chromium.connectOverCDP(address);
  const page = browser.contexts()[0]!.pages()[0] ?? (await browser.contexts()[0]!.waitForEvent('page'));
  page.setDefaultTimeout(8000);
  await page.getByRole('heading', { name: 'tide-clock', level: 1 }).waitFor();
  await page.getByLabel('Search', { exact: true }).fill('harbour office');
  await page.getByText(/^[78] results in 2 projects/).waitFor(); // The last one is a file, and those are counted a moment later.
  await page.getByRole('button', { name: 'Sienna', exact: true }).click();
  const title = await page.locator('main h1').textContent();
  assert.match(title ?? '', /^Sienna \d/);
  console.log(`ok     ${path.basename(binary)}: ${title}, started and searched in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} catch (error) {
  console.log(`FAILED ${path.basename(binary)}: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  if (child.pid) process.kill(process.platform === 'win32' ? child.pid : -child.pid);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 });
}
