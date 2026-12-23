import { build } from 'esbuild';
import fsp from 'node:fs/promises';

await fsp.rm('dist/main', { recursive: true, force: true });
await build({
  entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts', service: 'src/main/service.ts' },
  outdir: 'dist/main', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], minify: true, legalComments: 'none', logLevel: 'warning',
});
