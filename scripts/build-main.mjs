import { build } from 'esbuild';
import fsp from 'node:fs/promises';

/**
 * Electron's own `fs` takes every file that ends in .asar for a folder, because its archives are called that. Such a file can lie in a scratchpad,
 * too, and no backup could be made of it. `original-fs` is the same without that, and takes its place everywhere, also in what is installed.
 */
const plainFiles = {
  name: 'plain-files',
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^(node:)?fs$/ }, () => ({ path: 'original-fs', external: true }));
    onResolve({ filter: /^(node:)?fs\/promises$/ }, () => ({ path: 'promises', namespace: 'plain-files' }));
    onLoad({ filter: /./, namespace: 'plain-files' }, () => ({ contents: "module.exports = require('fs').promises;" }));
  },
};

await fsp.rm('dist/main', { recursive: true, force: true });
await build({
  entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts', service: 'src/main/service.ts' },
  outdir: 'dist/main', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], plugins: [plainFiles], minify: true, legalComments: 'none', logLevel: 'warning',
});
