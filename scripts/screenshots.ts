/** Takes the pictures for the README and the product page, from the invented library. Run `npm run build` first. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../src/core/paths.ts';
import { open } from '../test/ui/open.ts';
import { button, files, heading, nav, row, search, show } from '../test/ui/steps.ts';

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
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${name}.png` });
};
await button(o, 'Reconnect').click();
await button(o, 'Move to harbour-clock').waitFor();
await shot('reconnect');

await search(o).fill('harbour office');
await page.getByText(/^[78] results/).waitFor();
await page.locator('section [data-row]').first().click();
await shot('search');
await page.getByLabel('Clear the search').click();

await nav(o, /^Conversations/).click();
await page.getByLabel('Results').getByRole('button', { name: /Fix the spring tide drift/ }).click();
await heading(o, 'Fix the spring tide drift').waitFor();
await page.locator('main summary').filter({ hasText: '2 steps' }).click();
await shot('conversation');

await nav(o, /^Files/).click();
await row(o, 'tide-clock').click();
await row(o, 'Fix the spring tide drift').click();
await show(o, 'Gallery').click();
await shot('gallery');

await show(o, 'Folders').click();
await row(o, 'Command output').click();
await files(o).getByRole('heading', { level: 1, name: 'Command output' }).waitFor();
await row(o, 'Watch the display').click();
await page.locator('main .reader').waitFor();
await shot('log');
await o.close();
