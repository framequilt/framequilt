import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzlibSync } from 'fflate';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Device, DevicePack } from '../../src/shared/devices/devices';
import type { SizeSpec } from '../../src/shared/model/sizes';
import type { DeviceLayer, Layer, PanoramaFill, Project, Slide } from '../../src/shared/model/types';
import { deviceLimits, sparseDeviceFilled } from './device-limits';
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
const devicePack = JSON.parse(await readFile(join(import.meta.dirname, '../../src/shared/devices/generic.json'), 'utf8')) as DevicePack;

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

/** Starts the page again, so nothing it kept from earlier draws, such as a device's picture, can stand in for a draw. */
const forgetDraws = async (): Promise<void> => {
  await page.reload();
  await page.waitForFunction(() => 'renderFixture' in window);
  await addImportedFont(page);
};

type StoreRequest = Omit<RenderRequest, 'path'>;
// The preview and the export of a slide, each drawn by a page that has not drawn it before.
const throughStoreAndExport = async (request: StoreRequest) => {
  await forgetDraws();
  const preview = await page.evaluate((input) => (window as unknown as Harness).renderThroughStore(input), request);
  await forgetDraws();
  return { ...preview, ...(await page.evaluate((input) => (window as unknown as Harness).exportThroughStore(input), request)) };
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
    await forgetDraws();
    const second = await render(request);
    expect(second.png.equals(first.png)).toBe(true);
  });

  test(`${label}: gives identical bytes through the preview and export paths at one size`, async () => {
    const preview = await render({ project, slideId, locale, ...previewSize, path: 'preview' });
    await forgetDraws();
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
    { fixture: 'elements', slide: 'Objects' },
  ];
  for (const { fixture, slide } of storeCases) {
    test(`${fixture} / ${slide}: the app's preview gives the bytes of an export render, also when it reuses the background`, async () => {
      const project = await loadFixture(fixture);
      const slideId = project.slides.find((candidate) => candidate.name === slide)?.id ?? '';
      for (const size of [previewSize, exportSize]) {
        const result = await throughStoreAndExport({ project, slideId, locale: 'en', ...size, sizeId: 'iphone-6.9' });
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
    const result = await throughStoreAndExport({ project, slideId: glow.id, locale: 'en', ...size, sizeId: 'iphone-6.9' });
    expect(result.warnings).toEqual([]);
    expect(Buffer.from(result.preview, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
    expect(Buffer.from(result.previewAgain, 'base64').equals(Buffer.from(result.exported, 'base64'))).toBe(true);
  }
});

test.describe('a device placed by the panel', () => {
  const deviceSlide = async (design: { width: number; height: number }): Promise<{ project: Project; slideId: string; layer: DeviceLayer }> => {
    const golden = await loadFixture('golden');
    const slide = golden.slides.find((candidate) => candidate.name === 'Glow');
    const screenshot = golden.assets.find((asset) => asset.sha256.startsWith('a11ce5ce'))?.sha256;
    const template = projects.devices.slides.flatMap((candidate) => candidate.layers).find((layer) => layer.type === 'device');
    if (!slide || !screenshot || !template) throw new Error('The fixtures need a Glow slide, a screenshot and a device');
    const layer: DeviceLayer = { ...template, deviceId: 'phone-6-9-island', finishId: 'dune', screenshotAsset: screenshot, glare: true, frameShadow: true };
    delete layer.shadow;
    const project = { ...golden, sizeGroups: golden.sizeGroups.map((group) => ({ ...group, designSpace: design })), slides: [{ ...slide, layers: [layer] }] };
    return { project, slideId: slide.id, layer };
  };
  const throughStore = async (project: Project, slideId: string, size: { width: number; height: number }) => {
    const { preview, previewAgain, draft, afterDraft, exported } = await throughStoreAndExport({ project, slideId, locale: 'en', ...size });
    expect(previewAgain === exported && preview === exported, 'preview gives the bytes of the export').toBe(true);
    expect(draft === exported, 'the draft is a cheaper picture').toBe(false);
    expect(afterDraft === exported, 'the picture after a drag gives the bytes of the export').toBe(true);
  };

  for (const presetId of ['centre', 'angled-pair', 'cropped-bottom', 'floating', 'duo']) {
    test(`the ${presetId} layout gives the same bytes through preview, after a drag, and export, on a portrait and a landscape slide`, async () => {
      for (const [design, size] of [
        [{ width: 1320, height: 2868 }, { width: 660, height: 1434 }],
        [{ width: 2853, height: 2007 }, { width: 951, height: 669 }],
      ] as const) {
        const start = await deviceSlide(design);
        const project = await page.evaluate(([input, id, preset]) => (window as unknown as Harness).applyDeviceLayout(input, id, preset), [start.project, start.slideId, presetId] as const);
        expect(project.slides[0]?.layers).toHaveLength(['angled-pair', 'duo'].includes(presetId) ? 2 : 1);
        await throughStore(project, start.slideId, size);
      }
    });
  }

  for (const [name, tilt] of [['lowest', { x: -35, y: -35 }], ['highest', { x: 35, y: 35 }]] as const) {
    test(`the ${name} tilt on both axes gives the same bytes through preview, after a drag, and export`, async () => {
      const { project, slideId, layer } = await deviceSlide({ width: 1320, height: 2868 });
      const [slide] = project.slides;
      if (!slide) throw new Error('no slide');
      await throughStore({ ...project, slides: [{ ...slide, layers: [{ ...layer, x: 132, y: 358, w: 1056, h: 2152, style: '3d', tilt }] }] }, slideId, { width: 660, height: 1434 });
    });
  }

  test('frees every working canvas when the draw ends, also when it fails part way', async () => {
    const { layer } = await deviceSlide({ width: 1320, height: 2868 });
    const draw = (tiltX: number, stop: { failAt?: number; closedScreenshot?: boolean }, extra: Partial<DeviceLayer> = {}) =>
      page.evaluate(([input, options]) => (window as unknown as Harness).canvasesLeft([input], options), [{ ...layer, deviceId: 'watch', x: 0, y: 0, w: 400, h: 800, style: '3d', tilt: { x: tiltX, y: 11 }, ...extra } satisfies DeviceLayer, stop] as const);
    await forgetDraws();
    // Four stay: the frame under the screenshot, the one over it, the turned sides, and the finished device.
    const whole = await draw(1, {});
    expect(whole).toMatchObject({ left: 4, threw: false });
    // Another zoom, so the screenshot is copied again onto the kept frame.
    expect(await draw(1, { closedScreenshot: true }, { screenshotScale: 2 })).toMatchObject({ left: 0, threw: true });
    // Another tilt each time, so the frame is painted again and the failure falls in every step of it.
    for (let failAt = 2; failAt <= whole.made; failAt += 1) {
      const failed = await draw(failAt + 1, { failAt });
      expect(failed.threw, `canvas ${String(failAt)}`).toBe(true);
      // Once the frame is painted the store owns its three canvases.
      expect([0, 3], `canvas ${String(failAt)}`).toContain(failed.left);
    }
    expect((await draw(2 + 1, {})).left).toBe(4);
  });

  test('keeps at most 48 MB of canvases alive however many devices were drawn', async () => {
    const { layer } = await deviceSlide({ width: 1320, height: 2868 });
    await forgetDraws();
    const layers = Array.from({ length: 40 }, (_, index): DeviceLayer => ({ ...layer, deviceId: 'watch', x: 0, y: 0, w: 400, h: 800, style: '3d', tilt: { x: index - 20, y: 11 } }));
    const { bytes, threw } = await page.evaluate((input) => (window as unknown as Harness).canvasesLeft(input, {}), layers);
    expect(threw).toBe(false);
    // 32 MB of painted frames and 16 MB of finished devices.
    expect(bytes).toBeLessThanOrEqual(48 * 1024 * 1024);
  });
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
    await forgetDraws();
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
    await forgetDraws();
    const flat = await render({ project, slideId: slide.id, locale: 'en', ...exportSize, path: 'export' });
    expect(tilted.png.equals(flat.png)).toBe(true);
  });

  // Images the harness draws: a run tracker screen at the 6.3 inch store size, another screen of the same size, and a green disc on a white square.
  const sampleApp = { sha256: 'c0ffee00'.repeat(8), ext: 'png', kind: 'image', width: 1206, height: 2622 } as const;
  const otherApp = { ...sampleApp, sha256: 'c0ffee11'.repeat(8) } as const;
  const disc = { sha256: 'd15cd15c'.repeat(8), ext: 'png', kind: 'image', width: 1000, height: 1000 } as const;

  const withLayers = (layers: (template: DeviceLayer) => DeviceLayer[]): { project: Project; slide: Slide } => {
    const project = structuredClone(projects.devices);
    project.assets.push(sampleApp, otherApp, disc);
    const slide = slideNamed(project, 'Flat');
    const template = slide.layers[0];
    if (template?.type !== 'device') throw new Error('The flat slide needs its device');
    slide.layers = layers(template);
    return { project, slide };
  };

  for (const device of devicePack.devices) {
    test(`${device.id}: every finish, flat and at both ends of the tilt range, with and without a screenshot and glare, gives the same bytes through preview and export and on a second render`, async () => {
      const styles: Partial<DeviceLayer>[] = [
        { style: 'flat', glare: true, screenshotAsset: sampleApp.sha256, frameShadow: true },
        { style: '3d', tilt: { x: 35, y: -35 }, glare: false, screenshotAsset: null, frameShadow: true },
        { style: '3d', tilt: { x: -35, y: 35 }, glare: true, screenshotAsset: sampleApp.sha256, frameShadow: false },
      ];
      const { project, slide } = withLayers((template) =>
        device.finishes.flatMap((finish, column) =>
          styles.map((style, row) => ({ ...template, ...style, id: `${template.id.slice(0, -2)}${String(column)}${String(row)}`, deviceId: device.id, finishId: finish.id, x: 40 + column * 420, y: 60 + row * 930, w: 400, h: 860 })),
        ),
      );
      const preview = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'preview' });
      await forgetDraws();
      const exported = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
      expect(preview.warnings.filter((warning) => (warning as { kind: string }).kind !== 'missing-screenshot')).toEqual([]);
      expect(exported.png.equals(preview.png)).toBe(true);
      await forgetDraws();
      const again = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
      expect(again.png.equals(exported.png)).toBe(true);
    });
  }

  test('gives the same picture whichever devices were drawn before it', async () => {
    const first: Partial<DeviceLayer> = { style: '3d', tilt: { x: 12, y: -24 }, glare: true, glareStrength: 0.4, frameShadow: true, screenshotAsset: sampleApp.sha256 };
    const phone = devicePack.devices.find((device) => device.id === 'phone-6-9-island');
    const dune = phone?.finishes.find((finish) => finish.id === 'dune');
    if (!phone || !dune) throw new Error('The pack needs its large phone in dune');
    // One more finish that differs only in its material, and a second device that differs only in its parts.
    const finishes = [...phone.finishes, { ...dune, id: 'dune-matte', material: 'matte' as const }];
    const devices: Device[] = [
      { ...phone, id: 'phone-6-9-finishes', finishes },
      { ...phone, id: 'phone-6-9-punch', parts: phone.parts.map((part) => (part.kind === 'island' ? { kind: 'punch-hole', x: 690, y: 110, w: 60, h: 60 } : part)) },
    ];
    const draw = async (change: Partial<DeviceLayer>) => {
      const { project, slide } = withLayers((template) => [{ ...template, ...first, x: 200, y: 400, w: 900, h: 2000, deviceId: 'phone-6-9-finishes', finishId: 'dune', ...change }]);
      return (await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'preview', devices })).png;
    };
    // Each differs from the first in one setting; a kept frame that ignores that setting would show the first one's.
    const changes: Partial<DeviceLayer>[] = [
      // Twice, because a finished device is kept from a slide's second draw on.
      {},
      {},
      { deviceId: 'phone-6-3-island', finishId: 'ink' },
      { finishId: 'mist' },
      { finishId: 'basalt' },
      { finishId: 'dune-matte' },
      { deviceId: 'phone-6-9-punch' },
      { style: 'flat' },
      { tilt: { x: 13, y: -24 } },
      { tilt: { x: 12, y: -23 } },
      { glare: false },
      { glareStrength: 0.8 },
      { frameShadow: false },
      { shadow: { colour: '#FF0000FF', blur: 10, offsetX: 0, offsetY: 40 } },
      { w: 700 },
      { screenshotAsset: disc.sha256 },
      { screenshotAsset: otherApp.sha256 },
      { screenshotAsset: null },
      { screenshotFit: 'contain' },
      { screenshotScale: 0.5 },
      { screenshotOffset: { x: 80, y: 0 } },
      { statusBar: { time: '9:41', battery: 100, tone: 'light' } },
      { statusBar: { time: '9:42', battery: 100, tone: 'light' } },
      { statusBar: { time: '9:41', battery: 15, tone: 'light' } },
      { statusBar: { time: '9:41', battery: 100, tone: 'dark' } },
    ];
    const pictures: Buffer[] = [];
    for (const change of changes) pictures.push(await draw(change));
    for (const [i, change] of changes.entries()) {
      await forgetDraws();
      expect((await draw(change)).equals(pictures[i] ?? Buffer.alloc(0)), JSON.stringify(change)).toBe(true);
    }
  });

  test('moves the screenshot by its offset in design units, whatever a frame of the same pixels showed before', async () => {
    const offset = { screenshotAsset: disc.sha256, screenshotOffset: { x: 120, y: 60 } };
    const draw = async (size: { width: number; height: number }, box: { w: number; h: number }): Promise<Buffer> => {
      const { project, slide } = withLayers((template) => [{ ...template, ...offset, deviceId: 'phone-6-9-island', x: 0, y: 0, ...box }]);
      return (await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'preview' })).png;
    };
    // Half the output and twice the box: the frame has the same pixels, but a design unit is half as many of them.
    const half = { width: previewSize.width / 2, height: previewSize.height / 2 };
    // Twice, because a finished device is kept from a slide's second draw on.
    await draw(previewSize, { w: 500, h: 1000 });
    await draw(previewSize, { w: 500, h: 1000 });
    const after = await draw(half, { w: 1000, h: 2000 });
    await forgetDraws();
    expect((await draw(half, { w: 1000, h: 2000 })).equals(after)).toBe(true);
  });

  test('keeps the finished devices of a slide drawn twice in a row, and of no other slide', async () => {
    const { project, slide } = withLayers((template) => [{ ...template, screenshotAsset: sampleApp.sha256 }]);
    const slides = Array.from({ length: 10 }, (_, index) => ({ ...slide, id: `${slide.id.slice(0, -1)}${String(index)}` }));
    project.slides = slides;
    const ids = slides.map(({ id }) => id);
    const order = [...ids, ids[9] ?? '', ids[9] ?? '', ids[0] ?? ''];
    await forgetDraws();
    const held = await page.evaluate(([input, visits]) => (window as unknown as Harness).canvasesAfterSlides(input, visits), [project, order] as const);
    // The slides share one painted frame of two canvases; the slide drawn again adds its finished device.
    expect(held).toEqual([...ids.map(() => 2), 3, 3, 2]);
  });

  test('copies the screenshot once for draws that leave the device as it is, wherever it moves', async () => {
    await forgetDraws();
    const [layer] = withLayers((template) => [{ ...template, screenshotAsset: sampleApp.sha256, x: 0, y: 0, w: 300, h: 640 }]).slide.layers;
    if (layer?.type !== 'device') throw new Error('no device');
    const copies = (layers: DeviceLayer[], low?: boolean) => page.evaluate((input) => (window as unknown as Harness).screenshotCopies(...input), [layers, low] as const);
    expect(await copies([layer, layer, { ...layer, x: 37, rotation: 12 }])).toBe(1);
    expect(await copies([{ ...layer, screenshotScale: 2 }])).toBe(1);
    // The same file read at another resolution is a new picture.
    expect(await copies([layer], true)).toBe(1);
  });

  // Cover at scale 0.4 keeps the whole disc on the screen, so its full width can be measured.
  for (const fit of ['cover', 'contain'] as const) {
    test(`keeps the screenshot's aspect with fit ${fit}: a disc stays as wide as it is tall`, async () => {
      const { project, slide } = withLayers((template) => [{ ...template, deviceId: 'phone-6-9-island', finishId: 'basalt', x: 0, y: 0, w: 1320, h: 2868, screenshotAsset: disc.sha256, screenshotFit: fit, screenshotScale: fit === 'cover' ? 0.4 : 1, glare: false }]);
      const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
      const pixels = readPixels(png);
      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      for (let y = 0; y < designSize.height; y += 1) {
        for (let x = 0; x < designSize.width; x += 1) {
          const i = (y * designSize.width + x) * 3;
          const [r = 0, g = 0, b = 0] = pixels.subarray(i, i + 3);
          if (g - Math.max(r, b) < 60) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      expect(right - left).toBeGreaterThan(300);
      expect(Math.abs(right - left - (bottom - top))).toBeLessThanOrEqual(2);
    });
  }

  for (const { name, threshold } of [
    { name: 'an even lower edge, with no specks along it', threshold: 40 },
    // The dim outer rim of the side wall, where walls seen edge-on would break into dashes.
    { name: 'even shading along the side wall below it, with no dashes', threshold: 20 },
  ]) {
    test(`tilted has ${name}`, async () => {
      const { project, slide } = withLayers((template) => [{ ...template, deviceId: 'phone-6-9-island', finishId: 'mist', style: '3d', tilt: { x: 10, y: -24 }, x: 120, y: 160, w: 1080, h: 2548, frameShadow: false, glare: false }]);
      slide.background = { type: 'solid', colour: '#000000' };
      const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
      const pixels = readPixels(png);
      const level = (x: number, y: number): number => pixels[(y * designSize.width + x) * 3] ?? 0;
      // Where the edge crosses the threshold in each column, to a fraction of a pixel; the middle of the edge is straight.
      const edge = Array.from({ length: 500 }, (_, i) => {
        const x = 380 + i;
        let y = 2700;
        while (level(x, y) < threshold) y -= 1;
        return y + (level(x, y) - threshold) / Math.max(1, level(x, y) - level(x, y + 1));
      });
      const bumps = edge.slice(1, -1).map((y, i) => Math.abs(y - ((edge[i] ?? y) + (edge[i + 2] ?? y)) / 2));
      expect(Math.max(...bumps)).toBeLessThan(0.09);
    });
  }

  test('in a layer box with no width or no height draws nothing, flat or turned', async () => {
    const { project, slide } = withLayers(() => []);
    const draw = async () => (await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' })).png;
    const empty = await draw();
    for (const [w, h] of [[0, 0], [0, 500], [500, 0]] as const) {
      slide.layers = withLayers((template) =>
        devicePack.devices.flatMap((device, i) =>
          (['flat', '3d'] as const).map((style, j) => ({ ...template, id: `${template.id.slice(0, -3)}${String(i).padStart(2, '0')}${String(j)}`, deviceId: device.id, finishId: device.finishes[0]?.id ?? '', style, tilt: { x: 20, y: -20 }, x: 400, y: 900, w, h })),
        ),
      ).slide.layers;
      expect((await draw()).equals(empty), `${String(w)} by ${String(h)}`).toBe(true);
    }
  });

  for (const tilt of [{ x: 1, y: 1 }, { x: 10, y: -24 }, { x: 35, y: 35 }, { x: -35, y: -35 }]) {
    test(`a laptop turned by ${String(tilt.x)}, ${String(tilt.y)} keeps its deck inside the layer box`, async () => {
      const box = { x: 200, y: 900, w: 900, h: 600 };
      const { project, slide } = withLayers((template) => [{ ...template, deviceId: 'laptop-notch', finishId: 'shell', style: '3d', tilt, ...box, frameShadow: false }]);
      slide.background = { type: 'solid', colour: '#FF00FF' };
      const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
      const pixels = readPixels(png);
      let outside = 0;
      for (let y = 0; y < designSize.height; y += 1) {
        for (let x = 0; x < designSize.width; x += 1) {
          if (x >= box.x - 1 && x <= box.x + box.w && y >= box.y - 1 && y <= box.y + box.h) continue;
          const i = (y * designSize.width + x) * 3;
          if ((pixels[i] ?? 0) < 250 || (pixels[i + 1] ?? 0) > 5) outside += 1;
        }
      }
      expect(outside).toBe(0);
    });
  }

  // From the smallest slide on the canvas to the largest store size.
  const smallest = { width: 60, height: 130 };
  const largest = registrySizes.reduce((best, size) => (size.width * size.height > best.width * best.height ? size : best));
  for (const device of [...deviceLimits, sparseDeviceFilled]) {
    test(`at a limit of the pack format (${device.id}) draws at the smallest and the largest size, the same through preview and export`, async () => {
      const looks: Partial<DeviceLayer>[] = [
        { style: 'flat' },
        { style: '3d', tilt: { x: 35, y: -35 } },
        { style: '3d', tilt: { x: -35, y: 35 } },
      ];
      for (const { width, height } of [smallest, largest]) {
        const size = { width, height };
        const { project, slide } = withLayers(() => []);
        slide.background = { type: 'solid', colour: '#FF00FF' };
        const empty = readPixels((await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' })).png);
        for (const look of looks) {
          slide.layers = withLayers((template) => [{ ...template, ...look, deviceId: device.id, finishId: device.finishes[0]?.id ?? '', x: 160, y: 434, w: 1000, h: 2000, frameShadow: false }]).slide.layers;
          const exported = await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export', devices: [device] });
          await forgetDraws();
          const preview = await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'preview', devices: [device] });
          expect(exported.warnings).toEqual([]);
          expect(preview.png.equals(exported.png)).toBe(true);
          const pixels = readPixels(exported.png);
          let changed = 0;
          for (let i = 0; i < pixels.length; i += 3) if (Math.max(Math.abs((pixels[i] ?? 0) - (empty[i] ?? 0)), Math.abs((pixels[i + 1] ?? 0) - (empty[i + 1] ?? 0))) > 40) changed += 1;
          // The thinnest frame allowed in this box still covers more of the widest slide than this.
          expect(changed / (width * height), JSON.stringify(look)).toBeGreaterThan(0.005);
        }
      }
    });
  }

  for (const style of ['flat', '3d'] as const) {
    test(`${style} in a layer box far larger than the slide still draws`, async () => {
      const { project, slide } = withLayers((template) => [{ ...template, style, tilt: { x: 20, y: 20 }, x: -19340, y: -38566, w: 40000, h: 80000 }]);
      const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
      slide.layers = [];
      const { png: empty } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
      expect(png.equals(empty)).toBe(false);
    });
  }

  test('draws a status bar on every device but a watch and a laptop, the same through preview and export', async () => {
    for (const device of devicePack.devices) {
      const draw = async (statusBar: DeviceLayer['statusBar'], path: 'preview' | 'export') => {
        const { project, slide } = withLayers((template) => [{ ...template, ...(statusBar && { statusBar }), deviceId: device.id, finishId: device.finishes[0]?.id ?? '', x: 0, y: 0, w: 1320, h: 2868, style: '3d', tilt: { x: 8, y: -20 }, screenshotAsset: sampleApp.sha256 }]);
        await forgetDraws();
        return render({ project, slideId: slide.id, locale: 'en', ...previewSize, path });
      };
      const bar = { time: '10:08 PM', battery: 40, tone: 'dark' } as const;
      const [bare, preview, exported] = [await draw(undefined, 'export'), await draw(bar, 'preview'), await draw(bar, 'export')];
      expect(preview.warnings, device.id).toEqual([]);
      expect(preview.png.equals(exported.png), device.id).toBe(true);
      expect(exported.png.equals(bare.png), device.id).toBe(device.kind === 'watch' || device.kind === 'laptop');
    }
  });

  test.describe('the marks of a status bar', () => {
    type StatusBar = NonNullable<DeviceLayer['statusBar']>;
    const { width } = designSize;
    // The disc's picture is white at its top; moved off the screen it leaves the black behind it.
    const white: Partial<DeviceLayer> = { screenshotOffset: { x: 0, y: 0 } };
    const black: Partial<DeviceLayer> = { screenshotOffset: { x: 0, y: 9000 } };
    const screen = async (statusBar: StatusBar | undefined, patch: Partial<DeviceLayer>): Promise<Uint8Array> => {
      const { project, slide } = withLayers((template) => [
        { ...template, deviceId: 'phone-6-9-island', x: 0, y: 0, w: width, h: designSize.height, style: 'flat', glare: false, frameShadow: false, screenshotAsset: disc.sha256, screenshotFit: 'cover', screenshotScale: 1, ...patch, ...(statusBar && { statusBar }) },
      ]);
      return readPixels((await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' })).png);
    };
    const at = (pixels: Uint8Array, i: number): number[] => [...pixels.subarray(i * 3, i * 3 + 3)];
    const changed = (before: Uint8Array, after: Uint8Array): number[] => {
      const found: number[] = [];
      for (let i = 0; i * 3 < after.length; i += 1) if ([0, 1, 2].some((k) => before[i * 3 + k] !== after[i * 3 + k])) found.push(i);
      return found;
    };
    const bar = { time: '10:08', battery: 100, tone: 'dark' } as const;
    // The first column of each mark right of the middle. The gaps inside a mark are far smaller than a twentieth of all marks together.
    // A tenth of the way to black is the least that counts: it leaves out a smoothed fringe, which narrows the gaps, and keeps the faint outline.
    const markStarts = (before: Uint8Array, after: Uint8Array): number[] => {
      const columns = [...new Set(changed(before, after).filter((i) => (before[i * 3] ?? 0) - (after[i * 3] ?? 0) > 25).map((i) => i % width))].filter((x) => x > width / 2).sort((a, b) => a - b);
      const whole = (columns.at(-1) ?? 0) - (columns[0] ?? 0) + 1;
      return columns.filter((x, k) => k === 0 || x - (columns[k - 1] ?? 0) - 1 > whole / 20);
    };

    for (const { tone, ground, patch } of [
      { tone: 'dark', ground: 255, patch: white },
      { tone: 'light', ground: 0, patch: black },
    ] as const) {
      test(`are ${tone === 'dark' ? 'black' : 'white'} in the ${tone} tone, on every device that has one`, async () => {
        for (const device of devicePack.devices.filter(({ kind }) => kind !== 'watch' && kind !== 'laptop')) {
          const model = { ...patch, deviceId: device.id, finishId: device.finishes[0]?.id ?? '' };
          const bare = await screen(undefined, model);
          const marked = await screen({ ...bar, tone }, model);
          const marks = changed(bare, marked);
          expect(marks.every((i) => at(bare, i).every((value) => value === ground)), `${device.id}: stands on the plain ground`).toBe(true);
          const height = { time: 0, marks: 0 };
          // The time stands left of the middle, the three marks right of it.
          for (const [name, side] of [['time', marks.filter((i) => i % width < width / 2)], ['marks', marks.filter((i) => i % width > width / 2)]] as const) {
            expect(side.length, `${device.id}: ${name}`).toBeGreaterThan(0);
            // How far each pixel goes from the ground to the tone's colour, by its least channel. The marks fill whole pixels; smoothing leaves the time's thinnest strokes over 0.98.
            const cover = side.map((i) => Math.min(...at(marked, i).map((value) => Math.abs(value - ground))) / 255);
            expect(Math.max(...cover), `${device.id}: ${name} reach the tone's colour`).toBeGreaterThan(name === 'marks' ? 0.98 : 0.95);
            // Smoothing moves ink between neighbouring pixels and leaves its sum, which is 0.35 to 0.45 of the box around either side; half as strong it is under 0.25.
            const [columns, rows] = [side.map((i) => i % width), side.map((i) => Math.floor(i / width))];
            height[name] = Math.max(...rows) - Math.min(...rows) + 1;
            const box = (Math.max(...columns) - Math.min(...columns) + 1) * height[name];
            expect(cover.reduce((sum, value) => sum + value, 0) / box, `${device.id}: ink of the ${name}`).toBeGreaterThan(0.27);
          }
          // 1.05 to 1.15 on every device; a time at 0.7 of its size is under 0.86.
          expect(height.time, `${device.id}: the time is about as tall as the marks, ${String(height.marks)} pixels`).toBeGreaterThan(height.marks * 0.95);
        }
      });
    }

    test('show the given time, a signal, a network and a battery apart from each other, on every device that has one', async () => {
      for (const device of devicePack.devices.filter(({ kind }) => kind !== 'watch' && kind !== 'laptop')) {
        const model = { ...white, deviceId: device.id, finishId: device.finishes[0]?.id ?? '' };
        const bare = await screen(undefined, model);
        const marked = await screen(bar, model);
        const other = changed(marked, await screen({ ...bar, time: '23:59' }, model));
        expect(other.length, `${device.id}: another time looks different`).toBeGreaterThan(50);
        expect(other.every((i) => i % width < width / 2), `${device.id}: another time changes the time only`).toBe(true);

        const starts = markStarts(bare, marked);
        expect(starts.length, `${device.id}: three marks`).toBe(3);

        const batteryAt = starts[2] ?? 0;
        const empty = await screen({ ...bar, battery: 0 }, model);
        const faint = changed(bare, empty).filter((i) => i % width >= batteryAt);
        const last = Math.max(...faint.map((i) => i % width));
        // The left half only: the tip at the right end is as faint as the outline.
        const outline = Math.min(...faint.filter((i) => i % width < (batteryAt + last) / 2).map((i) => empty[i * 3] ?? 255));
        expect(outline, `${device.id}: an outline`).toBeLessThan(215);
        expect(outline, `${device.id}: fainter than the fill`).toBeGreaterThan(100);
      }
    });

    test('stand beside a time that is drawn whole, without the spaces around it, and shrunk to stay clear of the island', async () => {
      const bare = await screen(undefined, white);
      const timed = (time: string): Promise<Uint8Array> => screen({ ...bar, time }, white);
      expect(changed(await timed('10:08:42'), await timed('10:08:59')).length, 'the last characters are drawn').toBeGreaterThan(50);
      expect(changed(await timed('10:08'), await timed('   10:08 ')).length, 'spaces around the time change nothing').toBe(0);

      const long = changed(bare, await timed('WWWWWWWW')).filter((i) => i % width < width / 2);
      const row = Math.floor((long[Math.floor(long.length / 2)] ?? 0) / width) * width;
      // The island stands over the middle of the screen, dark on the white ground.
      let island = Math.floor(width / 2);
      while (island > 0 && (bare[(row + island - 1) * 3] ?? 255) < 128) island -= 1;
      expect(island).toBeLessThan(width / 2);
      expect(island - Math.max(...long.map((i) => i % width)), 'room between the longest time and the island').toBeGreaterThan(10);
    });

    test('fill the battery in proportion to its level', async () => {
      const empty = await screen({ ...bar, battery: 0 }, white);
      const full = await screen({ ...bar, battery: 100 }, white);
      const all = changed(empty, full);
      const middle = Math.floor((all[Math.floor(all.length / 2)] ?? 0) / width);
      const across = (pixels: Uint8Array): number[] => changed(empty, pixels).filter((i) => Math.floor(i / width) === middle);
      const row = across(full);
      // The width of the fill in pixels, with the parts of pixels at its ends.
      const ink = (pixels: Uint8Array): number => across(pixels).reduce((sum, i) => sum + 255 - (pixels[i * 3] ?? 255), 0) / 255;
      expect(row.length).toBeGreaterThan(40);
      expect(row.every((i) => at(empty, i).every((value) => value === 255)), 'an empty battery shows the ground').toBe(true);
      // Up to two pixels at each end hold only a part of the fill.
      expect(row.slice(2, -2).every((i) => at(full, i).every((value) => value === 0)), 'a full battery shows the mark').toBe(true);
      const light = await screen({ ...bar, tone: 'light' }, black);
      expect(row.slice(2, -2).every((i) => at(light, i).every((value) => value === 255)), 'in the light tone too').toBe(true);
      for (const level of [15, 50]) {
        const charged = await screen({ ...bar, battery: level }, white);
        expect(Math.abs(ink(charged) - (ink(full) * level) / 100), `${String(level)} %: ${ink(charged).toFixed(2)} of ${ink(full).toFixed(2)} pixels`).toBeLessThan(0.5);
        expect(across(charged)[0]).toBe(row[0]);
      }
    });

    test('lie under the glare', async () => {
      const clear = await screen(bar, white);
      const lit = await screen(bar, { ...white, glare: true, glareStrength: 1 });
      // The glare falls on the left of the screen, over the time.
      const time = changed(await screen(undefined, white), clear).filter((i) => i % width < width / 2 && at(clear, i).every((value) => value === 0));
      expect(time.length).toBeGreaterThan(200);
      expect(time.every((i) => at(lit, i).every((value) => value > 20))).toBe(true);
      // Its narrow streak reaches the marks one after another as the device turns.
      for (const [k, y] of [18, 24, 30].entries()) {
        const turned = { ...white, style: '3d', tilt: { x: 0, y } } as const;
        const unlit = await screen(bar, turned);
        const plain = await screen(undefined, turned);
        const drawn = changed(plain, unlit);
        const starts = markStarts(plain, unlit);
        const mark = drawn.filter((i) => i % width >= (starts[k] ?? 0) && i % width < (starts[k + 1] ?? width) && at(unlit, i).every((value) => value === 0));
        expect(mark.length, `mark ${String(k + 1)}`).toBeGreaterThan(50);
        const litMark = await screen(bar, { ...turned, glare: true, glareStrength: 1 });
        expect(mark.every((i) => at(litMark, i).every((value) => value > 5)), `mark ${String(k + 1)}`).toBe(true);
      }
    });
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

test('a tinted element takes the hue of the tint, keeps its own lightness and its transparent ground', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Elements');
  const tinted = slide.layers.find((layer) => layer.name === 'Tinted leaf');
  if (!tinted) throw new Error('The elements slide needs its tinted leaf');
  slide.layers = [tinted];
  const { png } = await render({ project, slideId: slide.id, locale: 'en', ...designSize, path: 'export' });
  const centreX = tinted.x + tinted.w / 2;
  const centreY = tinted.y + tinted.h / 2;
  // The leaf's middle is a light yellow, #F2C94C, and its blade a dark green, #1E8E5A.
  expect(pixelAt(png, centreX, centreY)).toEqual([169, 205, 255]);
  expect(pixelAt(png, centreX, centreY - 100)).toEqual([47, 112, 202]);
  expect(pixelAt(png, tinted.x + 5, tinted.y + 5)).toEqual([0xf7, 0xf4, 0xec]);
});

test('a tint keeps the alpha of every pixel, glass and edges too, and a half tint lies halfway to a full one', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Objects');
  const glass = slide.layers.find((layer) => layer.name === 'Clear magnifier');
  if (glass?.type !== 'element') throw new Error('The objects slide needs its magnifier');
  const shown = async (tint: string | undefined, colour: string): Promise<Uint8Array> => {
    slide.background = { type: 'solid', colour };
    slide.layers = [{ ...glass, ...(tint === undefined ? {} : { tint }) }];
    return readPixels((await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' })).png);
  };
  // What a white ground adds to a pixel over a black one is the part its alpha lets through.
  const [plain, plainOnWhite, full, fullOnWhite, half] = [await shown(undefined, '#000000'), await shown(undefined, '#FFFFFF'), await shown('#000000', '#000000'), await shown('#000000', '#FFFFFF'), await shown('#00000080', '#000000')];
  const at = (pixels: Uint8Array, i: number): number => pixels[i] ?? 0;
  const worst = (difference: (i: number) => number): number => plain.reduce((most, _value, i) => Math.max(most, Math.abs(difference(i))), 0);
  expect(worst((i) => at(plain, i) - at(full, i))).toBeGreaterThan(50);
  expect(worst((i) => at(plainOnWhite, i) - at(plain, i) - (at(fullOnWhite, i) - at(full, i)))).toBeLessThanOrEqual(2);
  expect(worst((i) => at(half, i) - (at(plain, i) + at(full, i)) / 2)).toBeLessThanOrEqual(2);
});

test('every bundled object decodes whole at its size', async () => {
  const sizes = await page.evaluate(() => (window as unknown as Harness).bundledSizes());
  expect(Object.keys(sizes)).toHaveLength(96);
  expect(Object.entries(sizes).filter(([, size]) => size !== '1024x1024')).toEqual([]);
});

test('an element of an unknown pack, or unknown in the bundled pack, draws nothing and warns', async () => {
  const project = structuredClone(projects.elements);
  const slide = slideNamed(project, 'Objects');
  const trophy = slide.layers.find((layer) => layer.name === 'Trophy');
  if (trophy?.type !== 'element') throw new Error('The objects slide needs its trophy');
  slide.layers = [];
  const empty = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
  for (const change of [{ packId: 'com.example.not-installed' }, { elementId: 'no-such-object' }]) {
    slide.layers = [{ ...trophy, ...change }];
    const { png, warnings } = await render({ project, slideId: slide.id, locale: 'en', ...previewSize, path: 'export' });
    expect(warnings).toEqual([{ kind: 'missing-element', layerId: trophy.id }]);
    expect(png.equals(empty.png)).toBe(true);
  }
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

test.describe('what the elements panel adds', () => {
  for (const kind of ['shapes', 'badges'] as const) {
    test(`draws all its ${kind} to the same bytes through preview and export`, async () => {
      const layers = (await page.evaluate((design) => (window as unknown as Harness).panelLayers(design), designSize))[kind];
      expect(layers).toHaveLength({ shapes: 10, badges: 8 }[kind]);
      // Two columns, each layer made to fit its cell, so none covers another.
      const cell = { width: designSize.width / 2, height: designSize.height / 5 };
      const placed = layers.map((layer, index) => {
        const share = Math.min(1, (cell.width - 40) / layer.w);
        const [w, h] = [layer.w * share, layer.h * share];
        return { ...layer, w, h, x: ((index % 2) + 0.5) * cell.width - w / 2, y: (Math.floor(index / 2) + 0.5) * cell.height - h / 2 };
      });
      const { project, slideId } = singleSlide('#8FA3B8', placed);
      const request = { project, slideId, locale: 'en', width: 660, height: 1434 };
      const { preview, previewAgain, afterDraft, exported, warnings } = await throughStoreAndExport(request);
      expect(warnings).toEqual([]);
      expect(preview === exported && previewAgain === exported && afterDraft === exported).toBe(true);
      const pixels = readPixels(Buffer.from(exported, 'base64'));
      const painted = placed.filter(({ x, y, w, h }) => {
        for (let py = Math.ceil(y / 2); py < (y + h) / 2; py += 1)
          for (let px = Math.ceil(x / 2); px < (x + w) / 2; px += 1) if (pixels[(py * 660 + px) * 3] !== 0x8f) return true;
        return false;
      });
      expect(painted.map((layer) => layer.name)).toEqual(placed.map((layer) => layer.name));
      if (shotsDir) await writeFile(join(shotsDir, `panel-${kind}.png`), Buffer.from(exported, 'base64'));
    });
  }

  test('draws a tinted object softer during a drag of its tint, and to the bytes of the export once the drag ends', async () => {
    const leaf = projects.elements.slides.flatMap((slide) => slide.layers).find((layer) => layer.name === 'Tinted leaf');
    if (!leaf) throw new Error('The elements fixture needs a tinted leaf');
    const { project, slideId } = singleSlide('#FFFFFF', [{ ...leaf, x: 160, y: 934, w: 1000, h: 1000 }]);
    const { preview, draft, afterDraft, exported } = await throughStoreAndExport({ project, slideId, locale: 'en', width: 660, height: 1434, draft: { tintPixels: 4096 } });
    expect(draft === exported).toBe(false);
    expect(afterDraft === exported && preview === exported).toBe(true);
  });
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

  for (const kind of ['shape', 'badge', 'element'] as const) {
    test(`a spanning ${kind} lies on two exported neighbours as on one wide slide, cut at their shared edge`, async () => {
      const project = structuredClone(stripProject);
      const { shapes, badges } = await page.evaluate((size) => (window as unknown as Harness).panelLayers(size), design);
      const trophy = projects.elements.slides.flatMap((slide) => slide.layers).find((layer) => layer.type === 'element' && layer.elementId === 'trophy');
      const added = { shape: shapes.find((layer) => layer.kind === 'burst'), badge: badges.find((layer) => layer.badgeType === 'review'), element: trophy }[kind];
      const [first, second] = project.slides;
      if (!added || !first || !second) throw new Error('A layer of each kind and two slides are needed');
      project.panoramas = project.panoramas.slice(0, 1);
      project.slides = [first, second];
      // Its middle on the edge the two slides share.
      const [w, h] = [600, 600];
      first.layers = [{ ...added, id: 'crossing', x: design.width - w / 2, y: 700, w, h }];
      second.layers = [];
      const size = { width: 500, height: 1000 };
      const alone = await joinedRender(project, size);
      const spanned = await page.evaluate(
        (input) => (window as unknown as Harness).runCommand(input, { type: 'setLayerProps', layerIds: ['crossing'], patch: { spanSlides: true } }),
        project,
      );
      const joined = await joinedRender(spanned, size);
      const wide = readPixels(await wideRender(spanned, size));
      const row = size.width * 2 * 3;
      const column = (pixels: Uint8Array, x: number): number[] => Array.from({ length: size.height * 3 }, (_, i) => pixels[Math.floor(i / 3) * row + x * 3 + (i % 3)] ?? 0);
      const farthest = (one: number[], other: number[]): number => one.reduce((most, value, i) => Math.max(most, Math.abs(value - (other[i] ?? 0))), 0);
      for (const x of [size.width - 1, size.width]) expect(farthest(column(joined, x), column(wide, x)), `column ${String(x)}`).toBeLessThanOrEqual(2);
      // Without the switch the second slide shows nothing of it.
      expect(farthest(column(joined, size.width), column(alone, size.width))).toBeGreaterThan(20);
      if (kind !== 'element') expect(compare(joined, wide).edgePixels).toBeLessThan(size.height / 2);
      if (shotsDir) for (const [index, slide] of spanned.slides.entries()) await writeFile(join(shotsDir, `span-${kind}-${String(index + 1)}.png`), (await render({ project: spanned, slideId: slide.id, locale: 'en', ...size, path: 'export' })).png);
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
        const result = await throughStoreAndExport({ project, slideId: slide.id, locale: 'en', ...previewSize, sizeId });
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
