import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzlibSync } from 'fflate';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { SizeSpec } from '../../src/shared/model/sizes';
import type { Layer, PanoramaFill, Project, Slide } from '../../src/shared/model/types';
import { addImportedFont } from './harness';
import type { Harness, RenderRequest } from './page/main';

// Set to a folder path to also save every slide at both target sizes for a visual check.
const shotsDir = process.env['RENDER_SHOTS_DIR'];
const exportSize = { width: 1080, height: 1920 };
const targetSizes = [{ width: 1320, height: 2868 }, exportSize];
const previewSize = { width: 330, height: 717 };

// The fixtures are checked against the schema and integrity rules by a unit test.
const loadFixture = async (name: string): Promise<Project> =>
  JSON.parse(await readFile(join(import.meta.dirname, '../fixtures/render', `${name}.json`), 'utf8')) as Project;

const targetSizesById: Partial<Record<string, { width: number; height: number }>> = Object.fromEntries(
  (JSON.parse(await readFile(join(import.meta.dirname, '../../src/shared/sizes.json'), 'utf8')) as { id: string; width: number; height: number }[]).map(({ id, width, height }) => [id, { width, height }]),
);

const projects = {
  backgrounds: await loadFixture('backgrounds'),
  text: await loadFixture('text'),
  devices: await loadFixture('devices'),
  elements: await loadFixture('elements'),
  strip: await loadFixture('strip'),
  fonts: await loadFixture('fonts'),
  type: await loadFixture('type'),
};

// Read as a file: Playwright's loader cannot import JSON without an import attribute.
const registrySizes = JSON.parse(await readFile(join(import.meta.dirname, '../../src/shared/sizes.json'), 'utf8')) as SizeSpec[];

const overflowLayerId = projects.text.slides[1]?.layers.find((layer) => layer.name === 'Too long')?.id;
const englishOnlyLayerId = projects.text.slides[0]?.layers.find((layer) => layer.name === 'English only')?.id;

const expectedWarnings = (fixture: keyof typeof projects, slideIndex: number, locale: string): unknown[] => {
  if (fixture === 'text' && slideIndex === 1) return [{ kind: 'text-overflow', layerId: overflowLayerId }];
  if (fixture === 'text' && locale === 'ar') return [{ kind: 'locale-fallback', layerId: englishOnlyLayerId }];
  return (projects[fixture].slides[slideIndex]?.layers ?? []).flatMap((layer) => {
    if (layer.type === 'device' && layer.screenshotAsset === null) return [{ kind: 'missing-screenshot', layerId: layer.id }];
    if (layer.type === 'element' && layer.elementId === 'not-in-pack') return [{ kind: 'missing-element', layerId: layer.id }];
    return [];
  });
};

const cases = Object.entries(projects).flatMap(([fixture, project]) =>
  project.slides.flatMap((slide, slideIndex) =>
    project.locales.map((locale) => ({
      label: `${fixture} / ${slide.name} / ${locale.code}`,
      file: `${fixture}-${slide.name.toLowerCase()}-${locale.code}`,
      project,
      slideId: slide.id,
      locale: locale.code,
      warnings: expectedWarnings(fixture as keyof typeof projects, slideIndex, locale.code),
    })),
  ),
);

type PngHeader = { width: number; height: number; bitDepth: number; colourType: number };

const readHeader = (png: Buffer): PngHeader => ({
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
  bitDepth: png.readUInt8(24),
  colourType: png.readUInt8(25),
});

// Reads back the RGB bytes written by the encoder, which uses the Up filter on every row.
const readPixels = (png: Buffer): Uint8Array => {
  const { width, height } = readHeader(png);
  const idat: Buffer[] = [];
  for (let offset = 8; offset < png.length; offset += 12 + png.readUInt32BE(offset)) {
    if (png.toString('latin1', offset + 4, offset + 8) === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + png.readUInt32BE(offset)));
  }
  const raw = unzlibSync(Buffer.concat(idat));
  const row = width * 3;
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) {
    for (let i = 0; i < row; i += 1) pixels[y * row + i] = ((raw[y * (row + 1) + 1 + i] ?? 0) + (y > 0 ? (pixels[(y - 1) * row + i] ?? 0) : 0)) & 0xff;
  }
  return pixels;
};

let app: ElectronApplication;
let page: Page;

const render = async (request: RenderRequest): Promise<{ png: Buffer; warnings: unknown[] }> => {
  const result = await page.evaluate((input) => (window as unknown as Harness).renderFixture(input), request);
  return { png: Buffer.from(result.png, 'base64'), warnings: result.warnings };
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  app = await electron.launch({ args: [join(import.meta.dirname, 'main.js')], chromiumSandbox: true });
  page = await app.firstWindow();
  await page.waitForFunction(() => 'renderFixture' in window);
  await addImportedFont(page);
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
});

test.afterAll(async () => {
  await app.close();
});

for (const { label, file, project, slideId, locale, warnings } of cases) {
  test(`${label}: writes an 8-bit RGB PNG of the exact target size`, async () => {
    for (const size of targetSizes) {
      const result = await render({ project, slideId, locale, ...size, path: 'export' });
      expect(readHeader(result.png)).toEqual({ ...size, bitDepth: 8, colourType: 2 });
      expect(result.warnings).toEqual(warnings);
      if (shotsDir) await writeFile(join(shotsDir, `${file}-${String(size.width)}x${String(size.height)}.png`), result.png);
    }
  });

  test(`${label}: gives identical bytes when rendered twice`, async () => {
    const request: RenderRequest = { project, slideId, locale, ...exportSize, path: 'export' };
    const first = await render(request);
    const second = await render(request);
    expect(second.png.equals(first.png)).toBe(true);
  });

  test(`${label}: gives identical bytes through the preview and export paths at one size`, async () => {
    const preview = await render({ project, slideId, locale, ...previewSize, path: 'preview' });
    const exported = await render({ project, slideId, locale, ...previewSize, path: 'export' });
    expect(readHeader(preview.png)).toEqual({ ...previewSize, bitDepth: 8, colourType: 2 });
    expect(exported.png.equals(preview.png)).toBe(true);
  });
}

test.describe('images from the asset store', () => {
  const storeCases = [
    { fixture: 'golden', slide: 'Photo' },
    { fixture: 'golden', slide: 'Tilted' },
    { fixture: 'golden', slide: 'Shore one' },
    { fixture: 'elements', slide: 'Elements' },
  ];
  for (const { fixture, slide } of storeCases) {
    test(`${fixture} / ${slide}: the app's preview gives the bytes of an export render, also when it reuses the background`, async () => {
      const project = await loadFixture(fixture);
      const slideId = project.slides.find((candidate) => candidate.name === slide)?.id ?? '';
      for (const size of [previewSize, exportSize]) {
        const result = await page.evaluate((input) => (window as unknown as Harness).renderThroughStore(input), { project, slideId, locale: 'en', ...size, sizeId: 'iphone-6.9' });
        const expected = await render({ project, slideId, locale: 'en', ...size, sizeId: 'iphone-6.9', path: 'export' });
        expect(result.warnings).toEqual(expected.warnings);
        expect(Buffer.from(result.preview, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
        expect(Buffer.from(result.previewAgain, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
      }
    });
  }
});

test('a screenshot imported onto a slide without a device: the preview gives the bytes of an export render', async () => {
  const golden = await loadFixture('golden');
  const glow = golden.slides.find((slide) => slide.name === 'Glow');
  if (!glow) throw new Error('The golden fixture must have a Glow slide');
  const screenshot = golden.assets.find((asset) => asset.sha256.startsWith('a11ce5ce'))?.sha256 ?? '';
  const project = await page.evaluate(
    ({ start, groupId, asset }) => {
      let next = 0;
      return (window as unknown as Harness).placeScreenshots(start, groupId, [{ asset, deviceId: 'generic-phone' }], ['Copy'], () => `placed-${String((next += 1))}`, 200);
    },
    { start: { ...golden, slides: [{ ...glow, layers: [] }] }, groupId: glow.groupId, asset: screenshot },
  );
  expect(project.slides[0]?.layers).toMatchObject([{ type: 'device', deviceId: 'generic-phone', screenshotAsset: screenshot }]);
  for (const size of [previewSize, exportSize]) {
    const result = await page.evaluate((input) => (window as unknown as Harness).renderThroughStore(input), { project, slideId: glow.id, locale: 'en', ...size, sizeId: 'iphone-6.9' });
    expect(result.warnings).toEqual([]);
    expect(Buffer.from(result.preview, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
    expect(Buffer.from(result.previewAgain, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
  }
});

test('a text layer too long for its box produces an overflow warning', async () => {
  const slideId = projects.text.slides[1]?.id ?? '';
  for (const locale of ['en', 'ar']) {
    const { warnings } = await render({ project: projects.text, slideId, locale, ...previewSize, path: 'export' });
    expect(warnings).toContainEqual({ kind: 'text-overflow', layerId: overflowLayerId });
  }
});

test('an image background darkened fully is black across the whole target', async () => {
  const project = structuredClone(projects.backgrounds);
  const slide = project.slides[4];
  if (slide?.background.type !== 'image') throw new Error('The fifth backgrounds slide must have an image background');
  slide.background = { ...slide.background, darken: 1, blur: 0 };
  delete slide.background.grain;
  slide.layers = [];
  for (const size of [previewSize, exportSize]) {
    const { png, warnings } = await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' });
    expect(warnings).toEqual([]);
    expect(readPixels(png).every((value) => value === 0)).toBe(true);
  }
});

const designSize = { width: 1320, height: 2868 };

const pixelAt = (png: Buffer, x: number, y: number): number[] => {
  const offset = (y * readHeader(png).width + x) * 3;
  return [...readPixels(png).subarray(offset, offset + 3)];
};

const layerBase = { rotation: 0, opacity: 1, locked: false, hidden: false };

const rect = (id: string, x: number, y: number, size: number, fill: string): Layer =>
  ({ ...layerBase, id, name: id, x, y, w: size, h: size, type: 'shape', kind: 'rect', fill });

// One slide on a solid background in the backgrounds fixture's design space.
const singleSlide = (colour: string, layers: Layer[]): { project: Project; slideId: string } => {
  const project = structuredClone(projects.backgrounds);
  const slide = project.slides[0];
  if (!slide) throw new Error('The backgrounds fixture needs a slide');
  project.slides = [{ ...slide, background: { type: 'solid', colour }, layers }];
  return { project, slideId: slide.id };
};

const groupOf = (extra: Partial<Layer>, children: string[]): Layer =>
  ({ ...layerBase, id: 'group', name: 'group', x: 100, y: 100, w: 900, h: 900, type: 'group', children, ...extra }) as Layer;

test.describe('a group', () => {
  const overlap = [rect('red', 100, 100, 600, '#FF0000'), rect('blue', 400, 400, 600, '#0000FF')];

  const cases = [
    ['at half opacity hides the children under each other', '#FFFFFF', { opacity: 0.5 }, [650, 650], [127, 127, 255]],
    ['casts one shadow for all its children', '#FFFFFF', { shadow: { colour: '#000000', blur: 0, offsetX: 50, offsetY: 50 } }, [1020, 1020], [0, 0, 0]],
    ['blends with the slide below as one image', '#808080', { blendMode: 'multiply' }, [200, 200], [128, 0, 0]],
  ] as const;
  for (const [name, background, extra, [x, y], expected] of cases) {
    test(name, async () => {
      const { project, slideId } = singleSlide(background, [...overlap, groupOf(extra, ['red', 'blue'])]);
      const { png, warnings } = await render({ project, slideId, locale: 'en', ...designSize, path: 'export' });
      expect(warnings).toEqual([]);
      pixelAt(png, x, y).forEach((value, i) => { expect(Math.abs(value - (expected[i] ?? 0))).toBeLessThanOrEqual(1); });
    });
  }

  test('that lists a missing child or itself draws the rest and warns', async () => {
    const { project, slideId } = singleSlide('#FFFFFF', [...overlap, groupOf({}, ['red', 'gone', 'group', 'blue'])]);
    const { png, warnings } = await render({ project, slideId, locale: 'en', ...designSize, path: 'export' });
    expect(warnings).toEqual([
      { kind: 'invalid-group-child', layerId: 'group' },
      { kind: 'invalid-group-child', layerId: 'group' },
    ]);
    expect(pixelAt(png, 200, 200)).toEqual([255, 0, 0]);
    expect(pixelAt(png, 900, 900)).toEqual([0, 0, 255]);
  });
});

test('a rotated overflowing text layer gives identical bytes through the preview and export paths', async () => {
  const project = structuredClone(projects.text);
  const layer = project.slides[1]?.layers.find((candidate) => candidate.id === overflowLayerId);
  if (!layer) throw new Error('The text fixture needs its overflow layer');
  layer.rotation = 7;
  const slideId = project.slides[1]?.id ?? '';
  for (const size of [previewSize, exportSize]) {
    const preview = await render({ project, slideId, locale: 'en', ...size, path: 'preview' });
    const exported = await render({ project, slideId, locale: 'en', ...size, path: 'export' });
    expect(exported.png.equals(preview.png)).toBe(true);
  }
});

test('a text whose imported font is missing draws in the default font and warns, the same through preview and export', async () => {
  const project = structuredClone(projects.type);
  const slide = project.slides.find((candidate) => candidate.name === 'Imported');
  const layer = slide?.layers[0];
  if (!slide || layer?.type !== 'text') throw new Error('The type fixture needs its imported font text');
  const request = { project, slideId: slide.id, locale: 'en', ...exportSize };
  layer.fontId = `user-${'0'.repeat(64)}`;
  const missing = await render({ ...request, path: 'export' });
  const preview = await render({ ...request, path: 'preview' });
  layer.fontId = 'inter';
  const fallback = await render({ ...request, path: 'export' });
  expect(missing.warnings).toEqual([{ kind: 'missing-font', layerId: layer.id }]);
  expect(preview.png.equals(missing.png)).toBe(true);
  expect(missing.png.equals(fallback.png)).toBe(true);
});

const slideNamed = (project: Project, name: string): Slide => {
  const slide = project.slides.find((candidate) => candidate.name === name);
  if (!slide) throw new Error(`No slide named ${name}`);
  return slide;
};

const magenta = (pixel: number[]): boolean => Math.min(pixel[0] ?? 0, pixel[2] ?? 0) - (pixel[1] ?? 0) > 40;

test.describe('a device', () => {
  test('tilted shows no line of background through its body', async () => {
    const project = projects.devices;
    const slide = slideNamed(project, 'Tilted');
    const layer = slide.layers[0];
    if (!layer) throw new Error('The tilted slide needs its device');
    for (const size of [designSize, exportSize, previewSize]) {
      const { png } = await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' });
      const scale = Math.min(size.width / designSize.width, size.height / designSize.height);
      const offsetX = (size.width - designSize.width * scale) / 2;
      const offsetY = (size.height - designSize.height * scale) / 2;
      const pixels = readPixels(png);
      let seams = 0;
      // The middle half of the box across and the middle three fifths down stay inside the tilted body.
      for (let y = Math.ceil(offsetY + (layer.y + layer.h * 0.2) * scale); y < offsetY + (layer.y + layer.h * 0.8) * scale; y += 1) {
        for (let x = Math.ceil(offsetX + (layer.x + layer.w * 0.25) * scale); x < offsetX + (layer.x + layer.w * 0.75) * scale; x += 1) {
          const i = (y * size.width + x) * 3;
          if (magenta([...pixels.subarray(i, i + 3)])) seams += 1;
        }
      }
      expect(seams).toBe(0);
    }
  });

  test('in 3d with no tilt gives the same pixels as flat', async () => {
    const project = structuredClone(projects.devices);
    const slide = slideNamed(project, 'Tilted');
    const layer = slide.layers[0];
    if (layer?.type !== 'device') throw new Error('The tilted slide needs its device');
    layer.tilt = { x: 0, y: 0 };
    const tilted = await render({ project, slideId: slide.id, locale: 'en', ...exportSize, path: 'export' });
    layer.style = 'flat';
    const flat = await render({ project, slideId: slide.id, locale: 'en', ...exportSize, path: 'export' });
    expect(tilted.png.equals(flat.png)).toBe(true);
  });

  test('with an unknown device or finish draws the first one and warns', async () => {
    const project = structuredClone(projects.devices);
    const slide = slideNamed(project, 'Flat');
    const layer = slide.layers[0];
    if (layer?.type !== 'device') throw new Error('The flat slide needs its device');
    const known = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
    layer.deviceId = 'no-such-device';
    layer.finishId = 'no-such-finish';
    const unknown = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
    expect(unknown.warnings).toEqual([
      { kind: 'unknown-device', layerId: layer.id },
      { kind: 'unknown-finish', layerId: layer.id },
    ]);
    expect(unknown.png.equals(known.png)).toBe(true);
  });
});

test('a badge falls back to the default locale and warns', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Badges');
  const layer = slide.layers[0];
  if (layer?.type !== 'badge') throw new Error('The badges slide needs a badge first');
  delete layer.label['de'];
  const { warnings } = await render({ project, slideId: slide.id, locale: 'de', ...previewSize, path: 'export' });
  expect(warnings).toEqual([{ kind: 'locale-fallback', layerId: layer.id }]);
});

test('a tinted element takes the tint colour and keeps its transparent ground', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Elements');
  const tinted = slide.layers.find((layer) => layer.name === 'Tinted leaf');
  if (!tinted) throw new Error('The elements slide needs its tinted leaf');
  slide.layers = [tinted];
  const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
  const centreX = tinted.x + tinted.w / 2;
  const centreY = tinted.y + tinted.h / 2;
  expect(pixelAt(png, centreX, centreY)).toEqual([0x3a, 0x7b, 0xd5]);
  expect(pixelAt(png, tinted.x + 5, tinted.y + 5)).toEqual([0xf7, 0xf4, 0xec]);
});

test('an unknown pattern fills the ground colour and warns', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Dots');
  if (slide.background.type !== 'pattern') throw new Error('The dots slide needs a pattern');
  slide.background.patternId = 'no-such-pattern';
  const { png, warnings } = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
  expect(warnings).toEqual([{ kind: 'unknown-pattern' }]);
  expect(readPixels(png).every((value, i) => value === [0x0b, 0x39, 0x54][i % 3])).toBe(true);
});

test('a pattern scale far below the schema minimum draws as the minimum', async () => {
  for (const name of ['Dots', 'Stripes', 'Grid']) {
    const project = structuredClone(projects.elements);
    const slide = slideNamed(project, name);
    if (slide.background.type !== 'pattern') throw new Error(`The ${name} slide needs a pattern`);
    slide.background.scale = 0.1;
    const minimum = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
    slide.background.scale = 1e-6;
    const tiny = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
    expect(tiny.warnings).toEqual([]);
    expect(tiny.png.equals(minimum.png)).toBe(true);
  }
});

// Share of pixels in `flipped` that differ by more than two levels from the pixel mirrored across the vertical centre line of `plain`.
const unmirroredShare = (plain: Buffer, flipped: Buffer): number => {
  const { width, height } = readHeader(plain);
  const a = readPixels(plain);
  const b = readPixels(flipped);
  let different = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      const j = (y * width + (width - 1 - x)) * 3;
      if ([0, 1, 2].some((c) => Math.abs((a[j + c] ?? 0) - (b[i + c] ?? 0)) > 2)) different += 1;
    }
  }
  return different / (width * height);
};

const shapeLayer = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Extract<Layer, { type: 'shape' }>>): Layer =>
  ({ ...layerBase, id, name: id, x, y, w, h, type: 'shape', kind: 'arrow', fill: '#3D5AFE', ...extra });

test.describe('a flip', () => {
  test('mirrors a layer about its own centre', async () => {
    const arrow = shapeLayer('arrow', 360, 1000, 600, 300, { cornerRadius: 20, rotation: 15 });
    const plain = await render({ ...singleSlide('#FFFFFF', [arrow]), locale: 'en', ...designSize, path: 'export' });
    const flipped = await render({ ...singleSlide('#FFFFFF', [{ ...arrow, flipX: true, rotation: -15 }]), locale: 'en', ...designSize, path: 'export' });
    expect(flipped.warnings).toEqual([]);
    expect(unmirroredShare(plain.png, flipped.png)).toBeLessThan(0.0005);
  });

  test('mirrors the children of a group as one unit', async () => {
    // The group is centred on the slide, so mirroring it matches mirroring the whole slide.
    const children = [shapeLayer('arrow', 260, 900, 500, 260, {}), shapeLayer('dot', 860, 1300, 200, 200, { kind: 'blob', blobSeed: 5, fill: '#FF8A65' })];
    const group: Layer = { ...layerBase, id: 'group', name: 'group', x: 260, y: 900, w: 800, h: 600, type: 'group', children: ['arrow', 'dot'] };
    const plain = await render({ ...singleSlide('#FFFFFF', [...children, group]), locale: 'en', ...designSize, path: 'export' });
    const flipped = await render({ ...singleSlide('#FFFFFF', [...children, { ...group, flipX: true }]), locale: 'en', ...designSize, path: 'export' });
    expect(unmirroredShare(plain.png, flipped.png)).toBeLessThan(0.0005);
  });
});

test('a ring leaves its hole showing the slide below', async () => {
  const ring = shapeLayer('ring', 360, 1000, 600, 600, { kind: 'ring', ringThickness: 0.3, fill: '#2EC4B6' });
  const { png } = await render({ ...singleSlide('#FFFFFF', [ring]), locale: 'en', ...designSize, path: 'export' });
  expect(pixelAt(png, 660, 1300)).toEqual([255, 255, 255]);
  expect(pixelAt(png, 380, 1300)).toEqual([0x2e, 0xc4, 0xb6]);
  expect(pixelAt(png, 520, 1300)).toEqual([255, 255, 255]);
});

test('a badge of an unknown type or variant draws a fallback and warns', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Badges');
  const badge = slide.layers.find((layer) => layer.type === 'badge' && layer.badgeType === 'rank');
  if (badge?.type !== 'badge') throw new Error('The badges slide needs a rank badge');
  slide.layers = [badge];
  const rank = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
  expect(rank.warnings).toEqual([]);
  slide.layers = [{ ...badge, badgeType: 'ribbon' }];
  const unknown = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
  expect(unknown.png.equals(rank.png)).toBe(true);
  expect(unknown.warnings).toEqual([{ kind: 'unknown-badge', layerId: badge.id }]);
  slide.layers = [{ ...badge, variant: 'glossy' }];
  const glossy = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
  expect(glossy.warnings).toEqual([{ kind: 'unknown-badge', layerId: badge.id }]);
});

test.describe('a badge or shape in a degenerate box', () => {
  const badgeTypes = ['rating', 'rank', 'award', 'downloads', 'review', 'editors-choice', 'new', 'price', 'ribbon'];
  const variants = ['filled', 'outline', 'glossy'];
  const shapeKinds = ['rect', 'ellipse', 'line', 'star', 'arrow', 'blob', 'ring', 'burst'] as const;
  const boxes = [[1, 1], [2, 2], [100, 1], [1, 100], [3, 100], [100, 1.4], [0, 0], [0, 300], [300, 0], [5, 900], [900, 5]] as const;

  for (const [w, h] of boxes) {
    for (const rotation of [0, 37]) {
      test(`at ${String(w)}x${String(h)} turned ${String(rotation)} draws without throwing and paints only inside its box`, async () => {
        const kinds: Partial<Layer>[] = [
          ...badgeTypes.flatMap((badgeType) =>
            variants.map((variant) => ({
              type: 'badge' as const,
              badgeType,
              variant,
              value: { en: '4.8' },
              label: { en: 'Loved by sailors' },
              colours: { background: '#3D5AFE', foreground: '#111111' },
            })),
          ),
          ...shapeKinds.map((kind) => ({ type: 'shape' as const, kind, fill: '#FF0000', cornerRadius: 100_000 })),
        ];
        // Spread the layers across the long side of the box, so each stays on the slide.
        const layers = kinds.map((kind, index) => {
          const step = index / kinds.length;
          const cx = w >= h ? 660 : 40 + step * 1240;
          const cy = w >= h ? 100 + step * 2700 : 1434;
          return { ...layerBase, id: `layer-${String(index)}`, name: 'layer', x: cx - w / 2, y: cy - h / 2, w, h, rotation, ...kind } as Layer;
        });
        const { png } = await render({ ...singleSlide('#FFFFFF', layers), locale: 'en', ...designSize, path: 'export' });
        const turn = (rotation * Math.PI) / 180;
        const reach = { x: (Math.abs(Math.cos(turn)) * w + Math.abs(Math.sin(turn)) * h) / 2, y: (Math.abs(Math.sin(turn)) * w + Math.abs(Math.cos(turn)) * h) / 2 };
        // The turned box of each layer, widened by one pixel for antialiasing.
        const areas = layers.map((layer) => {
          const cx = layer.x + w / 2;
          const cy = layer.y + h / 2;
          return { left: Math.floor(cx - reach.x) - 1, right: Math.ceil(cx + reach.x) + 1, top: Math.floor(cy - reach.y) - 1, bottom: Math.ceil(cy + reach.y) + 1 };
        });
        const pixels = readPixels(png);
        const strays: string[] = [];
        for (let y = 0; y < designSize.height; y += 1) {
          for (let x = 0; x < designSize.width; x += 1) {
            const i = (y * designSize.width + x) * 3;
            if ((pixels[i] ?? 0) === 255 && (pixels[i + 1] ?? 0) === 255 && (pixels[i + 2] ?? 0) === 255) continue;
            if (!areas.some((area) => x >= area.left && x < area.right && y >= area.top && y < area.bottom)) strays.push(`${String(x)},${String(y)}`);
          }
        }
        expect(strays.slice(0, 10)).toEqual([]);
      });
    }
  }
});

test.describe('a strip of slides', () => {
  const stripProject = projects.strip;
  const design = stripProject.sizeGroups[0]?.designSpace ?? designSize;

  // The strip drawn as one wide slide; it keeps the first slide's id because that seeds the panorama's grain.
  const wideRender = async (project: Project, size: { width: number; height: number }): Promise<Buffer> => {
    const wide = structuredClone(project);
    const count = wide.slides.length;
    const first = wide.slides[0];
    const fill = wide.panoramas[0]?.background;
    const group = wide.sizeGroups[0];
    if (!first || !fill || !group) throw new Error('The strip fixture needs slides, a panorama and a size group');
    group.designSpace = { width: design.width * count, height: design.height };
    const layers = project.slides.flatMap((slide, index) => slide.layers.map((layer) => ({ ...layer, x: layer.x + index * design.width, spanSlides: false })));
    wide.slides = [{ ...first, background: fill, layers }];
    const { png, warnings } = await render({ project: wide, slideId: first.id, locale: 'en', width: size.width * count, height: size.height, path: 'export' });
    expect(warnings).toEqual([]);
    return png;
  };

  // Places the slide renders side by side, row by row, as RGB bytes.
  const joinedRender = async (project: Project, size: { width: number; height: number }): Promise<Buffer> => {
    const slides = await Promise.all(project.slides.map(async (slide) => readPixels((await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' })).png)));
    const row = size.width * 3;
    const joined = Buffer.alloc(row * slides.length * size.height);
    for (let y = 0; y < size.height; y += 1) slides.forEach((pixels, i) => { joined.set(pixels.subarray(y * row, (y + 1) * row), (y * slides.length + i) * row); });
    return joined;
  };

  // Largest channel difference, bytes that differ, and pixels that differ by more than one level.
  const compare = (joined: Uint8Array, wide: Uint8Array): { largest: number; differing: number; edgePixels: number } => {
    expect(joined.length).toBe(wide.length);
    let largest = 0;
    let differing = 0;
    let edgePixels = 0;
    for (let i = 0; i < joined.length; i += 3) {
      let pixel = 0;
      for (let c = i; c < i + 3; c += 1) {
        const delta = Math.abs((joined[c] ?? 0) - (wide[c] ?? 0));
        if (delta > 0) differing += 1;
        pixel = Math.max(pixel, delta);
      }
      if (pixel > 1) edgePixels += 1;
      largest = Math.max(largest, pixel);
    }
    return { largest, differing, edgePixels };
  };

  for (const size of [exportSize, { width: 450, height: 1000 }]) {
    test(`sharing a panorama joins with no seam at ${String(size.width)}x${String(size.height)}`, async () => {
      const project = structuredClone(stripProject);
      for (const slide of project.slides) slide.layers = [];
      const { largest, differing } = compare(await joinedRender(project, size), readPixels(await wideRender(project, size)));
      // Canvas evaluates gradients in single precision, so under a translation of whole pixels an isolated channel can round one level apart.
      expect(largest).toBeLessThanOrEqual(1);
      expect(differing).toBeLessThan((size.width * 3 * size.height * 3) / 100_000);
    });
  }

  for (const size of [{ width: 500, height: 1000 }, design]) {
    test(`with spanned layers joins into the strip render at ${String(size.width)}x${String(size.height)}`, async () => {
      const { edgePixels } = compare(await joinedRender(stripProject, size), readPixels(await wideRender(stripProject, size)));
      // Rotated and curved edges, flattened under a translation of whole pixels, can anti-alias a few isolated pixels apart;
      // a seam would differ along a whole column, at least one slide height of pixels.
      expect(edgePixels).toBeLessThan(size.height / 2);
    });
  }

  // A panorama made the way the Background section makes one, exported at every target size of its group.
  const madePanorama = async (): Promise<Project> => {
    const start = structuredClone(stripProject);
    start.panoramas = [];
    for (const slide of start.slides) {
      slide.layers = [];
      slide.background = { type: 'solid', colour: '#FFFFFF' };
    }
    const background: PanoramaFill = { type: 'mesh', base: '#FFF4E8', grain: 0.05, glows: [{ colour: '#FFB27A', x: 0.1, y: 0.2, radius: 0.6, opacity: 0.9 }, { colour: '#7FD1AE', x: 0.85, y: 0.75, radius: 0.55, opacity: 0.8 }] };
    const made = await page.evaluate(
      ({ project, slideIds, fill }) => (window as unknown as Harness).runCommand(project, { type: 'createPanorama', slideIds, background: fill }),
      { project: start, slideIds: start.slides.map((slide) => slide.id), fill: background },
    );
    expect(made.panoramas).toHaveLength(1);
    expect(made.slides.every((slide) => slide.background.type === 'panorama')).toBe(true);
    return made;
  };

  for (const sizeId of stripProject.sizeGroups[0]?.targetSizeIds ?? []) {
    test(`a panorama made across three slides joins with no seam when exported at ${sizeId}`, async () => {
      const project = await madePanorama();
      const size = targetSizesById[sizeId];
      if (!size) throw new Error(`No size ${sizeId}`);
      const { largest, differing } = compare(await joinedRender(project, size), readPixels(await wideRender(project, size)));
      expect(largest).toBeLessThanOrEqual(1);
      expect(differing).toBeLessThan((size.width * 3 * size.height * 3) / 100_000);
      for (const [index, slide] of project.slides.entries()) {
        if (shotsDir) await writeFile(join(shotsDir, `made-panorama-${sizeId}-${String(index + 1)}.png`), (await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' })).png);
        const result = await page.evaluate((input) => (window as unknown as Harness).renderThroughStore(input), { project, slideId: slide.id, locale: 'en', ...previewSize, sizeId });
        expect(Buffer.from(result.preview, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
      }
    });
  }

  test('keeps a spanned layer its width across the seam when the content is letterboxed sideways', async () => {
    const project = structuredClone(stripProject);
    const panorama = project.panoramas[0];
    const [first, second] = project.slides;
    if (!panorama || !first || !second) throw new Error('The strip fixture needs a panorama and two slides');
    panorama.background = { type: 'solid', colour: '#000000' };
    project.slides = [first, second];
    second.layers = [];
    first.layers = [{ ...layerBase, id: 'bar', name: 'bar', x: 900, y: 1000, w: 200, h: 200, type: 'shape', kind: 'rect', fill: '#FFFFFF', spanSlides: true }];
    // 1080x1920 fits a 1000x2000 design at 0.96 with 60 pixels left over at each side.
    const row = 1000;
    const lit = await Promise.all(
      project.slides.map(async (slide) => {
        const { png } = await render({ project, slideId: slide.id, locale: 'en', ...exportSize, path: 'export' });
        const red = readPixels(png).filter((_, i) => i % 3 === 0);
        return red.subarray(row * exportSize.width, (row + 1) * exportSize.width).filter((value) => value > 127).length;
      }),
    );
    expect(lit.reduce((sum, count) => sum + count, 0)).toBeCloseTo(200 * 0.96, -1);
  });

  for (const size of [designSize, { width: 2064, height: 2752 }]) {
    test(`carries a spanned shadow across the seam when the box stops short of it at ${String(size.width)}x${String(size.height)}`, async () => {
      const project = structuredClone(stripProject);
      const panorama = project.panoramas[0];
      const [first, second] = project.slides;
      if (!panorama || !first || !second) throw new Error('The strip fixture needs a panorama and two slides');
      panorama.background = { type: 'solid', colour: '#F7F4EC' };
      project.slides = [first, second];
      second.layers = [];
      // Slides sit one visible width apart; the box ends 20 units before the seam and its shadow reaches over it.
      const scale = Math.min(size.width / design.width, size.height / design.height);
      const sideways = (size.width - design.width * scale) / 2 / scale;
      const slideWidth = size.width / scale;
      const shadow = { colour: '#000000AA', blur: 60, offsetX: 20, offsetY: 0 };
      const bar: Layer = { ...layerBase, id: 'bar', name: 'bar', x: slideWidth - sideways - 220, y: 300, w: 200, h: 1400, type: 'shape', kind: 'rect', fill: '#2E86AB', shadow, spanSlides: true };
      first.layers = [bar];
      const slides = await Promise.all(project.slides.map(async (slide) => readPixels((await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' })).png)));
      const wide = structuredClone(project);
      const group = wide.sizeGroups[0];
      if (!group || !wide.slides[0]) throw new Error('The strip fixture needs a size group');
      group.designSpace = { width: slideWidth * 2, height: design.height };
      wide.slides = [{ ...wide.slides[0], background: panorama.background, layers: [{ ...bar, x: bar.x + sideways, spanSlides: false }] }];
      const strip = readPixels((await render({ project: wide, slideId: first.id, locale: 'en', width: size.width * 2, height: size.height, path: 'export' })).png);
      let edgePixels = 0;
      for (let y = 0; y < size.height; y += 1) {
        for (const [pixels, x, stripX] of [[slides[0], size.width - 1, size.width - 1], [slides[1], 0, size.width]] as const) {
          let delta = 0;
          for (let c = 0; c < 3; c += 1) delta = Math.max(delta, Math.abs((pixels?.[(y * size.width + x) * 3 + c] ?? 0) - (strip[(y * size.width * 2 + stripX) * 3 + c] ?? 0)));
          if (delta > 1) edgePixels += 1;
        }
      }
      expect(edgePixels).toBeLessThan(size.height / 2);
    });
  }

  for (const patternId of ['dots', 'stripes', 'grid']) {
    for (const scale of [0.1, 0.2, 0.37, 1, 2.6, 10]) {
      test(`sharing a ${patternId} pattern at scale ${String(scale)} joins within one level of the strip render at every registry size`, async () => {
        test.setTimeout(240_000);
        const project = structuredClone(stripProject);
        const panorama = project.panoramas[0];
        if (!panorama) throw new Error('The strip fixture needs a panorama');
        panorama.background = { type: 'pattern', patternId, scale, opacity: 0.6, colours: ['#0B3954', '#BFD7EA'] };
        for (const slide of project.slides) slide.layers = [];
        for (const { id, width, height } of registrySizes) {
          const size = { width, height };
          const { largest } = compare(await joinedRender(project, size), readPixels(await wideRender(project, size)));
          expect.soft(largest, `largest channel difference at ${id}`).toBeLessThanOrEqual(1);
        }
      });
    }
  }

  test('of one slide draws the panorama like a plain background', async () => {
    const project = structuredClone(stripProject);
    const [first] = project.slides;
    const fill = project.panoramas[0]?.background;
    if (!first || !fill) throw new Error('The strip fixture needs a slide and a panorama');
    first.layers = [];
    project.slides = [first];
    const panorama = await render({ project, slideId: first.id, locale: 'en', ...exportSize, path: 'export' });
    first.background = fill;
    const plain = await render({ project, slideId: first.id, locale: 'en', ...exportSize, path: 'export' });
    expect(panorama.png.equals(plain.png)).toBe(true);
  });

  test('with a missing panorama draws a solid fallback and warns', async () => {
    const project = structuredClone(stripProject);
    project.panoramas = [];
    const [first] = project.slides;
    if (!first) throw new Error('The strip fixture needs a slide');
    first.layers = [];
    const { png, warnings } = await render({ project, slideId: first.id, locale: 'en', ...previewSize, path: 'export' });
    expect(warnings).toContainEqual({ kind: 'missing-panorama' });
    expect(readPixels(png).every((value) => value === 0)).toBe(true);
  });
});
