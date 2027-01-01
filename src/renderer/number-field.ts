/** `precision` is the number of decimals a value keeps; `step` is one arrow press. With `wrap`, values outside the range go through it instead of being clamped. */
export type NumberRange = { min: number; max: number; step: number; precision: number; wrap?: (value: number) => number };

// CSS px of label drag per step.
const dragPxPerStep = 2;

const round = (value: number, precision: number): number => {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor || 0;
};

export const clampTo = (value: number, range: NumberRange): number =>
  round(range.wrap ? range.wrap(value) : Math.min(range.max, Math.max(range.min, value)), range.precision);

/** Moves by whole steps, ten at a time when `large`. A value already outside the range can move toward it but does not jump to its limit. */
export const stepBy = (value: number, steps: number, large: boolean, range: NumberRange): number =>
  clampTo(value + steps * range.step * (large ? 10 : 1), { ...range, min: Math.min(range.min, value), max: Math.max(range.max, value) });

/** Reads typed text, ignoring a unit after the number and taking a comma as the decimal mark; null when it is not a number. */
export const parseNumber = (text: string, range: NumberRange): number | null => {
  const match = /^\s*([-+]?\d*[.,]?\d+(?:e[-+]?\d+)?)/i.exec(text);
  const value = match?.[1] === undefined ? Number.NaN : Number(match[1].replace(',', '.'));
  return Number.isFinite(value) ? clampTo(value, range) : null;
};

export const formatNumber = (value: number, precision: number): string => String(round(value, precision));

/** The room for the longest value of `range`, in widths of a digit, and for the word "Mixed" while it shows. A minus sign takes 3/4 of a digit, a decimal mark 1/2. */
export const valueWidth = ({ min, max, precision }: NumberRange, mixed: boolean): number => {
  const digits = String(Math.floor(Math.max(Math.abs(min), Math.abs(max)))).length + precision;
  return Math.max(mixed ? 4.5 : 0, digits + (min < 0 ? 0.75 : 0) + (precision > 0 ? 0.5 : 0));
};

/** The value after dragging the label `dx` CSS px from `start`. */
export const dragTo = (start: number, dx: number, large: boolean, range: NumberRange): number =>
  stepBy(start, Math.trunc(dx / dragPxPerStep), large, range);

/** The value of a slider whose thumb, `thumb` CSS px wide, is centred at `x`; it stops where the thumb meets the end of the slider. With `rtl`, `min` is at the right. */
export const sliderValueAt = (x: number, { left, width }: { left: number; width: number }, thumb: number, { min, max, step }: Pick<NumberRange, 'min' | 'max' | 'step'>, rtl = false): number => {
  const share = Math.min(1, Math.max(0, (x - left - thumb / 2) / (width - thumb)));
  return min + Math.round(((rtl ? 1 - share : share) * (max - min)) / step) * step;
};

/** The value all of `values` share at the shown precision, 'mixed' when they differ, or null when there are none. */
export const sharedValue = (values: readonly number[], precision: number): number | 'mixed' | null => {
  const [first] = values;
  if (first === undefined) return null;
  return values.every((value) => round(value, precision) === round(first, precision)) ? round(first, precision) : 'mixed';
};

/** One step for a wheel turn. Shift makes a turn sideways, so the horizontal delta counts then; a sideways swipe and a pinch (which
 * arrives with Control) step nothing. */
export const wheelStep = ({ deltaX, deltaY, shiftKey, ctrlKey }: { deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean }): number => {
  const delta = ctrlKey ? 0 : deltaY !== 0 ? deltaY : shiftKey ? deltaX : 0;
  return delta === 0 ? 0 : delta < 0 ? 1 : -1;
};
