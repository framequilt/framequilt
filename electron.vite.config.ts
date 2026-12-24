import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import { contentSecurityPolicy } from './src/shared/csp';

const cspMeta = (): Plugin => ({
  name: 'framequilt-csp',
  transformIndexHtml: (_html, ctx) => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(ctx.server !== undefined) },
      injectTo: 'head-prepend',
    },
  ],
});

export default defineConfig({
  main: {},
  preload: {
    // Sandboxed preload scripts cannot be ES modules.
    build: { rolldownOptions: { output: { format: 'cjs' } } },
  },
  renderer: {
    plugins: [cspMeta(), react()],
    build: { minify: true },
  },
});
