import { describe, expect, it } from 'vitest';
import { backgroundTransform, contentTransform, panoramaSlice, safeAreaFor, spanOffset } from '../../../../src/renderer/engine/mapping';
import { sizes } from '../../../../src/shared/model/sizes';

const designs = [
  { width: 1320, height: 2868 },
  { width: 2868, height: 1320 },
];
const cases = designs.flatMap((design) => sizes.map((size) => [`${size.id} from ${String(design.width)}x${String(design.height)}`, design, size] as const));
const epsilon = 1e-6;

describe('backgroundTransform', () => {
  it.each(cases)('covers the whole target for %s', (_name, design, size) => {
    for (const focal of [0, 0.5, 1]) {
      const { scale, x, y } = backgroundTransform(design, size, { x: focal, y: focal });
      expect(x).toBeLessThanOrEqual(epsilon);
      expect(y).toBeLessThanOrEqual(epsilon);
      expect(x + design.width * scale).toBeGreaterThanOrEqual(size.width - epsilon);
      expect(y + design.height * scale).toBeGreaterThanOrEqual(size.height - epsilon);
    }
  });

  it.each(cases)('crops the side away from the focal point for %s', (_name, design, size) => {
    const at = (fx: number, fy: number) => backgroundTransform(design, size, { x: fx, y: fy });
    const { scale } = at(0, 0);
    const spareX = size.width - design.width * scale;
    const spareY = size.height - design.height * scale;
    expect(at(0, 0).x).toBeCloseTo(0, 6);
    expect(at(0, 0).y).toBeCloseTo(0, 6);
    expect(at(0.5, 0.5).x).toBeCloseTo(spareX / 2, 6);
    expect(at(0.5, 0.5).y).toBeCloseTo(spareY / 2, 6);
    expect(at(1, 1).x).toBeCloseTo(spareX, 6);
    expect(at(1, 1).y).toBeCloseTo(spareY, 6);
  });

  it('keeps an inner focal point at the centre of the target when the crop allows it', () => {
    const { scale, x } = backgroundTransform({ width: 100, height: 100 }, { width: 50, height: 100 }, { x: 0.3, y: 0.5 });
    expect(scale).toBe(1);
    expect(x + 30 * scale).toBe(25);
  });
});

describe('contentTransform', () => {
  it.each(cases)('keeps the design inside and centred in the target for %s', (_name, design, size) => {
    const { scale, x, y } = contentTransform(design, size, size.safeArea);
    expect(scale).toBeCloseTo(Math.min(size.width / design.width, size.height / design.height), 12);
    expect(x).toBeGreaterThanOrEqual(-epsilon);
    expect(y).toBeGreaterThanOrEqual(-epsilon);
    expect(x + design.width * scale).toBeLessThanOrEqual(size.width + epsilon);
    expect(y + design.height * scale).toBeLessThanOrEqual(size.height + epsilon);
    expect(x * 2 + design.width * scale).toBeCloseTo(size.width, 6);
    expect(y * 2 + design.height * scale).toBeCloseTo(size.height, 6);
  });

  it.each([
    ['moves right the least distance into a left inset', { top: 0, right: 0, bottom: 0, left: 60 }, { x: 60, y: 0 }],
    ['moves left the least distance away from a right inset', { top: 0, right: 70, bottom: 0, left: 0 }, { x: 30, y: 0 }],
    ['stays centred when the inset leaves too little room', { top: 0, right: 0, bottom: 0, left: 120 }, { x: 50, y: 0 }],
    ['stays centred on an axis that does not fit', { top: 10, right: 0, bottom: 0, left: 0 }, { x: 50, y: 0 }],
  ])('%s', (_name, safeArea, expected) => {
    const { scale, x, y } = contentTransform({ width: 100, height: 100 }, { width: 200, height: 100 }, safeArea);
    expect({ scale, x, y }).toEqual({ scale: 1, ...expected });
  });
});

describe('panoramaSlice', () => {
  const fractional = { id: 'preview', width: 321.7, height: 699.1 };
  it.each([...cases, ['a fractional preview size', designs[0] ?? { width: 1, height: 1 }, fractional] as const])(
    'slices in order with shared whole-pixel edges for %s',
    (_name, design, size) => {
      for (let count = 1; count <= 10; count += 1) {
        const slices = Array.from({ length: count }, (_, index) => panoramaSlice(index, count, design, size, { x: 0.5, y: 0.5 }));
        expect(slices[0]?.left).toBe(0);
        expect(slices.at(-1)?.right).toBe(Math.round(count * size.width));
        slices.forEach((slice, index) => {
          expect(Number.isInteger(slice.left) && Number.isInteger(slice.right)).toBe(true);
          expect(slice.right).toBeGreaterThan(slice.left);
          const next = slices[index + 1];
          if (!next) return;
          expect(next.left).toBe(slice.right);
          expect(next.source.x).toBeCloseTo(slice.source.x + slice.source.width, 6);
        });
      }
    },
  );

  it('maps each slice of a strip that matches the target exactly to one design width', () => {
    const design = { width: 1320, height: 2868 };
    expect(panoramaSlice(2, 3, design, design, { x: 0.5, y: 0.5 })).toEqual({
      source: { x: 2640, y: 0, width: 1320, height: 2868 },
      left: 2640,
      right: 3960,
    });
  });
});

describe('spanOffset', () => {
  it.each([
    [0, 0, 0],
    [0, 1, -1320],
    [2, 0, 2640],
    [1, 3, -2640],
  ])('shifts a layer from slide %d to slide %d by %d', (home, slide, offset) => {
    expect(spanOffset(home, slide, 1320)).toBe(offset);
  });
});

describe('safeAreaFor', () => {
  const spec = { id: 'tall', label: 'Tall', width: 1000, height: 2000, store: 'apple', kind: 'phone', orientation: 'portrait', safeArea: { top: 100, right: 40, bottom: 200, left: 20 } } as const;

  it.each([
    ['returns the registry insets at the registry size', { width: 1000, height: 2000 }, { top: 100, right: 40, bottom: 200, left: 20 }],
    ['scales the insets with a smaller preview', { width: 250, height: 500 }, { top: 25, right: 10, bottom: 50, left: 5 }],
    ['scales each axis by its own ratio', { width: 500, height: 1000 * 2 }, { top: 100, right: 20, bottom: 200, left: 10 }],
  ])('%s', (_name, target, expected) => {
    expect(safeAreaFor(spec, target)).toEqual(expected);
  });

  it('returns zero insets without a size', () => {
    expect(safeAreaFor(undefined, { width: 1000, height: 2000 })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
