import { interFaces, interFontId, interWeights } from '../../../src/renderer/assets/fonts/inter';
import { encodePng } from '../../../src/renderer/engine/png';
import { renderSlide, type Context2D, type Providers, type RenderWarning } from '../../../src/renderer/engine/render';
import type { Project } from '../../../src/shared/model/types';

/** `preview` draws into a page canvas, `export` into an OffscreenCanvas; both call the same renderSlide. */
export type RenderRequest = { project: Project; slideId: string; locale: string; width: number; height: number; path: 'preview' | 'export' };
/** `png` is base64 so it crosses the evaluate boundary as a plain string. */
export type RenderResult = { png: string; warnings: RenderWarning[] };
export type Harness = { renderFixture: (request: RenderRequest) => Promise<RenderResult> };

const fixtureImageHash = '5ca1ab1e'.repeat(8);

// A small landscape drawn in code: sky, sun and two hills.
const drawFixtureImage = (): ImageBitmap => {
  const canvas = new OffscreenCanvas(640, 400);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D context');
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
  return canvas.transferToImageBitmap();
};

let fontsReady: Promise<boolean> | undefined;

const loadInter = async (): Promise<boolean> => {
  const faces = interFaces.map((face) => new FontFace(interFontId, `url(${face.url})`, { weight: interWeights, unicodeRange: face.unicodeRange }));
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
  return true;
};

const providers: Providers = {
  image: (hash) => Promise.resolve(hash === fixtureImageHash ? drawFixtureImage() : null),
  font: (fontId) => (fontId === interFontId ? (fontsReady ??= loadInter()) : Promise.resolve(false)),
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
  const warnings = await renderSlide({ project: request.project, slideId: request.slideId, locale: request.locale, size, providers, context });
  const png = encodePng(context.getImageData(0, 0, size.width, size.height), { r: 0, g: 0, b: 0 });
  return { png: toBase64(png), warnings };
};

const harness: Harness = { renderFixture };
Object.assign(window, harness);
