import { describe, expect, it } from 'vitest';
import { normaliseRotation } from '../../../src/renderer/state/tree';
import { clampTo, dragTo, wheelStep, formatNumber, parseNumber, sharedValue, stepBy, type NumberRange } from '../../../src/renderer/number-field';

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
