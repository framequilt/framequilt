import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context2D } from '../../../../src/renderer/engine/canvas';
import { diagonalCoverage, drawPattern, lineCoverage, markCentres } from '../../../../src/renderer/engine/pattern';

const rounded = (values: ArrayLike<number>): number[] => Array.from(values, (value) => Math.round(value * 1e9) / 1e9);

describe('lineCoverage', () => {
  it('gives each pixel the length of line inside it', () => {
    expect(rounded(lineCoverage(4, 2, 100, 0.5))).toEqual([0, 0.25, 0.25, 0]);
  });

  it('adds the lines that share a pixel, including those centred before the first pixel', () => {
    expect(rounded(lineCoverage(3, -0.25, 0.5, 0.25))).toEqual([0.5, 0.5, 0.5]);
  });
});

describe('diagonalCoverage', () => {
  it('splits a band one pixel wide between the two diagonals it crosses', () => {
    expect(rounded(diagonalCoverage(6, 3, 100, 1))).toEqual([0, 0, 0.5, 0.5, 0, 0]);
  });

  it('spreads exactly the band width over the diagonals', () => {
    const sum = diagonalCoverage(30, 10.3, 100, 0.7).reduce((total, value) => total + value, 0);
    expect(sum).toBeCloseTo(0.7, 12);
  });

  it('repeats the band every period, before and after the origin', () => {
    const values = diagonalCoverage(40, 17.25, 6.5, 2.1);
    for (let n = 0; n + 13 < 40; n += 1) expect(values[n + 13]).toBeCloseTo(values[n] ?? Number.NaN, 12);
  });
});

describe('markCentres', () => {
  it('rounds each centre to the nearest step of a pixel', () => {
    expect(markCentres(0.3, 10, 20, 0, 4)).toEqual([
      { pixel: 5, step: 1 },
      { pixel: 15, step: 1 },
    ]);
  });

  it('includes the marks within reach of either end', () => {
    expect(markCentres(0, 10, 20, 6, 4)).toEqual([
      { pixel: -5, step: 0 },
      { pixel: 5, step: 0 },
      { pixel: 15, step: 0 },
      { pixel: 25, step: 0 },
    ]);
  });

  it('gives the same steps for a range moved by whole pixels', () => {
    const wide = markCentres(-3.718, 7.3125 * 1.434, 3000, 4, 16);
    const moved = markCentres(-3.718 - 1320, 7.3125 * 1.434, 1000, 4, 16).map(({ pixel, step }) => ({ pixel: pixel + 1320, step }));
    expect(moved.length).toBeGreaterThan(90);
    expect(wide).toEqual(expect.arrayContaining(moved));
  });
});

describe('drawPattern', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 0, -1])('draws only the ground for a scale of %s', (scale) => {
    const drawn: string[] = [];
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {
          // Browsers reject a size that is not a finite number.
          if (!Number.isFinite(width) || !Number.isFinite(height)) throw new TypeError('Value is not of type unsigned long');
          drawn.push('offscreen canvas');
        }
        getContext() {
          return new Proxy({ canvas: this }, { get: (target, key) => (key === 'canvas' ? target.canvas : () => undefined) });
        }
      },
    );
    const ctx = {
      canvas: { width: 40, height: 30 },
      save: () => undefined,
      restore: () => undefined,
      setTransform: () => undefined,
      fillRect: (...area: number[]) => drawn.push(`fillRect ${area.join(' ')}`),
      drawImage: () => drawn.push('drawImage'),
    } as unknown as Context2D;
    const known = drawPattern(ctx, { type: 'pattern', patternId: 'dots', scale, opacity: 0.6, colours: ['#0B3954', '#BFD7EA'] }, { scale: 1, x: 0, y: 0 });
    expect(known).toBe(true);
    expect(drawn).toEqual(['fillRect 0 0 40 30']);
  });
});

// Models only the alpha of each pixel: enough to see which draws a pixel of the target receives, and in which order.
const recordMarks = (patternId: string, flatAlpha: number, scale: number, at: { scale: number; x: number; y: number }): string[][] => {
  const writes: string[][] = Array.from({ length: 100 * 100 }, () => []);
  class FakeCanvas {
    readonly alpha: Uint8ClampedArray;
    constructor(
      readonly width: number,
      readonly height: number,
    ) {
      this.alpha = new Uint8ClampedArray(width * height);
    }
    getContext(): FakeContext {
      return new FakeContext(this);
    }
  }
  class FakeContext {
    globalCompositeOperation = 'source-over';
    globalAlpha = 1;
    fillStyle = '';
    imageSmoothingEnabled = true;
    private disc = { x: 0, y: 0, r: 0 };
    constructor(
      readonly canvas: FakeCanvas,
      readonly target = false,
    ) {}
    save(): void {}
    restore(): void {}
    setTransform(): void {}
    fillRect(): void {}
    clearRect(): void {
      this.canvas.alpha.fill(0);
    }
    beginPath(): void {}
    arc(x: number, y: number, r: number): void {
      this.disc = { x, y, r };
    }
    // 255 for a pixel inside the disc, 0 for one it misses, 128 for one its edge crosses.
    fill(): void {
      const { x: cx, y: cy, r } = this.disc;
      for (let y = 0; y < this.canvas.height; y += 1) {
        for (let x = 0; x < this.canvas.width; x += 1) {
          const far = Math.max(...[x, x + 1].flatMap((px) => [y, y + 1].map((py) => Math.hypot(px - cx, py - cy))));
          const near = Math.hypot(Math.max(x - cx, 0, cx - x - 1), Math.max(y - cy, 0, cy - y - 1));
          this.canvas.alpha[y * this.canvas.width + x] = far <= r ? 255 : near >= r ? 0 : 128;
        }
      }
    }
    putImageData(image: ImageData): void {
      for (let i = 0; i < this.canvas.alpha.length; i += 1) this.canvas.alpha[i] = image.data[i * 4 + 3] ?? 0;
    }
    getImageData(): { data: Uint8ClampedArray } {
      return { data: Uint8ClampedArray.of(11, 57, 84, flatAlpha) };
    }
    drawImage(image: FakeCanvas, ...at: number[]): void {
      if (!this.target) {
        const [dx = 0, dy = 0] = at;
        if (this.globalCompositeOperation === 'copy') this.canvas.alpha.fill(0);
        for (let y = 0; y < image.height; y += 1) {
          for (let x = 0; x < image.width; x += 1) {
            if (x + dx < 0 || x + dx >= this.canvas.width || y + dy < 0 || y + dy >= this.canvas.height) continue;
            const index = (y + dy) * this.canvas.width + x + dx;
            this.canvas.alpha[index] = (this.globalCompositeOperation === 'lighter' ? (this.canvas.alpha[index] ?? 0) : 0) + (image.alpha[y * image.width + x] ?? 0);
          }
        }
        return;
      }
      const [sx = 0, sy = 0, sw = image.width, sh = image.height, dx = 0, dy = 0, dw = sw, dh = sh] = at.length === 8 ? at : [0, 0, image.width, image.height, ...at];
      for (let y = Math.max(0, dy); y < Math.min(100, dy + dh); y += 1) {
        for (let x = Math.max(0, dx); x < Math.min(100, dx + dw); x += 1) {
          const source = (sy + Math.floor(((y - dy + 0.5) * sh) / dh)) * image.width + sx + Math.floor(((x - dx + 0.5) * sw) / dw);
          const alpha = image.alpha[source] ?? 0;
          // A draw at alpha 0 leaves the pixel as it was.
          if (alpha > 0) writes[y * 100 + x]?.push(`${this.globalCompositeOperation} ${String(alpha)}`);
        }
      }
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal(
    'ImageData',
    class {
      readonly data: Uint8ClampedArray;
      constructor(width: number, height: number) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    },
  );
  const ctx = new FakeContext(new FakeCanvas(100, 100), true) as unknown as Context2D;
  drawPattern(ctx, { type: 'pattern', patternId, scale, opacity: 0.6, colours: ['#0B3954', '#BFD7EA'] }, at);
  return writes;
};

describe('drawPattern on fully covered pixels', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Blending the flat colour over itself at partial alpha is not exact on every processor.
  // Dots 4 pixels apart centred on pixel centres: the rows of dots overlap and each dot covers one pixel fully.
  const denseDots = { scale: 5 / 6, x: 0.5, y: 0.5 };
  const plain = { scale: 1, x: 0, y: 0 };
  it.each([
    ['grid', 255, 1, plain],
    ['grid', 128, 1, plain],
    ['stripes', 255, 1, plain],
    ['stripes', 128, 1, plain],
    ['dots', 255, 0.1, denseDots],
    ['dots', 128, 0.1, denseDots],
  ])('ends every fully covered pixel of %s with a draw that replaces it, for a flat colour of alpha %s', (patternId, flatAlpha, scale, at) => {
    const writes = recordMarks(patternId, flatAlpha, scale, at);
    const blended = writes.flatMap((pixel, index) => {
      if (!pixel.some((write) => write.endsWith(' 255'))) return [];
      const last = pixel.slice(flatAlpha === 255 ? -1 : -2).join(', ');
      return last === (flatAlpha === 255 ? 'source-over 255' : 'destination-out 255, lighter 255') ? [] : [`(${String(index % 100)}, ${String(Math.floor(index / 100))}): ${pixel.join(', ')}`];
    });
    expect(writes.some((pixel) => pixel.length > 0)).toBe(true);
    expect(blended).toEqual([]);
  });

  it.each([255, 128])(
    'draws the grid a second time only where a fully covered column crosses a partly covered row, for a flat colour of alpha %s',
    (flatAlpha) => {
      // Here the first vertical line covers exactly 254.5 / 255 of column 10, which a clamped byte stores as 254: not fully covered.
      const at = { scale: 1, x: 11.441960784313725, y: 0 };
      expect(255 * (lineCoverage(100, at.x, 48, 48 * 0.06)[10] ?? 0)).toBe(254.5);
      const levels = (origin: number) => Uint8ClampedArray.from(lineCoverage(100, origin, 48, 48 * 0.06), (cover) => 255 * cover);
      const [columns, rows] = [levels(at.x), levels(at.y)];
      const drawsPerPass = flatAlpha === 255 ? 1 : 2;
      const unexpected = recordMarks('grid', flatAlpha, 1, at).flatMap((pixel, index) => {
        const [column = 0, row = 0] = [columns[index % 100], rows[Math.floor(index / 100)]];
        const passes = Number(column > 0) + Number(row > 0) + Number(column === 255 && row > 0 && row < 255);
        return pixel.length === drawsPerPass * passes ? [] : [`(${String(index % 100)}, ${String(Math.floor(index / 100))}): ${pixel.join(', ')}`];
      });
      expect(unexpected).toEqual([]);
    },
  );
});
