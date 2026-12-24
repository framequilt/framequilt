import { join } from 'node:path';
import { defineConfig } from 'vite';
import { contentSecurityPolicy } from '../../src/shared/csp.ts';

// The harness page gets the app's production policy, so fonts and images load under the same rules.
export default defineConfig({
  root: join(import.meta.dirname, 'page'),
  base: './',
  logLevel: 'warn',
  build: { outDir: join(import.meta.dirname, 'dist'), emptyOutDir: true },
  plugins: [
    {
      name: 'harness-csp',
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(false) }, injectTo: 'head-prepend' },
      ],
    },
  ],
});
