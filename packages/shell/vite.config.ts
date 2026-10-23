import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

const here = import.meta.dirname;

// The TV renderer is served by the agent at /tv/ (Electron loads it from there).
export default defineConfig({
  root: path.resolve(here, 'src/tv'),
  base: '/tv/',
  plugins: [svelte({ configFile: false })],
  build: {
    outDir: path.resolve(here, 'dist/tv'),
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: true,
  },
});
