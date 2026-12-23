/**
 * Fetches the interface font from its maker, once. Its licence allows it inside
 * an app but not in a repository: https://www.fontshare.com/licenses/itf-ffl
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';

const folder = 'src/ui/fonts';
const file = (weight) => `${folder}/switzer-${weight}.woff2`;
const missing = ['400', '500', '600', '700'].filter((weight) => !fs.existsSync(file(weight)));

const get = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};

if (missing.length) {
  await fsp.mkdir(folder, { recursive: true });
  const css = (await get(`https://api.fontshare.com/v2/css?f[]=switzer@${missing.join(',')}`)).toString();
  for (const face of css.split('@font-face').slice(1)) {
    const [address, weight] = [/url\('([^']+\.woff2)'\)/.exec(face)?.[1], /font-weight:\s*(\d+)/.exec(face)?.[1]];
    if (!address || !missing.includes(weight)) continue;
    const font = await get(new URL(address, 'https://cdn.fontshare.com'));
    if (font.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`Fontshare did not send a font for weight ${weight}.`);
    await fsp.writeFile(file(weight), font);
  }
  const still = missing.filter((weight) => !fs.existsSync(file(weight)));
  if (still.length) throw new Error(`Fontshare has no Switzer in weight ${still.join(', ')} any more.`);
  console.log(`Fetched Switzer (${missing.join(', ')}) from Fontshare.`);
}
