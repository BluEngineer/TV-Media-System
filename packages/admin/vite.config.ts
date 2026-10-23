import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

const here = import.meta.dirname;

// Advanced Settings, served by the agent at /admin/.
export default defineConfig({
  root: path.resolve(here, 'src'),
  base: '/admin/',
  plugins: [svelte({ configFile: false })],
  build: {
    outDir: path.resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
});
