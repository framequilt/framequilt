import { securityViolations } from './violations';
import { createAssetStore } from '../../../src/renderer/asset-store';
import { createPreview, type PreviewScene } from '../../../src/renderer/canvas/preview';
import { previewProviders, provideFont } from '../../../src/renderer/canvas/providers';
import { decodeImage } from '../../../src/renderer/decode-image';
import { elementPack } from '../../../src/renderer/assets/elements/elements';
import { elementImages } from '../../../src/renderer/element-images';
import { drawDevice, startSlide } from '../../../src/renderer/engine/device';
import { encodePng } from '../../../src/renderer/engine/png';
import { renderSlide, type Context2D, type Draft, type Providers, type RenderWarning } from '../../../src/renderer/engine/render';
import { applyPreset } from '../../../src/renderer/device-actions';
import { devicePresets } from '../../../src/renderer/device-presets';
import { badgeChoices, newBadgeLayer, newShapeLayer, shapeChoices } from '../../../src/renderer/layers';
import { applyCommand, type EditCommand } from '../../../src/renderer/state/commands';
import { createEditorState } from '../../../src/renderer/state/editor';
import { placeScreenshots } from '../../../src/renderer/state/screenshots';
import { createEditorStore } from '../../../src/renderer/state/store';
import { userFonts } from '../../../src/renderer/user-fonts';
import { devicePack, type Device } from '../../../src/shared/devices/devices';
import type { BadgeLayer, DeviceLayer, Project, ShapeLayer } from '../../../src/shared/model/types';

/** `preview` draws into a page canvas, `export` into an OffscreenCanvas; both call the same renderSlide. `devices` join the bundled pack for this one render; `draft` is the drag that a render through the store draws first, that of a device when left out. */
export type RenderRequest = { project: Project; slideId: string; locale: string; width: number; height: number; path: 'preview' | 'export'; sizeId?: string; devices?: Device[]; draft?: Draft };
/** `png` is base64 so it crosses the evaluate boundary as a plain string. */
export type RenderResult = { png: string; warnings: RenderWarning[] };
/** PNGs, as base64, of one slide drawn by the app's preview (once, again after a change that keeps the background, as the draft of a resize, and once that drag ends), with the fixture images added to an asset store as PNG, JPEG and WebP bytes. */
export type StoreRenderResult = { preview: string; previewAgain: string; draft: string; afterDraft: string };
/** The same slide by an export render. Drawn in another page, it takes no picture of a device from the preview. */
export type StoreExportResult = { exported: string; warnings: RenderWarning[] };
export type Harness = {
  renderFixture: (request: RenderRequest) => Promise<RenderResult>;
  renderThroughStore: (request: Omit<RenderRequest, 'path'>) => Promise<StoreRenderResult>;
  exportThroughStore: (request: Omit<RenderRequest, 'path'>) => Promise<StoreExportResult>;
  /** The app's bulk screenshot placement, run here because the device pack it reads is JSON only the page bundle can import. */
  placeScreenshots: typeof placeScreenshots;
  /** One editor command applied to the project, as the app applies it; ids it makes up are counted from 1. */
  runCommand: (project: Project, command: EditCommand) => Project;
  /** The slide with one of the device panel's layouts applied through the editor store, as the panel does it. */
  applyDeviceLayout: (project: Project, slideId: string, presetId: string) => Project;
  /** Every shape and every badge as the elements panel adds it to a slide of this size, each with its name as its id. */
  panelLayers: (design: { width: number; height: number }) => { shapes: ShapeLayer[]; badges: BadgeLayer[] };
  /**
   * Draws the devices on canvases that are counted, and resolves with how many still hold pixels after them, and their bytes. The draw is stopped
   * by an error when it asks for canvas number `failAt`, or when it copies the screenshot with `closedScreenshot`.
   */
  canvasesLeft: (layers: DeviceLayer[], stop: { failAt?: number; closedScreenshot?: boolean }) => { left: number; bytes: number; made: number; threw: boolean };
  /** Draws the slides in turn, all with one screenshot, and resolves with how many canvases hold pixels after each. */
  canvasesAfterSlides: (project: Project, slideIds: string[]) => Promise<number[]>;
  /** Draws the devices one after another and counts how often the screenshot was copied, which is what a draw spends most on. `low` stands for a first, low-resolution copy of it. */
  screenshotCopies: (layers: DeviceLayer[], low?: boolean) => number;
  securityViolations: () => string[];
  /** Imports font bytes, given as base64, as the font picker does; resolves with whether the font loaded. */
  addFont: (base64: string) => Promise<boolean>;
  /** Test-only: tries one fetch so the offline spec can show that a blocked attempt is recorded. */
  attemptFetch: (url: string) => Promise<void>;
  /** Decodes every bundled object as the app does; gives each file's size as `1024x1024`, or why it failed. */
  bundledSizes: () => Promise<Record<string, string>>;
};

const fixtureImageHash = '5ca1ab1e'.repeat(8);
const screenshotHash = 'a11ce5ce'.repeat(8);
const sampleAppHash = 'c0ffee00'.repeat(8);
const discHash = 'd15cd15c'.repeat(8);
const otherAppHash = 'c0ffee11'.repeat(8);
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

// Another screen of the run tracker's size: two plain halves.
const drawOtherApp = (): ImageBitmap => {
  const ctx = cpuCanvas(1206, 2622);
  ctx.fillStyle = '#7A3E9D';
  ctx.fillRect(0, 0, 1206, 1311);
  ctx.fillStyle = '#F2C94C';
  ctx.fillRect(0, 1311, 1206, 1311);
  return ctx.canvas.transferToImageBitmap();
};

// A made-up run tracker at the 6.3 inch store size: a route card, three stat tiles, a weekly chart and a tab bar.
const drawSampleApp = (): ImageBitmap => {
  const width = 1206;
  const height = 2622;
  const ctx = cpuCanvas(width, height);
  const card = (x: number, y: number, w: number, h: number, fill: string | CanvasGradient, radius = 56): void => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  };
  const text = (value: string, x: number, y: number, size: number, colour: string, weight = 600): void => {
    ctx.font = `${String(weight)} ${String(size)}px sans-serif`;
    ctx.fillStyle = colour;
    ctx.fillText(value, x, y);
  };
  ctx.fillStyle = '#F3F5F8';
  ctx.fillRect(0, 0, width, height);
  text('9:41', 110, 120, 50, '#14171F');
  card(960, 88, 90, 40, '#14171F', 12);
  card(1054, 100, 8, 16, '#14171F', 3);
  text('Wednesday, 14 May', 72, 300, 44, '#7A8291', 500);
  text('Morning run', 72, 395, 92, '#14171F', 700);
  const hero = ctx.createLinearGradient(72, 470, 1134, 1250);
  hero.addColorStop(0, '#0F4C5C');
  hero.addColorStop(1, '#22306B');
  card(72, 470, 1062, 780, hero);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(72, 470, 1062, 780, 56);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 9; i += 1) {
    ctx.beginPath();
    ctx.ellipse(760, 760, 140 + i * 70, 90 + i * 48, -0.4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = '#FF8A3D';
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(210, 960);
  ctx.bezierCurveTo(300, 700, 480, 860, 560, 700);
  ctx.bezierCurveTo(640, 540, 820, 640, 880, 760);
  ctx.bezierCurveTo(930, 860, 1010, 820, 1010, 640);
  ctx.stroke();
  for (const [x, y, colour] of [[210, 960, '#FFFFFF'], [1010, 640, '#FF8A3D']] as const) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  text('8.42 km', 130, 1130, 84, '#FFFFFF', 700);
  text('42:18', 620, 1130, 56, 'rgba(255, 255, 255, 0.85)');
  text('5\'02" /km', 850, 1130, 56, 'rgba(255, 255, 255, 0.85)');
  (
    [
      ['#FF8A3D', '612', 'kcal'],
      ['#3DBE8B', '148', 'bpm'],
      ['#5B7CFA', '96', 'm climb'],
    ] as const
  ).forEach(([colour, value, unit], i) => {
    const x = 72 + i * 362;
    card(x, 1310, 338, 290, '#FFFFFF', 44);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x + 76, 1390, 34, 0, Math.PI * 2);
    ctx.fill();
    text(value, x + 42, 1510, 72, '#14171F', 700);
    text(unit, x + 42, 1566, 36, '#7A8291', 500);
  });
  card(72, 1660, 1062, 640, '#FFFFFF', 44);
  text('This week', 122, 1760, 48, '#14171F', 700);
  [0.45, 0.7, 0.3, 0.85, 0.55, 1, 0.2].forEach((share, i) => {
    const x = 150 + i * 138;
    const barHeight = 360 * share;
    card(x, 2200 - barHeight, 70, barHeight, i === 5 ? '#FF8A3D' : '#DCE1EA', 35);
  });
  card(0, 2440, width, 182, '#FFFFFF', 0);
  ['#FF8A3D', '#B8BFCC', '#B8BFCC', '#B8BFCC'].forEach((colour, i) => {
    card(150 + i * 270, 2490, 64, 64, colour, 20);
  });
  card(width / 2 - 200, 2584, 400, 14, '#14171F', 7);
  return ctx.canvas.transferToImageBitmap();
};

// A green disc on white: its drawn width and height show whether a fit kept the picture's aspect.
const drawDisc = (): ImageBitmap => {
  const ctx = cpuCanvas(1000, 1000);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1000, 1000);
  ctx.fillStyle = '#00A050';
  ctx.beginPath();
  ctx.arc(500, 500, 300, 0, Math.PI * 2);
  ctx.fill();
  return ctx.canvas.transferToImageBitmap();
};

const drawings = new Map([
  [fixtureImageHash, drawFixtureImage],
  [screenshotHash, drawScreenshot],
  [sampleAppHash, drawSampleApp],
  [discHash, drawDisc],
  [otherAppHash, drawOtherApp],
]);

const bundledElement = elementImages(createAssetStore(decodeImage));

const providers: Providers = {
  image: (hash) => Promise.resolve(drawings.get(hash)?.() ?? null),
  element: (packId, elementId, recolour) => {
    if (packId !== elementPackId) return bundledElement(packId, elementId, recolour);
    const leaf = elementId === 'leaf' ? drawLeaf() : null;
    return Promise.resolve(leaf && recolour ? recolour.apply(leaf) : leaf);
  },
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
  const { project, slideId, locale, sizeId, devices = [] } = request;
  const bundled = devicePack.devices;
  devicePack.devices = [...bundled, ...devices];
  const warnings = await renderSlide({ project, slideId, locale, size, providers, context, ...(sizeId === undefined ? {} : { sizeId }) });
  devicePack.devices = bundled;
  const png = encodePng(context.getImageData(0, 0, size.width, size.height), { r: 0, g: 0, b: 0 });
  return { png: toBase64(png), warnings };
};

const encode = async (bitmap: ImageBitmap, type: string): Promise<Uint8Array<ArrayBuffer>> => {
  const ctx = cpuCanvas(bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, 0, 0);
  return new Uint8Array(await (await ctx.canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer());
};

const pngOf = (ctx: Context2D, width: number, height: number): string => toBase64(encodePng(ctx.getImageData(0, 0, width, height), { r: 0, g: 0, b: 0 }));

// The slide drawn by the app's preview as the draft of a drag, then again once the drag ends.
const renderDrag = async (providers: Providers, scene: PreviewScene, slideId: string, { width, height, draft: soft = { sharpPixels: 0, sheetPixels: 90_000 } }: { width: number; height: number; draft?: Draft }): Promise<{ draft: string; afterDraft: string }> => {
  const canvas = document.createElement('canvas');
  let rendered: () => void = () => undefined;
  const nextDraw = () => new Promise<void>((resolve) => { rendered = resolve; });
  const preview = createPreview(providers, () => { rendered(); });
  preview.attach(slideId, canvas);
  preview.setSize(slideId, width, height);
  preview.setVisible([slideId]);
  preview.setDraft(soft);
  const drafted = nextDraw();
  preview.update(scene);
  await drafted;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D context');
  const draft = pngOf(context, width, height);
  const released = nextDraw();
  preview.setDraft(undefined);
  await released;
  return { draft, afterDraft: pngOf(context, width, height) };
};

const storeScene = async (request: Omit<RenderRequest, 'path'>) => {
  const assets = createAssetStore(decodeImage);
  const photo = await assets.add(await encode(drawFixtureImage(), 'image/png'));
  const screen = await assets.add(await encode(drawScreenshot(), 'image/jpeg'));
  const leaf = await assets.addElement(elementPackId, 'leaf', await encode(drawLeaf(), 'image/webp'));
  if (!photo.ok || !screen.ok || !leaf.ok) throw new Error('A fixture image was refused');
  const json = JSON.stringify(request.project).replaceAll(fixtureImageHash, photo.asset.sha256).replaceAll(screenshotHash, screen.asset.sha256);
  const project = JSON.parse(json) as Project;
  const slide = project.slides.find((candidate) => candidate.id === request.slideId);
  if (!slide) throw new Error('No such slide');
  const storeProviders = previewProviders(assets);
  return { project, slide, assets, storeProviders };
};

const exportThroughStore: Harness['exportThroughStore'] = async (request) => {
  const { project, storeProviders } = await storeScene(request);
  const { slideId, locale, sizeId, width, height } = request;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D context');
  const warnings = await renderSlide({ project, slideId, locale, size: { width, height }, providers: storeProviders, context, ...(sizeId === undefined ? {} : { sizeId }) });
  return { exported: pngOf(context, width, height), warnings };
};

const renderThroughStore: Harness['renderThroughStore'] = async (request) => {
  const { project, slide, assets, storeProviders } = await storeScene(request);
  const { slideId, locale, sizeId, width, height } = request;
  // First, while no full picture of these devices was drawn yet: a device painted before would serve the draft too.
  const drag = await renderDrag(storeProviders, { project, locale, groupId: slide.groupId, sizeId }, slideId, request);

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
  return { ...drag, preview: previewPng, previewAgain: pngOf(context, width, height) };
};

const attemptFetch = async (url: string): Promise<void> => {
  await fetch(url).catch(() => undefined);
};

const runCommand = (project: Project, command: EditCommand): Project => {
  let next = 0;
  return applyCommand(createEditorState(project), command, { newId: () => `made-${String((next += 1))}`, assetBytes: () => 0 }).project;
};

const applyDeviceLayout = (project: Project, slideId: string, presetId: string): Project => {
  const preset = devicePresets.find((candidate) => candidate.id === presetId);
  if (!preset) throw new Error(`No layout ${presetId}`);
  let next = 0;
  const store = createEditorStore(project, { newId: () => `made-${String((next += 1))}`, assetBytes: () => 0 });
  store.dispatch({ type: 'setCurrentSlide', slideId });
  applyPreset(store, preset);
  return store.getState().project;
};

const panelLayers: Harness['panelLayers'] = (design) => ({
  shapes: shapeChoices.map((choice) => ({ ...newShapeLayer(design, choice, choice), id: choice })),
  badges: badgeChoices.map((type) => ({ ...newBadgeLayer(design, type, 'en', { name: type, value: '4.9', label: 'Best of the year' }), id: type })),
});

const canvasesAfterSlides: Harness['canvasesAfterSlides'] = async (project, slideIds) => {
  const context = cpuCanvas(330, 717);
  const screenshot = drawScreenshot();
  const Native = globalThis.OffscreenCanvas;
  const made: OffscreenCanvas[] = [];
  globalThis.OffscreenCanvas = class extends Native {
    constructor(width: number, height: number) {
      super(width, height);
      made.push(this);
    }
  };
  try {
    const held: number[] = [];
    for (const slideId of slideIds) {
      await renderSlide({ project, slideId, locale: 'en', size: { width: 330, height: 717 }, providers: { ...providers, image: () => Promise.resolve(screenshot) }, context });
      held.push(made.filter((canvas) => canvas.width > 0).length);
    }
    return held;
  } finally {
    globalThis.OffscreenCanvas = Native;
  }
};

// Two draws in a row of one slide, after which its finished devices are kept.
const editSlide = (): void => {
  startSlide('edited');
  startSlide('edited');
};

const canvasesLeft: Harness['canvasesLeft'] = (layers, { failAt, closedScreenshot = false }) => {
  const target = cpuCanvas(400, 800);
  const screenshot = drawScreenshot();
  if (closedScreenshot) screenshot.close();
  const Native = globalThis.OffscreenCanvas;
  const made: OffscreenCanvas[] = [];
  globalThis.OffscreenCanvas = class extends Native {
    constructor(width: number, height: number) {
      if (made.length + 1 === failAt) throw new Error('no memory for a canvas');
      super(width, height);
      made.push(this);
    }
  };
  let threw = false;
  editSlide();
  try {
    for (const layer of layers) drawDevice(target, layer, 1, screenshot);
  } catch {
    threw = true;
  } finally {
    globalThis.OffscreenCanvas = Native;
  }
  const held = made.filter((canvas) => canvas.width > 0);
  return { left: held.length, bytes: held.reduce((sum, canvas) => sum + canvas.width * canvas.height * 4, 0), made: made.length, threw };
};

const screenshotCopies: Harness['screenshotCopies'] = (layers, low = false) => {
  const target = cpuCanvas(400, 800);
  const screenshot = low ? cpuCanvas(300, 650).canvas.transferToImageBitmap() : drawScreenshot();
  const { prototype } = OffscreenCanvasRenderingContext2D;
  const copy = Reflect.get(prototype, 'drawImage');
  let copies = 0;
  prototype.drawImage = function (this: OffscreenCanvasRenderingContext2D, ...args: Parameters<typeof copy>) {
    if (args[0] === screenshot) copies += 1;
    copy.apply(this, args);
  } as typeof copy;
  editSlide();
  try {
    for (const layer of layers) drawDevice(target, layer, 1, screenshot);
  } finally {
    prototype.drawImage = copy;
  }
  return copies;
};

const addFont = async (base64: string): Promise<boolean> => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return (await userFonts.add(bytes)).ok;
};

const bundledSizes = async (): Promise<Record<string, string>> => {
  const sizes: Record<string, string> = {};
  for (const { id, file } of elementPack.elements) {
    try {
      // A store of its own, so the page never holds more than one decoded picture.
      const bitmap = await elementImages(createAssetStore(decodeImage))(elementPack.id, id);
      sizes[file] = bitmap ? `${String(bitmap.width)}x${String(bitmap.height)}` : 'no picture';
      bitmap?.close();
    } catch (error) {
      sizes[file] = String(error);
    }
  }
  return sizes;
};

const harness: Harness = { renderFixture, renderThroughStore, exportThroughStore, placeScreenshots, runCommand, applyDeviceLayout, panelLayers, canvasesLeft, canvasesAfterSlides, screenshotCopies, securityViolations: () => [...securityViolations], attemptFetch, addFont, bundledSizes };
Object.assign(window, harness);
