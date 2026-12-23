import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { licences } from './scripts/licences.ts';

export default defineConfig({
  root: 'src/ui',
  base: '/',
  publicDir: 'public',
  plugins: [svelte(), licences()],
  build: { outDir: '../../dist/ui', emptyOutDir: true, target: 'chrome140', modulePreload: false, assetsInlineLimit: 0 },
});
