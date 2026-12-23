/** Collects the licences of everything that ends up inside the app. They ask to be passed on with it. */
import { build } from 'esbuild';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

const intro = `Electron and Chromium: their licences are in the files LICENSE.electron.txt and LICENSES.chromium.html beside the program.

Switzer: © Indian Type Foundry, ITF Free Font License, https://www.fontshare.com/licenses/itf-ffl`;

/** The package a bundled file belongs to: its folder, or null for our own files. */
const packageOf = (file: string): string | null => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file.replaceAll('\\', '/'))?.[0] ?? null;

/** What the main process and the file service are made of. */
async function mainFiles(): Promise<string[]> {
  const { metafile } = await build({
    entryPoints: ['src/main/main.ts', 'src/main/preload.ts', 'src/main/service.ts'],
    outdir: 'unused', bundle: true, platform: 'node', external: ['electron'], write: false, metafile: true, logLevel: 'warning',
  });
  return Object.values(metafile.outputs).flatMap(({ inputs }) => Object.keys(inputs)).map((file) => path.resolve(file));
}

async function licenceOf(folder: string): Promise<string> {
  const about = JSON.parse(await fsp.readFile(path.join(folder, 'package.json'), 'utf8'));
  const file = (await fsp.readdir(folder)).find((one) => /^licen[cs]e/i.test(one));
  if (!file && !about.license) throw new Error(`${about.name} says nothing about its licence.`);
  return `${about.name} ${about.version} (${about.license})\n\n${file ? (await fsp.readFile(path.join(folder, file), 'utf8')).trim() : `${about.homepage ?? ''}`.trim()}`;
}

export const licences = (): Plugin => ({
  name: 'licences',
  apply: 'build',
  async generateBundle(_, bundle) {
    const files = [...(await mainFiles()), ...Object.values(bundle).flatMap((one) => (one.type === 'chunk' ? Object.keys(one.modules) : []))];
    const folders = [...new Set(files.map((file) => packageOf(file.replace(/^\0/, ''))).filter((one) => one !== null))].sort();
    const texts = await Promise.all(folders.map(licenceOf));
    this.emitFile({ type: 'asset', fileName: 'licences.txt', source: `${[intro, ...texts].join(`\n\n${'-'.repeat(32)}\n\n`)}\n` });
  },
});
