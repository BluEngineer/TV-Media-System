import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

const here = import.meta.dirname;

// The phone PWA is served by the agent at / (same origin as the API and /ws).
export default defineConfig({
  root: path.resolve(here, 'src'),
  base: '/',
  publicDir: path.resolve(here, 'public'),
  plugins: [svelte({ configFile: false })],
  build: {
    outDir: path.resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
});
