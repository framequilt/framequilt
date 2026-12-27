// Draws the bundled objects from art/elements/<id>.glsl into the app's element pack. Run with `pnpm elements [--out folder] [--passes n] [--png] [id...]`.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { app, BrowserWindow } from 'electron';

const root = join(import.meta.dirname, '..');
const art = join(root, 'art/elements');
const bundled = join(root, 'src/renderer/assets/elements');
const shared = ['lib.glsl', 'trace.glsl'];

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    out: { type: 'string', default: bundled },
    passes: { type: 'string' },
    png: { type: 'boolean', default: false },
  },
});

const draw = async () => {
  const [lib, trace] = await Promise.all(shared.map((name) => readFile(join(art, name), 'utf8')));
  const page = await readFile(join(import.meta.dirname, 'render-elements-page.js'), 'utf8');
  const ids = positionals.length > 0 ? positionals : (await readdir(art)).filter((name) => name.endsWith('.glsl') && !shared.includes(name)).map((name) => name.slice(0, -5)).sort();
  await mkdir(values.out, { recursive: true });
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadURL('data:text/html,');
  await window.webContents.executeJavaScript(`${page}\nundefined;`);
  for (const id of ids) {
    const object = await readFile(join(art, `${id}.glsl`), 'utf8');
    const request = { lib, trace, object, size: 1024, passes: values.passes && Number(values.passes), margin: 48, quality: 0.95 };
    const started = Date.now();
    // A rejected script reports only "failed", so the page hands its message back as text.
    const drawn = await window.webContents.executeJavaScript(`Promise.resolve().then(() => window.drawElement(${JSON.stringify(request)})).catch((error) => String(error))`);
    if (typeof drawn === 'string') throw new Error(`${id}: ${drawn}`);
    const [webp, png] = drawn.map((base64) => Buffer.from(base64, 'base64'));
    await writeFile(join(values.out, `${id}.webp`), webp);
    if (values.png) await writeFile(join(values.out, `${id}.png`), png);
    console.log(`${id}: ${String(webp.length)} bytes, ${String(png.length)} as PNG, ${String(Date.now() - started)} ms`);
  }
  if (values.out !== bundled) return;
  // WebP has no checksum of its own, so a damaged file can still decode; a test compares the files with this list.
  const images = (await readdir(bundled)).filter((name) => name.endsWith('.webp')).sort();
  const sums = await Promise.all(images.map(async (name) => `${createHash('sha256').update(await readFile(join(bundled, name))).digest('hex')}  ${name}\n`));
  await writeFile(join(art, 'sha256.txt'), sums.join(''));
};

void app.whenReady().then(draw).then(() => app.quit()).catch((error) => {
  console.error(error);
  app.exit(1);
});
