/** Draws the app icons from build/icon.svg. Needs Google Chrome. Run it after changing the drawing: `npx tsx scripts/icons.ts` */
import fsp from 'node:fs/promises';
import { chromium } from 'playwright-core';

const svg = await fsp.readFile('build/icon.svg', 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
// macOS expects air around the shape; Windows and Linux do not.
for (const [file, size, air] of [['build/icon.png', 1024, 0], ['build/icon-mac.png', 1024, 100], ['src/ui/public/icon.png', 256, 0]] as const) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size - air * 2}px;margin:${air}px}</style>${svg}`);
  await page.screenshot({ path: file, omitBackground: true });
}
await browser.close();
