import { describe, expect, it } from 'vitest';
import { normaliseRotation } from '../../../src/renderer/state/tree';
import { clampTo, dragTo, wheelStep, formatNumber, parseNumber, sharedValue, sliderValueAt, stepBy, valueWidth, type NumberRange } from '../../../src/renderer/number-field';

const range: NumberRange = { min: -100, max: 100, step: 1, precision: 0 };
const fine: NumberRange = { min: 0, max: 1, step: 0.01, precision: 2 };
const turn: NumberRange = { min: -180, max: 180, step: 1, precision: 1, wrap: normaliseRotation };

describe('number field logic', () => {
  it.each([
    [50, range, 50],
    [150, range, 100],
    [-150, range, -100],
    [12.6, range, 13],
    [0.456, fine, 0.46],
    [-0, range, 0],
    [270, turn, -90],
    [-190, turn, 170],
    [180, turn, 180],
    [450, turn, 90],
  ])('clamps or wraps and rounds %s', (value, to, expected) => {
    expect(clampTo(value, to)).toBe(expected);
  });

  it.each([
    [10, 1, false, 11],
    [10, -1, false, 9],
    [10, 1, true, 20],
    [10.4, 1, false, 11],
    [95, 1, true, 100],
    [-95, -1, true, -100],
  ])('steps %s by %s (large: %s) to %s', (value, steps, large, expected) => {
    expect(stepBy(value, steps, large, range)).toBe(expected);
  });

  it.each([
    [240, 0, false, 240],
    [240, 1, false, 240],
    [240, -1, false, 239],
    [240, -1, true, 230],
    [-240, 1, false, -239],
    [-240, -1, false, -240],
  ])('moves %s, which is outside the range, by %s (large: %s) to %s without a jump to the limit', (value, steps, large, expected) => {
    expect(stepBy(value, steps, large, range)).toBe(expected);
  });

  // A slider 216 px wide from x 100, so a 16 px thumb travels 200 px from 108.
  it.each([
    [108, 0, 100, 1, 0],
    [208, 0, 100, 1, 50],
    [308, 0, 100, 1, 100],
    [90, 0, 100, 1, 0],
    [400, 0, 100, 1, 100],
    [208, -180, 180, 1, 0],
    [159, 0, 100, 10, 30],
    [209, 5, 25, 4, 17],
  ])('reads x %s on a slider from %s to %s in steps of %s as %s', (x, min, max, step, expected) => {
    expect(sliderValueAt(x, { left: 100, width: 216 }, 16, { min, max, step })).toBe(expected);
  });

  it.each([
    [108, 100],
    [158, 75],
    [308, 0],
  ])('reads x %s on a right-to-left slider from 0 to 100 as %s', (x, expected) => {
    expect(sliderValueAt(x, { left: 100, width: 216 }, 16, { min: 0, max: 100, step: 1 }, true)).toBe(expected);
  });

  it.each([
    ['-180.0', turn, false, 5.25],
    ['-100', range, false, 3.75],
    ['-100000', { ...range, min: -100_000, max: 100_000 }, false, 6.75],
    ['100', { ...range, min: 0 }, false, 3],
    ['the word for mixed values', { ...range, min: 0 }, true, 4.5],
    ['-100000 typed over the word for mixed values', { ...range, min: -100_000, max: 100_000 }, true, 6.75],
  ])('keeps room for %s', (_longest, given, mixed, width) => {
    expect(valueWidth(given, mixed)).toBe(width);
  });

  it('steps a fractional range by its own step without float noise', () => {
    expect(stepBy(0.1, 2, false, fine)).toBe(0.12);
  });

  it.each([
    ['42', 42],
    [' 42 px ', 42],
    ['-7.4', -7],
    ['3,6', 4],
    ['250', 100],
    ['45°', 45],
    ['', null],
    ['abc', null],
    ['1e400', null],
  ])('parses %j as %s', (text, expected) => {
    expect(parseNumber(text, range)).toBe(expected);
  });

  it.each([
    [12, 0, '12'],
    [12.345, 1, '12.3'],
    [12.5, 2, '12.5'],
    [0.5, 0, '1'],
    [-0.0001, 2, '0'],
  ])('formats %s with %s decimals as %s', (value, precision, expected) => {
    expect(formatNumber(value, precision)).toBe(expected);
  });

  it.each([
    [10, 0, false, 10],
    [10, 9, false, 14],
    [10, -9, false, 6],
    [10, 4, true, 30],
    [10, 1000, false, 100],
  ])('drags from %s by %s px (large: %s) to %s', (start, dx, large, expected) => {
    expect(dragTo(start, dx, large, range)).toBe(expected);
  });

  it.each<[number[], number | 'mixed' | null]>([
    [[], null],
    [[5], 5],
    [[5, 5.0004], 5],
    [[5, 6], 'mixed'],
  ])('reads the shared value of %j as %s', (values, expected) => {
    expect(sharedValue(values, 0)).toBe(expected);
  });
});

describe('wheelStep', () => {
  // macOS turns Shift plus the wheel into a sideways scroll, so with Shift the horizontal delta counts; a sideways swipe or a pinch does not.
  it.each([
    [0, -100, false, false, 1],
    [0, 100, false, false, -1],
    [-100, 0, true, false, 1],
    [100, 0, true, false, -1],
    [30, -100, false, false, 1],
    [0, 0, false, false, 0],
    [-100, 0, false, false, 0],
    [100, 0, false, false, 0],
    [0, -100, false, true, 0],
    [0, 100, true, true, 0],
  ])('reads deltaX %s, deltaY %s, Shift %s and Control %s as %s steps', (deltaX, deltaY, shiftKey, ctrlKey, expected) => {
    expect(wheelStep({ deltaX, deltaY, shiftKey, ctrlKey })).toBe(expected);
  });
});
