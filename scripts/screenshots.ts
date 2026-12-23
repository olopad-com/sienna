/** Takes the pictures for the README and the product page, from the invented library. Run `npm run build` first. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../src/core/paths.ts';
import { open } from '../test/ui/open.ts';

const out = 'docs/images';
await fsp.mkdir(out, { recursive: true });
const o = await open({
  prepare: async (sample) => {
    // The library lives in a temp folder here; show the path its owner would see.
    const note = path.join(sample.configDir, 'projects', folderName(sample.code('tide-clock')), 'memory', 'tide-tables-source.md');
    const { mtime } = await fsp.stat(note);
    await fsp.writeFile(note, (await fsp.readFile(note, 'utf8')).replaceAll(sample.home, '/home/anna'));
    await fsp.utimes(note, mtime, mtime);
  },
});
const { page } = o;
const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${name}.png` });
};
await page.getByRole('button', { name: 'Reconnect' }).click();
await page.getByRole('button', { name: 'Move to harbour-clock' }).waitFor();
await shot('reconnect');
await page.getByLabel('Search', { exact: true }).fill('harbour office');
await page.getByText('7 results').waitFor();
await page.locator('section [data-row]').first().click();
await shot('search');
await page.getByLabel('Clear the search').click();
await page.getByRole('button', { name: /^Scratchpad files/ }).click();
await page.getByRole('button', { name: 'spring-tide.svg' }).click();
await page.getByRole('heading', { name: 'spring-tide.svg' }).click();
await shot('scratchpad');
await o.close();
