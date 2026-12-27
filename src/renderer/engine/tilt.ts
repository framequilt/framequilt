import type { Point } from '../../shared/model/types';
import type { Rect } from './geometry';
import type { Size } from './mapping';

/** Canvas `setTransform(a, b, c, d, e, f)` order. */
export type Affine = [number, number, number, number, number, number];
/** `corners` are the projected ones, clockwise from the top left; neighbours share theirs exactly. */
export type TiltCell = { source: Rect; transform: Affine; corners: Point[] };

// Camera distance as a multiple of the longer side, so the look does not change with the target size.
export const cameraDistance = 3;
// Target pixels per cell, with a floor of cells per axis so small previews still bend smoothly.
const cellPixels = 32;
const minCells = 8;
const maxCells = 512;

/**
 * Maps a point of a flat image to where the image tilted about its centre shows it, in the same pixel frame; `z` is pixels behind the image.
 * Degrees: positive x tips the top edge away, positive y turns the right edge away.
 */
export const projectTilt = (size: Size, tilt: Point): ((point: Point, z?: number) => Point) => {
  const ax = (tilt.x * Math.PI) / 180;
  const ay = (tilt.y * Math.PI) / 180;
  const cx = size.width / 2;
  const cy = size.height / 2;
  const distance = cameraDistance * Math.max(size.width, size.height);
  return ({ x, y }, z = 0) => {
    const dx = x - cx;
    const dy = y - cy;
    const y1 = dy * Math.cos(ax) + z * Math.sin(ax);
    const z1 = -dy * Math.sin(ax) + z * Math.cos(ax);
    const x2 = dx * Math.cos(ay) - z1 * Math.sin(ay);
    const z2 = dx * Math.sin(ay) + z1 * Math.cos(ay);
    const f = distance / (distance + z2);
    return { x: cx + x2 * f, y: cy + y1 * f };
  };
};

const cells = (length: number): number => Math.min(maxCells, Math.max(minCells, Math.ceil(length / cellPixels)));

/** Cell counts for a flat image of `size` target pixels; a pure function of the size so output stays deterministic. */
export const tiltGrid = (size: Size): { columns: number; rows: number } => ({ columns: cells(size.width), rows: cells(size.height) });

/** Each cell of the flat image, held `z` pixels behind the front, with the affine transform that best fits the projection of its four corners. */
export const tiltCells = (size: Size, tilt: Point, z = 0): TiltCell[] => {
  const project = projectTilt(size, tilt);
  const { columns, rows } = tiltGrid(size);
  const result: TiltCell[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x0 = (column * size.width) / columns;
      const x1 = ((column + 1) * size.width) / columns;
      const y0 = (row * size.height) / rows;
      const y1 = ((row + 1) * size.height) / rows;
      const p00 = project({ x: x0, y: y0 }, z);
      const p10 = project({ x: x1, y: y0 }, z);
      const p01 = project({ x: x0, y: y1 }, z);
      const p11 = project({ x: x1, y: y1 }, z);
      const w = x1 - x0;
      const h = y1 - y0;
      const a = (p10.x - p00.x + p11.x - p01.x) / (2 * w);
      const b = (p10.y - p00.y + p11.y - p01.y) / (2 * w);
      const c = (p01.x - p00.x + p11.x - p10.x) / (2 * h);
      const d = (p01.y - p00.y + p11.y - p10.y) / (2 * h);
      const centreX = (p00.x + p10.x + p01.x + p11.x) / 4;
      const centreY = (p00.y + p10.y + p01.y + p11.y) / 4;
      const sx = x0 + w / 2;
      const sy = y0 + h / 2;
      result.push({ source: { x: x0, y: y0, width: w, height: h }, corners: [p00, p10, p11, p01], transform: [a, b, c, d, centreX - a * sx - c * sy, centreY - b * sx - d * sy] });
    }
  }
  return result;
};
