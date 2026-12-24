import { readFileSync } from 'node:fs';
import { basename, dirname, posix, resolve } from 'node:path';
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

// Each bundled font folder holds its licence; the build writes it beside the emitted font files as <folder>-LICENSE.txt.
const fontLicences = (): Plugin => {
  let root = '';
  return {
    name: 'framequilt-font-licences',
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const written = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset') continue;
        for (const source of file.originalFileNames) {
          const folder = dirname(source);
          if (basename(dirname(folder)) !== 'fonts' || written.has(folder)) continue;
          written.add(folder);
          this.emitFile({
            type: 'asset',
            fileName: posix.join(posix.dirname(file.fileName), `${basename(folder)}-LICENSE.txt`),
            // Original file names are relative to the renderer root.
            source: readFileSync(resolve(root, folder, 'LICENSE')),
          });
        }
      }
    },
  };
};

export default defineConfig({
  main: {},
  preload: {
    // Sandboxed preload scripts cannot be ES modules.
    build: { rolldownOptions: { output: { format: 'cjs' } } },
  },
  renderer: {
    plugins: [cspMeta(), react(), fontLicences()],
    build: { minify: true },
  },
});
