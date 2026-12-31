/**
 * Starts a packaged Sienna, the file people download, and checks that it reads a library.
 *
 *   npx tsx test/ui/packaged.ts release/Sienna-1.0.0-linux-x86_64.AppImage
 */
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeSample } from '../../scripts/sample-library.ts';
import { start, type Started } from './start.ts';

const binary = path.resolve(process.argv[2] ?? '');
const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-packaged-')));
const sample = await makeSample(path.join(root, 'sample'));
const data = path.join(root, 'app-data');
await fsp.mkdir(data);
// Tested is the file itself, not the internet.
await fsp.writeFile(path.join(data, 'preferences.json'), JSON.stringify({ checkForUpdates: false }));
// As in open.ts: SIENNA_SCREEN=1024x681 shows what the small screen of another computer does.
const [width, height] = process.env.SIENNA_SCREEN?.split('x').map(Number) ?? [];
if (width && height) await fsp.writeFile(path.join(data, 'window.json'), JSON.stringify({ width, height }));
const began = Date.now();
let sienna: Started | undefined;
try {
  sienna = await start(binary, data, sample.env);
  const { page } = sienna;
  await page.getByRole('heading', { name: 'tide-clock', level: 1 }).waitFor();
  await page.getByLabel('Search', { exact: true }).fill('harbour office');
  await page.getByText(/^[78] results in 2 projects/).waitFor(); // The last one is a file, and those are counted a moment later.
  await page.getByRole('button', { name: 'Sienna', exact: true }).click();
  const title = await page.locator('main h1').textContent();
  assert.match(title ?? '', /^Sienna \d/);
  console.log(`ok     ${path.basename(binary)}: ${title}, started and searched in ${((Date.now() - began) / 1000).toFixed(1)} s`);
} catch (error) {
  console.log(`FAILED ${path.basename(binary)}: ${(error as Error).message}`);
  await sienna?.page.screenshot({ path: path.join('.impeccable', 'review', 'failed-packaged.png') }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  await sienna?.stop();
  // Windows lets go of the files only when the last of its processes is gone. What stays behind says nothing about the program.
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((error: Error) => console.log(`Left behind: ${error.message}`));
}
process.exit();
