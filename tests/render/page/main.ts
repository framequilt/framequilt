import { securityViolations } from './violations';
import { createAssetStore } from '../../../src/renderer/asset-store';
import { createPreview } from '../../../src/renderer/canvas/preview';
import { provideFont } from '../../../src/renderer/canvas/providers';
import { decodeImage } from '../../../src/renderer/decode-image';
import { encodePng } from '../../../src/renderer/engine/png';
import { renderSlide, type Context2D, type Providers, type RenderWarning } from '../../../src/renderer/engine/render';
import { applyCommand, type EditCommand } from '../../../src/renderer/state/commands';
import { createEditorState } from '../../../src/renderer/state/editor';
import { placeScreenshots } from '../../../src/renderer/state/screenshots';
import { userFonts } from '../../../src/renderer/user-fonts';
import type { Project } from '../../../src/shared/model/types';

/** `preview` draws into a page canvas, `export` into an OffscreenCanvas; both call the same renderSlide. */
export type RenderRequest = { project: Project; slideId: string; locale: string; width: number; height: number; path: 'preview' | 'export'; sizeId?: string };
/** `png` is base64 so it crosses the evaluate boundary as a plain string. */
export type RenderResult = { png: string; warnings: RenderWarning[] };
/** PNGs, as base64, of one slide drawn by the app's preview (once, then again after a change that keeps the background) and by an export render, with the fixture images added to an asset store as PNG, JPEG and WebP bytes. */
export type StoreRenderResult = { preview: string; previewAgain: string; exported: string; warnings: RenderWarning[] };
export type Harness = {
  renderFixture: (request: RenderRequest) => Promise<RenderResult>;
  renderThroughStore: (request: Omit<RenderRequest, 'path'>) => Promise<StoreRenderResult>;
  /** The app's bulk screenshot placement, run here because the device pack it reads is JSON only the page bundle can import. */
  placeScreenshots: typeof placeScreenshots;
  /** One editor command applied to the project, as the app applies it; ids it makes up are counted from 1. */
  runCommand: (project: Project, command: EditCommand) => Project;
  securityViolations: () => string[];
  /** Imports font bytes, given as base64, as the font picker does; resolves with whether the font loaded. */
  addFont: (base64: string) => Promise<boolean>;
  /** Test-only: tries one fetch so the offline spec can show that a blocked attempt is recorded. */
  attemptFetch: (url: string) => Promise<void>;
};

const fixtureImageHash = '5ca1ab1e'.repeat(8);
const screenshotHash = 'a11ce5ce'.repeat(8);
const elementPackId = 'dev.framequilt.test-elements';

// Bitmaps come from canvases made with willReadFrequently, so they are CPU-backed like decoded images.
const cpuCanvas = (width: number, height: number): OffscreenCanvasRenderingContext2D => {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D context');
  return ctx;
};

// A made-up notes app screen: header, title bar and three cards with coloured chips.
const drawScreenshot = (): ImageBitmap => {
  const ctx = cpuCanvas(600, 1300);
  ctx.fillStyle = '#F4F6FA';
  ctx.fillRect(0, 0, 600, 1300);
  ctx.fillStyle = '#2F6FED';
  ctx.fillRect(0, 0, 600, 260);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(40, 150, 360, 44);
  ['#22B07D', '#F5A623', '#2F6FED'].forEach((chip, i) => {
    const top = 320 + i * 300;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(40, top, 520, 250, 28);
    ctx.fill();
    ctx.fillStyle = chip;
    ctx.beginPath();
    ctx.arc(110, top + 70, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#C9D1E0';
    ctx.fillRect(170, top + 50, 320, 22);
    ctx.fillRect(80, top + 150, 440, 18);
    ctx.fillRect(80, top + 190, 300, 18);
  });
  return ctx.canvas.transferToImageBitmap();
};

// A five-point leaf-green star with a yellow centre on a transparent ground.
const drawLeaf = (): ImageBitmap => {
  const ctx = cpuCanvas(400, 400);
  ctx.fillStyle = '#1E8E5A';
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? 190 : 80;
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(200 + radius * Math.cos(angle), 200 + radius * Math.sin(angle));
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#F2C94C';
  ctx.beginPath();
  ctx.arc(200, 200, 50, 0, Math.PI * 2);
  ctx.fill();
  return ctx.canvas.transferToImageBitmap();
};

// A small landscape drawn in code: sky, sun and two hills.
const drawFixtureImage = (): ImageBitmap => {
  const ctx = cpuCanvas(640, 400);
  const sky = ctx.createLinearGradient(0, 0, 0, 400);
  sky.addColorStop(0, '#3a7bd5');
  sky.addColorStop(1, '#f6d365');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 640, 400);
  ctx.fillStyle = '#fff3b0';
  ctx.beginPath();
  ctx.arc(470, 150, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2d6a4f';
  ctx.beginPath();
  ctx.ellipse(150, 420, 330, 170, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1b4332';
  ctx.beginPath();
  ctx.ellipse(520, 440, 300, 140, 0, 0, Math.PI * 2);
  ctx.fill();
  return ctx.canvas.transferToImageBitmap();
};

const providers: Providers = {
  image: (hash) => Promise.resolve(hash === fixtureImageHash ? drawFixtureImage() : hash === screenshotHash ? drawScreenshot() : null),
  element: (packId, elementId) => Promise.resolve(packId === elementPackId && elementId === 'leaf' ? drawLeaf() : null),
  font: provideFont,
};

const contextFor = (request: RenderRequest): Context2D | null => {
  const options: CanvasRenderingContext2DSettings = { willReadFrequently: true };
  if (request.path === 'export') return new OffscreenCanvas(request.width, request.height).getContext('2d', options);
  const canvas = document.createElement('canvas');
  canvas.width = request.width;
  canvas.height = request.height;
  return canvas.getContext('2d', options);
};

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const renderFixture = async (request: RenderRequest): Promise<RenderResult> => {
  const context = contextFor(request);
  if (!context) throw new Error('No 2D context');
  const size = { width: request.width, height: request.height };
  const { project, slideId, locale, sizeId } = request;
  const warnings = await renderSlide({ project, slideId, locale, size, providers, context, ...(sizeId === undefined ? {} : { sizeId }) });
  const png = encodePng(context.getImageData(0, 0, size.width, size.height), { r: 0, g: 0, b: 0 });
  return { png: toBase64(png), warnings };
};

const encode = async (bitmap: ImageBitmap, type: string): Promise<Uint8Array<ArrayBuffer>> => {
  const ctx = cpuCanvas(bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, 0, 0);
  return new Uint8Array(await (await ctx.canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer());
};

const pngOf = (ctx: Context2D, width: number, height: number): string => toBase64(encodePng(ctx.getImageData(0, 0, width, height), { r: 0, g: 0, b: 0 }));

const renderThroughStore = async (request: Omit<RenderRequest, 'path'>): Promise<StoreRenderResult> => {
  const assets = createAssetStore(decodeImage);
  const photo = await assets.add(await encode(drawFixtureImage(), 'image/png'));
  const screen = await assets.add(await encode(drawScreenshot(), 'image/jpeg'));
  const leaf = await assets.addElement(elementPackId, 'leaf', await encode(drawLeaf(), 'image/webp'));
  if (!photo.ok || !screen.ok || !leaf.ok) throw new Error('A fixture image was refused');
  const json = JSON.stringify(request.project).replaceAll(fixtureImageHash, photo.asset.sha256).replaceAll(screenshotHash, screen.asset.sha256);
  const project = JSON.parse(json) as Project;
  const { slideId, locale, sizeId, width, height } = request;
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  if (!slide) throw new Error('No such slide');
  const storeProviders: Providers = { image: assets.image, element: assets.element, font: provideFont };

  const exportContext = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!exportContext) throw new Error('No 2D context');
  const size = { width, height };
  const warnings = await renderSlide({ project, slideId, locale, size, providers: storeProviders, context: exportContext, ...(sizeId === undefined ? {} : { sizeId }) });

  const canvas = document.createElement('canvas');
  let rendered: () => void = () => undefined;
  const nextDraw = () => new Promise<void>((resolve) => { rendered = resolve; });
  const preview = createPreview(storeProviders, () => { rendered(); }, assets.trim);
  preview.attach(slideId, canvas);
  const first = nextDraw();
  preview.setSize(slideId, width, height);
  preview.setVisible([slideId]);
  preview.update({ project, locale, groupId: slide.groupId, sizeId });
  await first;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D context');
  const previewPng = pngOf(context, width, height);
  // A new layer list marks the slide changed while its background stays the same object.
  const again = nextDraw();
  preview.update({ project: { ...project, slides: project.slides.map((candidate) => (candidate === slide ? { ...slide, layers: [...slide.layers] } : candidate)) }, locale, groupId: slide.groupId, sizeId });
  await again;
  return { preview: previewPng, previewAgain: pngOf(context, width, height), exported: pngOf(exportContext, width, height), warnings };
};

const attemptFetch = async (url: string): Promise<void> => {
  await fetch(url).catch(() => undefined);
};

const runCommand = (project: Project, command: EditCommand): Project => {
  let next = 0;
  return applyCommand(createEditorState(project), command, { newId: () => `made-${String((next += 1))}`, assetBytes: () => 0 }).project;
};

const addFont = async (base64: string): Promise<boolean> => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return (await userFonts.add(bytes)).ok;
};

const harness: Harness = { renderFixture, renderThroughStore, placeScreenshots, runCommand, securityViolations: () => [...securityViolations], attemptFetch, addFont };
Object.assign(window, harness);
