import type { TextLayer } from '../../shared/model/types';
import type { Run, RunStyle } from './markup';

/** Lengths are design units; `lineHeight` is a multiple of the font size, `letterSpacing` a fraction of it. */
export type LayoutInput = {
  runs: readonly Run[];
  width: number;
  height: number;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  maxLines?: number;
  autoFit: boolean;
  direction: 'ltr' | 'rtl';
  align: TextLayer['align'];
  uppercase: boolean;
  measure: (text: string, style: RunStyle, fontSize: number) => number;
  /** Font ascent and descent as fractions of the font size; without them the baseline sits 0.8 em below the em box top. */
  metrics?: { ascent: number; descent: number };
};
/** `x` is the left edge and `y` the alphabetic baseline, relative to the box's top-left corner. */
export type LayoutSegment = { x: number; y: number; width: number; text: string; style: RunStyle };
export type LayoutResult = { lines: LayoutSegment[][]; fontSize: number; overflow: boolean };

// A fixed locale keeps line breaks independent of the host; dictionary-based word breaks do not depend on it.
const words = new Intl.Segmenter('und', { granularity: 'word' });
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });
const defaultMetrics = { ascent: 0.8, descent: 0.2 };
const fitStep = 0.5;
const minimumScale = 0.4;
// Largest share of its width by which a text may differ from its scaled width and still count as growing in step with the size.
const scaleTolerance = 1e-4;

type Span = { start: number; end: number };
type Paragraph = { text: string; runs: { start: number; end: number; style: RunStyle }[] };

const toParagraphs = (runs: readonly Run[], uppercase: boolean): Paragraph[] => {
  const paragraphs: Paragraph[] = [{ text: '', runs: [] }];
  for (const run of runs) {
    const parts = (uppercase ? run.text.toUpperCase() : run.text).split('\n');
    parts.forEach((part, index) => {
      if (index > 0) paragraphs.push({ text: '', runs: [] });
      const paragraph = paragraphs[paragraphs.length - 1];
      if (!paragraph || !part) return;
      paragraph.runs.push({ start: paragraph.text.length, end: paragraph.text.length + part.length, style: run.style });
      paragraph.text += part;
    });
  }
  return paragraphs;
};

const opening = /^[\p{Ps}\p{Pi}]+$/u;

// A line may start at any word; opening brackets and quotes right before it move with it.
const breakUnits = (text: string): Span[] => {
  const segments = [...words.segment(text)];
  const starts: number[] = [];
  segments.forEach((segment, i) => {
    if (i > 0 && !segment.isWordLike) return;
    let first = i;
    while (first > 0 && opening.test(segments[first - 1]?.segment ?? '')) first -= 1;
    const start = segments[first]?.index ?? 0;
    if (start > (starts.at(-1) ?? -1)) starts.push(start);
  });
  return starts.map((start, i) => ({ start, end: starts[i + 1] ?? text.length }));
};

const graphemeUnits = ({ start, end }: Span, text: string): Span[] =>
  [...graphemes.segment(text.slice(start, end))].map(({ index, segment }) => ({ start: start + index, end: start + index + segment.length }));

const graphemeCount = (text: string): number => [...graphemes.segment(text)].length;

const trimEnd = (text: string, span: Span): number => span.start + text.slice(span.start, span.end).trimEnd().length;

type Piece = { text: string; style: RunStyle; width: number };

const piecesOf = (paragraph: Paragraph, span: Span, input: LayoutInput, fontSize: number): Piece[] => {
  const end = trimEnd(paragraph.text, span);
  const spacing = input.letterSpacing * fontSize;
  return paragraph.runs.flatMap((run) => {
    const text = paragraph.text.slice(Math.max(run.start, span.start), Math.min(run.end, end));
    if (!text) return [];
    return [{ text, style: run.style, width: input.measure(text, run.style, fontSize) + spacing * (graphemeCount(text) - 1) }];
  });
};

const lineWidth = (pieces: readonly Piece[], spacing: number): number =>
  pieces.reduce((sum, piece) => sum + piece.width, 0) + spacing * Math.max(0, pieces.length - 1);

const wrap = (paragraph: Paragraph, input: LayoutInput, fontSize: number): Piece[][] => {
  const spacing = input.letterSpacing * fontSize;
  const widthOf = (span: Span): number => lineWidth(piecesOf(paragraph, span, input, fontSize), spacing);
  const queue = breakUnits(paragraph.text);
  const lines: Span[] = [];
  let line: Span | null = null;
  for (let unit = queue.shift(); unit; unit = queue.shift()) {
    if (!line) {
      const isSingleGrapheme = graphemeUnits(unit, paragraph.text).length === 1;
      if (widthOf(unit) <= input.width || isSingleGrapheme) line = { ...unit };
      else queue.unshift(...graphemeUnits(unit, paragraph.text));
      continue;
    }
    if (widthOf({ start: line.start, end: unit.end }) <= input.width) {
      line.end = unit.end;
      continue;
    }
    lines.push(line);
    line = null;
    queue.unshift(unit);
  }
  lines.push(line ?? { start: 0, end: 0 });
  return lines.map((span) => piecesOf(paragraph, span, input, fontSize));
};

const lineStart = (input: LayoutInput, width: number): number => {
  const align = input.align === 'start' ? (input.direction === 'rtl' ? 'right' : 'left') : input.align === 'end' ? (input.direction === 'rtl' ? 'left' : 'right') : input.align;
  if (align === 'left') return 0;
  return align === 'right' ? input.width - width : (input.width - width) / 2;
};

const position = (pieces: readonly Piece[], index: number, input: LayoutInput, fontSize: number): LayoutSegment[] => {
  const spacing = input.letterSpacing * fontSize;
  const lineBox = input.lineHeight * fontSize;
  const { ascent, descent } = input.metrics ?? defaultMetrics;
  const y = index * lineBox + (lineBox - (ascent + descent) * fontSize) / 2 + ascent * fontSize;
  const width = lineWidth(pieces, spacing);
  const rtl = input.direction === 'rtl';
  let cursor = lineStart(input, width) + (rtl ? width : 0);
  return pieces.map(({ text, style, width: pieceWidth }) => {
    const x = rtl ? cursor - pieceWidth : cursor;
    cursor = rtl ? x - spacing : x + pieceWidth + spacing;
    return { x, y, width: pieceWidth, text, style };
  });
};

const layoutAt = (input: LayoutInput, fontSize: number): { lines: Piece[][]; fits: boolean } => {
  const lines = toParagraphs(input.runs, input.uppercase).flatMap((paragraph) => wrap(paragraph, input, fontSize));
  const fits = lines.length * input.lineHeight * fontSize <= input.height && lines.length <= (input.maxLines ?? Infinity);
  return { lines, fits };
};

const result = (input: LayoutInput, fontSize: number, lines: Piece[][], fits: boolean): LayoutResult => ({
  lines: lines.map((pieces, index) => position(pieces, index, input, fontSize)),
  fontSize,
  overflow: !fits,
});

// Widths at any size, scaled from one measurement at the requested size.
const scaledMeasure = ({ measure, fontSize: requested }: LayoutInput): LayoutInput['measure'] => {
  const widths = new Map<string, number>();
  return (text, style, fontSize) => {
    const key = `${style} ${text}`;
    const width = widths.get(key) ?? measure(text, style, requested);
    widths.set(key, width);
    return (width * fontSize) / requested;
  };
};

// The last step that fits, given that `low` is taken to fit and `high` is not.
const lastFitting = (low: number, high: number, fits: (step: number) => boolean): number => {
  if (high - low <= 1) return low;
  const middle = Math.floor((low + high) / 2);
  return fits(middle) ? lastFitting(middle, high, fits) : lastFitting(low, middle, fits);
};

export const layoutText = (input: LayoutInput): LayoutResult => {
  const requested = layoutAt(input, input.fontSize);
  if (requested.fits || !input.autoFit) return result(input, input.fontSize, requested.lines, requested.fits);
  // Sizes are searched as whole multiples of fitStep.
  const low = Math.ceil((input.fontSize * minimumScale) / fitStep);
  const high = Math.ceil(input.fontSize / fitStep);
  const fitsWith = (measure: LayoutInput['measure']) => (step: number) => layoutAt({ ...input, measure }, step * fitStep).fits;
  const scaled = scaledMeasure(input);
  let inStep = true as boolean;
  const fitsInStep = fitsWith((text, style, fontSize) => {
    const width = input.measure(text, style, fontSize);
    if (Math.abs(width - scaled(text, style, fontSize)) > width * scaleTolerance) inStep = false;
    return width;
  });
  // A size not measured lately costs the browser a new shaping of the text, so the likely answer and the size above it are tried first.
  const guess = lastFitting(low, high, fitsWith(scaled));
  const found = fitsWith(scaled)(low) && fitsInStep(guess) && !fitsInStep(guess + 1);
  // shortcut: only the two sizes around the estimate are measured; a font out of step only at other sizes can differ from the full search,
  // so measure every size again if a font is found that does.
  const fits = fitsWith(input.measure);
  const step = found && inStep ? guess : fits(low) ? lastFitting(low, high, fits) : low;
  const best = layoutAt(input, step * fitStep);
  return result(input, step * fitStep, best.lines, best.fits);
};
