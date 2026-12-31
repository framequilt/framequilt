import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../src/main/validation/project';
import { applyCommand, type LayerPatch } from '../../../src/renderer/state/commands';
import { createEditorState } from '../../../src/renderer/state/editor';
import schema from '../../../src/shared/model/project.schema.json';
import type { Background, Layer, Project } from '../../../src/shared/model/types';
import { backgroundInRange, isStatusTime, layerInRange, rangeValue, ranges, type RangeKey } from '../../../src/shared/ranges';
import { deps, projectWith } from '../renderer/state/fixtures';

type Node = Record<string, unknown>;
const layerDefs = ['textLayer', 'deviceLayer', 'badgeLayer', 'shapeLayer', 'elementLayer', 'imageLayer', 'groupLayer'];
const everyLayer = (field: string): string[] => layerDefs.map((def) => `${def}/properties/${field}`);

// Pointers under $defs to the schema values each range bounds; an empty list marks a range the editor applies but files do not.
const schemaPaths: Record<RangeKey, string[]> = {
  textSize: ['textLayer/properties/size'],
  lineHeight: ['textLayer/properties/lineHeight'],
  letterSpacing: ['textLayer/properties/letterSpacing'],
  rotation: everyLayer('rotation'),
  deviceRotation: [],
  tilt: ['deviceLayer/properties/tilt/properties/x', 'deviceLayer/properties/tilt/properties/y'],
  layerSize: [...everyLayer('w'), ...everyLayer('h')],
  deviceSize: [],
  devicePosition: [],
  screenshotZoom: [],
  screenshotPan: [],
  opacity: [...everyLayer('opacity'), 'meshBackground/properties/glows/items/properties/opacity', 'patternBackground/properties/opacity'],
  shadowBlur: everyLayer('shadow/properties/blur'),
  shadowOffset: [...everyLayer('shadow/properties/offsetX'), ...everyLayer('shadow/properties/offsetY')],
  strokeWidth: ['stroke/properties/width'],
  cornerRadius: ['shapeLayer/properties/cornerRadius'],
  glareStrength: ['deviceLayer/properties/glareStrength'],
  batteryLevel: ['deviceLayer/properties/statusBar/properties/battery'],
  fitScale: ['deviceLayer/properties/screenshotScale', 'imageLayer/properties/scale'],
  fitOffset: ['pointUnits/properties/x', 'pointUnits/properties/y'],
  starPoints: ['shapeLayer/properties/starPoints'],
  starInnerRatio: ['shapeLayer/properties/starInnerRatio'],
  burstPoints: ['shapeLayer/properties/burstPoints'],
  burstDepth: ['shapeLayer/properties/burstDepth'],
  ringThickness: ['shapeLayer/properties/ringThickness'],
  arrowHead: ['shapeLayer/properties/arrowHead'],
  blobSeed: ['shapeLayer/properties/blobSeed'],
  grain: ['grain'],
  position: [
    'point01/properties/x',
    'point01/properties/y',
    'meshBackground/properties/glows/items/properties/x',
    'meshBackground/properties/glows/items/properties/y',
    'gradientBackground/oneOf/1/properties/x',
    'gradientBackground/oneOf/1/properties/y',
  ],
  stopCount: ['gradientBackground/properties/stops'],
  stopPosition: ['gradientBackground/properties/stops/items/properties/position'],
  gradientAngle: ['gradientBackground/oneOf/0/properties/angle'],
  gradientRadius: ['gradientBackground/oneOf/1/properties/radius'],
  glowCount: ['meshBackground/properties/glows'],
  glowRadius: ['meshBackground/properties/glows/items/properties/radius'],
  backgroundBlur: ['imageBackground/properties/blur'],
  darken: ['imageBackground/properties/darken'],
  backgroundScale: ['imageBackground/properties/scale'],
  patternScale: ['patternBackground/properties/scale'],
};

// Numeric limits in the schema that no range stands for, each with the reason.
const exemptions: [pattern: RegExp, reason: string][] = [
  [/^\w+Layer\/properties\/[xywh]$/, 'the layer box in design units, held by the store coordinate limit'],
  [/^textLayer\/properties\/weight$/, 'picked from the weights a font has, not typed as a number'],
  [/^textLayer\/properties\/maxLines$/, 'an optional cap; absent means no limit, so it has no default'],
  [/^patternBackground\/properties\/colours$/, 'one colour per slot of the pattern'],
  [/^groupLayer\/properties\/children$/, 'set by grouping, and the store checks the count'],
  [/^(sizeGroup|slide|asset)\//, 'not a layer or background field'],
];

// Every schema pointer under $defs that carries a numeric bound or a list length bound.
const boundedPaths = (node: unknown, path: string): string[] => {
  if (typeof node !== 'object' || node === null) return [];
  const own = Object.entries(node).flatMap(([key, child]) => boundedPaths(child, path === '' ? key : `${path}/${key}`));
  const bounded = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems'].some((key) => key in node);
  return bounded ? [path, ...own] : own;
};

const resolve = (path: string): Node => {
  let node: unknown = schema.$defs;
  for (const key of path.split('/')) node = (node as Record<string, unknown> | undefined)?.[key];
  if (typeof node !== 'object' || node === null) throw new Error(`No schema node at ${path}`);
  return node as Node;
};

describe('field ranges', () => {
  it.each(Object.entries(schemaPaths).flatMap(([key, paths]) => paths.map((path) => [key, path] as const)))('%s agrees with the schema at %s', (key, path) => {
    const range = ranges[key as RangeKey];
    const node = resolve(path);
    if (node.type === 'array') {
      expect([node.minItems ?? 0, node.maxItems]).toEqual([range.min, range.max]);
      return;
    }
    expect([node.minimum, node.maximum]).toEqual([range.min, range.max]);
    expect(node.type).toBe('integer' in range ? 'integer' : 'number');
  });

  it('covers every bounded number in the schema, apart from the listed exemptions', () => {
    const covered = new Set(Object.values(schemaPaths).flat());
    const loose = boundedPaths(schema.$defs, '').filter((path) => !covered.has(path) && !exemptions.some(([pattern]) => pattern.test(path)));
    expect(loose).toEqual([]);
  });

  it.each(Object.entries(ranges))('%s has its default inside its bounds and a positive step', (_key, range) => {
    expect(range.default).toBeGreaterThanOrEqual(range.min);
    expect(range.default).toBeLessThanOrEqual(range.max);
    expect(range.step).toBeGreaterThan(0);
  });
});

describe('isStatusTime', () => {
  const { pattern, maxLength } = resolve('deviceLayer/properties/statusBar/properties/time') as { pattern: string; maxLength: number };

  it.each([
    ['one character', '9', true],
    ['eight characters', '10:41 PM', true],
    ['eight characters with spaces around them', ' 10:41 PM ', true],
    ['eight characters outside the basic plane', '𝟙𝟘:𝟜𝟙 𝟙𝟚', true],
    ['no text', '', false],
    ['only spaces', '  ', false],
    ['nine characters', '10:41 PM.', false],
    ['two lines', '9:41\n10', false],
    ['a long run of spaces', `${' '.repeat(40)}9`, false],
    ['40 characters that take 48 code units', `${' '.repeat(32)}${'𝟙'.repeat(8)}`, true],
    ['41 characters', `${' '.repeat(33)}${'𝟙'.repeat(8)}`, false],
    ['a tab and a line break around it', '\t9:41\n', true],
    ['only characters that turn the direction', '\u202E\u202D', false],
    ['a character that turns the direction', '\u202E14:9', false],
    ['only a zero-width space', '\u200B', false],
    ['a zero-width joiner', '9\u200D41', false],
    ['a null character', '9\u000041', false],
    ['half of a surrogate pair', '9:4\uD835', false],
    ['a private-use character', '9:41\uE000', false],
    ['an unassigned character', '9:41\u0378', false],
  ])('takes or refuses %s as the schema does', (_name, text, expected) => {
    expect(isStatusTime(text)).toBe(expected);
    expect(Array.from(text).length <= maxLength && new RegExp(pattern, 'u').test(text)).toBe(expected);
  });
});

describe('rangeValue', () => {
  it.each([
    ['the default for a missing value', undefined, 5],
    ['a value inside the range as it is', 7, 7],
    ['a value past the maximum as the maximum', 99, 24],
    ['a value below the minimum as the minimum', -4, 3],
    ['a whole-number field rounded', 6.6, 7],
  ])('gives %s', (_name, value, expected) => {
    expect(rangeValue(value, 'starPoints')).toBe(expected);
  });
});

const shape: Extract<Layer, { type: 'shape' }> = { id: 'a', name: 'Star', x: 0, y: 0, w: 100, h: 100, rotation: 0, opacity: 1, locked: false, hidden: false, type: 'shape', kind: 'star' };

describe('layerInRange', () => {
  it('accepts a layer that leaves optional fields out', () => {
    expect(layerInRange(shape)).toBe(true);
  });

  it.each([
    ['a value above the maximum', { starPoints: 25 }],
    ['a value below the minimum', { starInnerRatio: 0.1 }],
    ['a fraction for a whole-number field', { starPoints: 5.5 }],
    ['a stroke past its limit', { stroke: { colour: '#000000', width: 1001 } }],
    ['an opacity above one', { opacity: 1.2 }],
  ])('rejects %s', (_name, patch) => {
    expect(layerInRange({ ...shape, ...patch })).toBe(false);
  });

  it('checks the fields of the layer type', () => {
    const text: Layer = {
      id: 't',
      name: 'Text',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      rotation: 0,
      opacity: 1,
      locked: false,
      hidden: false,
      type: 'text',
      content: { en: 'Hi' },
      fontId: 'inter',
      weight: 700,
      size: 300,
      lineHeight: 1,
      letterSpacing: 0,
      align: 'center',
      colours: { base: '#000000', highlight: '#000000', accent: '#000000' },
      autoFit: false,
    };
    expect(layerInRange(text)).toBe(false);
    expect(layerInRange({ ...text, size: 240 })).toBe(true);
  });
});

describe('backgroundInRange', () => {
  const mesh: Background = { type: 'mesh', base: '#000000', glows: [] };
  const glow = { colour: '#FFFFFF', x: 0.5, y: 0.5, radius: 0.5, opacity: 1 };

  it('accepts five glows and rejects six', () => {
    expect(backgroundInRange({ ...mesh, glows: Array.from({ length: 5 }, () => glow) })).toBe(true);
    expect(backgroundInRange({ ...mesh, glows: Array.from({ length: 6 }, () => glow) })).toBe(false);
  });

  it.each<[string, Background]>([
    ['a stop past the end', { type: 'gradient', kind: 'linear', angle: 90, stops: [{ colour: '#000000', position: 0 }, { colour: '#FFFFFF', position: 1.5 }] }],
    ['too much grain', { type: 'solid', colour: '#000000', grain: 2 }],
    ['a pattern scale below the minimum', { type: 'pattern', patternId: 'dots', scale: 0.05, opacity: 1, colours: ['#000000'] }],
    ['a glow placed off the slide', { ...mesh, glows: [{ ...glow, x: -0.1 }] }],
  ])('rejects %s', (_name, background) => {
    expect(backgroundInRange(background)).toBe(false);
  });
});

describe('a value outside the range of a new field', () => {
  const full = JSON.parse(readFileSync(join(import.meta.dirname, '../../fixtures/projects/v1/full.json'), 'utf8')) as Project;
  const at = (name: string): { slide: number; index: number; layer: Layer } => {
    for (const [slide, { layers }] of full.slides.entries()) {
      const index = layers.findIndex((layer) => layer.name === name);
      const layer = layers[index];
      if (layer) return { slide, index, layer };
    }
    throw new Error(`No layer named ${name}`);
  };

  // The layer to change in the full fixture, the patch, and the pointer the file check reports.
  it.each<[string, LayerPatch, string]>([
    ['Phone two', { type: 'device', glareStrength: 1.5 }, 'glareStrength'],
    ['Phone two', { type: 'device', statusBar: { time: '9:41', battery: 101, tone: 'light' } }, 'statusBar/battery'],
    ['Phone two', { type: 'device', statusBar: { time: '9:41', battery: 50.5, tone: 'light' } }, 'statusBar/battery'],
    ['Phone two', { type: 'device', statusBar: { time: '   ', battery: 50, tone: 'light' } }, 'statusBar/time'],
    ['Phone two', { type: 'device', statusBar: { time: '10:41 PM.', battery: 50, tone: 'light' } }, 'statusBar/time'],
    ['Phone two', { type: 'device', statusBar: { time: '\u202E14:9', battery: 50, tone: 'light' } }, 'statusBar/time'],
    ['Phone two', { type: 'device', statusBar: { time: '\u200B', battery: 50, tone: 'light' } }, 'statusBar/time'],
    ['Phone two', { type: 'device', screenshotOffset: { x: 0, y: -100_001 } }, 'screenshotOffset/y'],
    ['Dot', { type: 'shape', starPoints: 2 }, 'starPoints'],
    ['Dot', { type: 'shape', starPoints: 5.5 }, 'starPoints'],
    ['Dot', { type: 'shape', starInnerRatio: 0.95 }, 'starInnerRatio'],
    ['Burst', { type: 'shape', burstPoints: 49 }, 'burstPoints'],
    ['Burst', { type: 'shape', burstDepth: 0.6 }, 'burstDepth'],
    ['Ring', { type: 'shape', ringThickness: 0 }, 'ringThickness'],
    ['Arrow', { type: 'shape', arrowHead: 0.9 }, 'arrowHead'],
    ['Blob', { type: 'shape', blobSeed: -1 }, 'blobSeed'],
    ['App icon', { type: 'image', scale: 0 }, 'scale'],
    ['App icon', { type: 'image', offset: { x: 200_000, y: 0 } }, 'offset/x'],
    ['Card', { shadow: { colour: '#000000', blur: 10, offsetX: 10_001, offsetY: 0 } }, 'shadow/offsetX'],
  ])('%s with %j is refused by the file check, the range check and the store', (name, patch, field) => {
    const { slide, index, layer } = at(name);
    const changed = { ...layer, ...patch } as Layer;
    const project = structuredClone(full);
    const layers = project.slides[slide]?.layers;
    if (!layers) throw new Error('No slide');
    layers[index] = changed;
    const result = validateProject(project);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((error) => error.path)).toContain(`/slides/${String(slide)}/layers/${String(index)}/${field}`);
    expect(layerInRange(changed)).toBe(false);
    const state = createEditorState({ ...projectWith([layer]), assets: full.assets });
    expect(applyCommand(state, { type: 'setLayerProps', layerIds: [layer.id], patch }, deps())).toBe(state);
    // The same layer takes an edit in range, so the refusal above comes from the value.
    expect(applyCommand(state, { type: 'setLayerProps', layerIds: [layer.id], patch: { name: 'Renamed' } }, deps())).not.toBe(state);
  });

  it('a status bar time that the file check takes is taken by the store, also when it has more code units than characters', () => {
    const { slide, index, layer } = at('Phone two');
    const patch: LayerPatch = { type: 'device', statusBar: { time: `${' '.repeat(32)}${'𝟙'.repeat(8)}`, battery: 50, tone: 'light' } };
    const project = structuredClone(full);
    const layers = project.slides[slide]?.layers;
    if (!layers) throw new Error('No slide');
    layers[index] = { ...layer, ...patch } as Layer;
    expect(validateProject(project).ok).toBe(true);
    const state = createEditorState({ ...projectWith([layer]), assets: full.assets });
    expect(applyCommand(state, { type: 'setLayerProps', layerIds: [layer.id], patch }, deps())).not.toBe(state);
  });
});
