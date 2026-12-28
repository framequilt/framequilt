import type { Page } from '@playwright/test';

export const ns = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
export const svg = (body: string, attributes = 'width="40" height="40"'): string => `<svg ${ns} ${attributes}>${body}</svg>`;
// Every outside address is one that cannot resolve; the app also runs with every host name mapped to nothing.
export const outside = 'https://outside.invalid';
// A script that ran would set this flag on the page, ask for an address and add an element to the page.
const run = (key: string): string => `top.svgRan='${key}';parent.svgRan='${key}';fetch('${outside}/${key}');document.body.append(document.createElement('svg'));`;
export const big = 'width="2000" height="2000"';
export const useChain = (levels: number, fan: number): string => {
  let defs = '<rect id="g0" width="4" height="4" fill="#E8590C"/>';
  for (let level = 1; level <= levels; level += 1) defs += `<g id="g${String(level)}">${Array.from({ length: fan }, (_, k) => `<use href="#g${String(level - 1)}" x="${String(k)}"/>`).join('')}</g>`;
  return svg(`<defs>${defs}</defs><use href="#g${String(levels)}"/>`, big);
};
const text = (value: string): number[] => [...new TextEncoder().encode(value)];
// Large files are built in the page from a head and a repeated pattern, so they never pass through the test runner.
export type Repeated = { head?: number[]; pattern: string; length: number };
const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];

// A heavy drawing may finish in time on one machine and not on another; either way it ends within the time limit.
const drawnOrRefused = ['ok', 'svg-not-drawn', 'svg-too-slow'] as const;
export type Outcome = string | typeof drawnOrRefused;
// A drawing with no visible pixel is refused, so each drawing below shows at least this.
const mark = '<rect width="4" height="4" fill="#E8590C"/>';

// Name, file and the outcome adding it must give. SVG files are drawn outside the page, where no script runs and nothing loads; the
// others test that recognising a file stays fast whatever it holds.
export const files: [string, number[] | Repeated, Outcome][] = [
  ['a plain drawing', text(svg('<rect width="40" height="40" fill="#E8590C"/>')), 'ok'],
  ['an inline script', text(svg(`${mark}<script>${run('script')}</script>`)), 'ok'],
  ['an onload handler on the root', text(svg(mark, `width="40" height="40" onload="${run('onload')}"`)), 'ok'],
  ['an outside image and style sheet', text(svg(`${mark}<style>@import url(${outside}/a.css);</style><image href="${outside}/b.png" width="40" height="40"/>`)), 'ok'],
  ['a foreign object with HTML', text(svg(`${mark}<foreignObject width="40" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><img src="${outside}/fo"/></div></foreignObject>`)), 'ok'],
  ['a large square with a dash of a hundredth of a unit', text(svg('<rect x="10" y="10" width="1980" height="1980" fill="none" stroke="#000" stroke-width="4" stroke-dasharray="0.01"/>', big)), drawnOrRefused],
  ['a chain of 24 drop shadows', text(svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(24)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big)), drawnOrRefused],
  ['a filter applied through a custom property', text(svg(`<style>:root{--f:url(#f)} rect{filter:var(--f)}</style><filter id="f"><feGaussianBlur stdDeviation="40"/></filter>${'<rect width="2000" height="2000"/>'.repeat(600)}`, big)), drawnOrRefused],
  ['groups with opacity nested 800 deep', text(svg(`${mark}${'<g opacity="0.99">'.repeat(800)}<rect width="2000" height="2000"/>${'</g>'.repeat(800)}`, big)), drawnOrRefused],
  ['nested uses ten wide and five deep', text(useChain(5, 10)), drawnOrRefused],
  ['a root with a namespace prefix', text('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="40" height="40"><svg:rect width="4" height="4" fill="#E8590C"/></svg:svg>'), 'ok'],
  ['a byte order mark before the root', [0xef, 0xbb, 0xbf, ...text(svg(mark))], 'ok'],
  ['a root after a long DOCTYPE', text(`<!DOCTYPE svg [${'<!ENTITY e "x">'.repeat(2000)}]>${svg(mark)}`), 'ok'],
  ['30 comments before an HTML root', text(`${'<!-- -->'.repeat(30)}<html>`), 'unsupported-format'],
  ['200 comments before an HTML root', text(`${'<!-- -->'.repeat(200)}<html>`), 'unsupported-format'],
  ['5,000 comments before an SVG root', text(`${'<!-- a comment -->'.repeat(5000)}${svg('')}`), 'unsupported-format'],
  ['a megabyte of <!', { pattern: '<!', length: 1024 * 1024 }, 'unsupported-format'],
  ['50 MB of <', { pattern: '<', length: 50_000_000 }, 'unsupported-format'],
  ['a JPEG of 50 MB of fill bytes', { head: [0xff, 0xd8], pattern: '\xff', length: 50_000_000 }, 'unreadable'],
  ['an AVIF of millions of empty boxes', { head: [...u32be(16), ...text('ftypavif'), 0, 0, 0, 0], pattern: '\x00\x00\x00\x08free', length: 50_000_000 }, 'unreadable'],
  ['a 50 MB list of file brands', { head: [...u32be(50_000_000), ...text('ftyp')], pattern: 'mif1', length: 50_000_000 }, 'unsupported-format'],
  ['SVG text in UTF-16', [0xff, 0xfe, ...text(svg('')).flatMap((code) => [code, 0])], 'unsupported-format'],
];

/** Whether a file with this outcome goes to be drawn; any other is refused from its bytes. */
export const opensWindow = (expected: Outcome): boolean => expected === 'ok' || Array.isArray(expected);

/** The file `keepFile` leaves in the page. */
export type FileWindow = { file: Uint8Array<ArrayBuffer> };

/** Builds the file in the page and keeps it there as `window.file`, so a measurement of adding it covers nothing else. */
export const keepFile = (page: Page, file: number[] | Repeated): Promise<void> =>
  page.evaluate((bytes) => {
    if (Array.isArray(bytes)) {
      Object.assign(window, { file: new Uint8Array(bytes) });
      return;
    }
    const repeated = new Uint8Array(bytes.length);
    for (let i = 0; i < repeated.length; i += 1) repeated[i] = bytes.pattern.charCodeAt(i % bytes.pattern.length);
    repeated.set(bytes.head ?? []);
    Object.assign(window, { file: repeated });
  }, file);
