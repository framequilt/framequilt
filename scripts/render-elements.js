// Draws the bundled objects from art/elements/<id>.glsl into the app's element pack. Run with `pnpm elements [--out folder] [--passes n] [--png] [id...]`.
import assert from 'node:assert/strict';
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

/** The checksum list with new lines for the images just drawn; every other line stays, so an image damaged on disk still fails its test. */
const updatedSums = (list, drawn) => {
  const sums = new Map(list.split('\n').filter(Boolean).map((line) => [line.slice(66), line.slice(0, 64)]));
  for (const [name, bytes] of drawn) sums.set(name, createHash('sha256').update(bytes).digest('hex'));
  return [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, sum]) => `${sum}  ${name}\n`).join('');
};

const line = (digit, name) => `${digit.repeat(64)}  ${name}\n`;
const emptySum = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
assert.equal(updatedSums(line('a', 'cube.webp') + line('b', 'key.webp'), new Map([['key.webp', ''], ['die.webp', '']])), `${line('a', 'cube.webp')}${emptySum}  die.webp\n${emptySum}  key.webp\n`);

const draw = async () => {
  const [lib, trace] = await Promise.all(shared.map((name) => readFile(join(art, name), 'utf8')));
  const page = await readFile(join(import.meta.dirname, 'render-elements-page.js'), 'utf8');
  const ids = positionals.length > 0 ? positionals : (await readdir(art)).filter((name) => name.endsWith('.glsl') && !shared.includes(name)).map((name) => name.slice(0, -5)).sort();
  await mkdir(values.out, { recursive: true });
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadURL('data:text/html,');
  await window.webContents.executeJavaScript(`${page}\nundefined;`);
  const images = new Map();
  for (const id of ids) {
    const object = await readFile(join(art, `${id}.glsl`), 'utf8');
    const request = { lib, trace, object, size: 1024, passes: values.passes && Number(values.passes), margin: 48, quality: 0.95 };
    const started = Date.now();
    // A rejected script reports only "failed", so the page hands its message back as text.
    const drawn = await window.webContents.executeJavaScript(`Promise.resolve().then(() => window.drawElement(${JSON.stringify(request)})).catch((error) => String(error))`);
    if (typeof drawn === 'string') throw new Error(`${id}: ${drawn}`);
    const [webp, png] = drawn.map((base64) => Buffer.from(base64, 'base64'));
    await writeFile(join(values.out, `${id}.webp`), webp);
    images.set(`${id}.webp`, webp);
    if (values.png) await writeFile(join(values.out, `${id}.png`), png);
    console.log(`${id}: ${String(webp.length)} bytes, ${String(png.length)} as PNG, ${String(Date.now() - started)} ms`);
  }
  if (values.out !== bundled) return;
  // WebP has no checksum of its own, so a damaged file can still decode; a test compares the files with this list.
  const list = join(art, 'sha256.txt');
  await writeFile(list, updatedSums(await readFile(list, 'utf8'), images));
};

void app.whenReady().then(draw).then(() => app.quit()).catch((error) => {
  console.error(error);
  app.exit(1);
});
