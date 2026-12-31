import { parseHex, type Rgb } from '../../shared/colour';
import { devicePack, getDevice, type Device, type DevicePart, type Material, type Side } from '../../shared/devices/devices';
import type { DeviceLayer, Point } from '../../shared/model/types';
import { rangeValue } from '../../shared/ranges';
import { offscreen, type Context2D } from './canvas';
import { frameExtent, frameMargins, isKey, protrusionOf, riseOf, spineSide, type Key, type Margins } from './device-frame';
import { createFrameStore } from './frame-store';
import { fitRect } from './mapping';
import { drawStatusBar } from './status-bar';
import { cameraDistance, projectTilt, tiltCells } from './tilt';

export type DeviceProblem = 'unknown-device' | 'unknown-finish';

type Finish = { colour: Rgb; material: Material };

const black: Rgb = { r: 0, g: 0, b: 0 };
const white: Rgb = { r: 255, g: 255, b: 255 };
const fallbackColour: Rgb = { r: 43, g: 45, b: 49 };
// Source pixels each projected cell reaches past its edges, so its picture fills the clip that bounds it.
const cellOverlap = 1;
// Straight segments per rounded corner of the side wall; enough that the shading steps do not show at full size.
const cornerSteps = 16;
// Light falls from the upper left, slightly in front; unit vector pointing toward the light, z toward the viewer is negative.
const light = { x: -0.45, y: -0.7, z: -0.55 };

/** Material shading along the light's axis: [position 0 to 1, lighten (positive) or darken (negative) 0 to 1]. */
const sheens: Record<Material, readonly (readonly [number, number])[]> = {
  matte: [
    [0, 0.2],
    [0.45, 0],
    [1, -0.3],
  ],
  brushed: [
    [0, 0.32],
    [0.16, 0.04],
    [0.3, 0.4],
    [0.48, -0.02],
    [0.68, 0.14],
    [1, -0.36],
  ],
  glossy: [
    [0, 0.12],
    [0.2, 0.62],
    [0.26, 0.08],
    [0.62, -0.06],
    [1, -0.42],
  ],
};

/** Shading across the side wall, from its front edge (0) to its back edge (1): a polished front chamfer, then a turn into shade. */
const wallProfile: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.06, 0.38],
  [0.16, 0.12],
  [0.5, 0],
  [0.84, -0.2],
  [0.92, 0],
  [1, -0.45],
];
// Slices of the wall across its thickness; even, so it splits in the middle.
const wallSlices = 20;

const profileAt = (profile: readonly (readonly [number, number])[], at: number): number => {
  const next = profile.findIndex(([position]) => position >= at);
  const [x1, y1] = profile[next] ?? [1, 0];
  const [x0, y0] = profile[next - 1] ?? [x1 - 1, y1];
  return y0 + ((y1 - y0) * (at - x0)) / (x1 - x0);
};

const mix = (from: Rgb, to: Rgb, t: number): Rgb => ({ r: from.r + (to.r - from.r) * t, g: from.g + (to.g - from.g) * t, b: from.b + (to.b - from.b) * t });
const shade = (colour: Rgb, amount: number): Rgb => (amount >= 0 ? mix(colour, white, amount) : mix(colour, black, -amount));
const rgba = ({ r, g, b }: Rgb, alpha = 1): string => `rgba(${String(Math.round(r))}, ${String(Math.round(g))}, ${String(Math.round(b))}, ${String(alpha)})`;

const bezelOf = ({ body, screen }: Device): number => Math.min(screen.x, screen.y, body.w - screen.x - screen.w, body.h - screen.y - screen.h);

// The metal band seen from the front; a frameless device has only its thin lip.
const bandOf = (device: Device): number => (device.kind === 'frameless' ? 0 : Math.min(bezelOf(device) * 0.42, Math.min(device.body.w, device.body.h) * 0.03));

// Canvases made for the draw under way; drawDevice frees all of them when it ends, however it ends.
const working: OffscreenCanvas[] = [];

const workCanvas = (width: number, height: number): OffscreenCanvasRenderingContext2D => {
  const made = offscreen(width, height);
  working.push(made.canvas);
  return made;
};

// A linear gradient across the body along the light, turned by the tilt so the highlight moves as the device turns.
const sheenGradient = (ctx: Context2D, w: number, h: number, finish: Finish, tilt: Point, spread = 1): CanvasGradient => {
  const angle = ((45 + tilt.y * 1.3 - tilt.x * 0.7) * Math.PI) / 180;
  const half = (Math.hypot(w, h) / 2) * spread;
  const dx = Math.cos(angle) * half;
  const dy = Math.sin(angle) * half;
  const gradient = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
  for (const [at, amount] of sheens[finish.material]) gradient.addColorStop(at, rgba(shade(finish.colour, amount)));
  return gradient;
};

const sideBox = (device: Device, side: Side, at: number, length: number, out: number, tuck: number): { x: number; y: number; w: number; h: number } => {
  const { w, h } = device.body;
  if (side === 'left') return { x: -out, y: at, w: out + tuck, h: length };
  if (side === 'right') return { x: w - tuck, y: at, w: out + tuck, h: length };
  if (side === 'top') return { x: at, y: -out, w: length, h: out + tuck };
  return { x: at, y: h - tuck, w: length, h: out + tuck };
};

// Lit along its outer face, dark where it leaves the body: reads as a rounded key standing off the side.
const paintKey = (ctx: Context2D, device: Device, finish: Finish, part: { side: Side; at: number; length: number }, out: number, radius: number): void => {
  const box = sideBox(device, part.side, part.at, part.length, out, out);
  const vertical = part.side === 'left' || part.side === 'right';
  const inward = part.side === 'left' || part.side === 'top';
  const from = vertical ? (inward ? box.x + box.w : box.x) : inward ? box.y + box.h : box.y;
  const to = vertical ? (inward ? box.x : box.x + box.w) : inward ? box.y : box.y + box.h;
  const across = vertical ? ctx.createLinearGradient(from, 0, to, 0) : ctx.createLinearGradient(0, from, 0, to);
  across.addColorStop(0, rgba(shade(finish.colour, -0.45)));
  across.addColorStop(0.5, rgba(shade(finish.colour, -0.1)));
  across.addColorStop(0.78, rgba(shade(finish.colour, 0.38)));
  across.addColorStop(1, rgba(shade(finish.colour, -0.3)));
  ctx.fillStyle = across;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.fill();
};

const paintCrown = (ctx: Context2D, device: Device, finish: Finish, part: { side: Side; at: number; length: number }): void => {
  const out = protrusionOf(device) * 3.2;
  paintKey(ctx, device, finish, part, out, out * 0.35);
  const box = sideBox(device, part.side, part.at, part.length, out, 0);
  const vertical = part.side === 'left' || part.side === 'right';
  ctx.strokeStyle = rgba(shade(finish.colour, -0.6), 0.45);
  ctx.lineWidth = part.length * 0.025;
  ctx.beginPath();
  for (let i = 1; i < 10; i += 1) {
    const t = (i / 10) * part.length;
    if (vertical) {
      ctx.moveTo(box.x + out * 0.15, part.at + t);
      ctx.lineTo(box.x + box.w - out * 0.15, part.at + t);
    } else {
      ctx.moveTo(part.at + t, box.y + out * 0.15);
      ctx.lineTo(part.at + t, box.y + box.h - out * 0.15);
    }
  }
  ctx.stroke();
};

// A moulded strap: a clean lit edge, a groove along each side, and sizing holes in the lower one.
const paintBand = (ctx: Context2D, device: Device, finish: Finish, part: { side: 'top' | 'bottom'; w: number; length: number }): void => {
  const { body } = device;
  const x = (body.w - part.w) / 2;
  const tuck = body.h * 0.25;
  const out = part.side === 'top' ? -1 : 1;
  const edge = part.side === 'top' ? 0 : body.h;
  const end = edge + out * part.length;
  const line = Math.min(part.w, part.length) * 0.011;
  // The strap's outline moved in by a distance, from under the case to its rounded end.
  const strapPath = (by: number): void => {
    const left = x + by;
    const right = x + part.w - by;
    const taper = part.w * 0.045;
    const round = Math.max(0, Math.min(part.length, part.w) * 0.16 - by);
    ctx.beginPath();
    ctx.moveTo(left, edge - out * tuck);
    ctx.lineTo(left, edge);
    ctx.arcTo(left + taper, end - out * by, x + part.w / 2, end - out * by, round);
    ctx.arcTo(right - taper, end - out * by, right, edge, round);
    ctx.lineTo(right, edge);
    ctx.lineTo(right, edge - out * tuck);
  };
  const strap = shade(finish.colour, -0.16);
  const across = ctx.createLinearGradient(x, 0, x + part.w, 0);
  for (const [at, amount] of [[0, 0.02], [0.3, 0.1], [0.7, 0], [1, -0.16]] as const) across.addColorStop(at, rgba(shade(strap, amount)));
  strapPath(0);
  ctx.closePath();
  ctx.fillStyle = across;
  ctx.fill();
  // Darkest right under the case, then level, then turning away around the wrist.
  const along = ctx.createLinearGradient(0, edge, 0, end);
  along.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  along.addColorStop(0.09, 'rgba(0, 0, 0, 0.12)');
  along.addColorStop(0.2, 'rgba(0, 0, 0, 0)');
  along.addColorStop(0.6, 'rgba(0, 0, 0, 0)');
  along.addColorStop(1, 'rgba(0, 0, 0, 0.26)');
  ctx.fillStyle = along;
  ctx.fill();
  const rim = ctx.createLinearGradient(x, 0, x + part.w, 0);
  rim.addColorStop(0, rgba(shade(strap, 0.5)));
  rim.addColorStop(0.5, rgba(shade(strap, 0.26)));
  rim.addColorStop(1, rgba(shade(strap, -0.42)));
  ctx.lineWidth = line;
  for (const [by, style] of [[0.5, rim], [7, 'rgba(0, 0, 0, 0.34)'], [8, 'rgba(255, 255, 255, 0.13)']] as const) {
    ctx.strokeStyle = style;
    strapPath(line * by);
    ctx.stroke();
  }
  if (part.side === 'top') return;
  const radius = Math.min(part.length, part.w) * 0.055;
  for (const at of [0.34, 0.56, 0.78]) {
    const y = edge + part.length * at;
    ctx.fillStyle = rgba(shade(strap, 0.3));
    ctx.beginPath();
    ctx.arc(x + part.w / 2, y + line * 0.8, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(shade(strap, -0.72));
    ctx.beginPath();
    ctx.arc(x + part.w / 2, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
};

/** Shading of a folded spine from its outer edge (0) to where it meets the body (1). */
const spineProfile: readonly (readonly [number, number])[] = [
  [0, -0.5],
  [0.3, 0.02],
  [0.52, 0.36],
  [0.8, -0.06],
  [1, -0.55],
];
const spineSlices = 24;

// Slices with the body's own corners, each less far out, so the shading follows the corner instead of cutting across it.
const paintSpine = (ctx: Context2D, device: Device, finish: Finish, side: 'left' | 'right'): void => {
  const { body } = device;
  const reach = protrusionOf(device) * 2.4;
  const r = body.cornerRadius;
  const width = r + reach * 2;
  for (let slice = 0; slice <= spineSlices; slice += 1) {
    const out = reach * (1 - slice / spineSlices);
    ctx.fillStyle = rgba(shade(finish.colour, profileAt(spineProfile, slice / spineSlices)));
    ctx.beginPath();
    if (side === 'left') ctx.roundRect(-out, 0, width, body.h, [r, 0, 0, r]);
    else ctx.roundRect(body.w + out - width, 0, width, body.h, [0, r, r, 0]);
    ctx.fill();
  }
};

const hasPartsBehind = (device: Device): boolean => device.parts.some((part) => part.kind === 'band') || spineSide(device) !== undefined;

// Straps and a folded spine leave the body half way down its thickness, so a tilted frame projects them on their own.
const paintBehind = (ctx: Context2D, device: Device, finish: Finish): void => {
  for (const part of device.parts) if (part.kind === 'band') paintBand(ctx, device, finish, part);
  const spine = spineSide(device);
  if (spine) paintSpine(ctx, device, finish, spine);
};

const paintBase = (ctx: Context2D, device: Device, finish: Finish, part: { w: number; h: number }): void => {
  const { body } = device;
  const x = (body.w - part.w) / 2;
  const y = body.h;
  const round = part.h * 0.5;
  const taper = part.h * 0.35;
  const slab = ctx.createLinearGradient(0, y, 0, y + part.h);
  slab.addColorStop(0, rgba(shade(finish.colour, 0.5)));
  slab.addColorStop(0.1, rgba(shade(finish.colour, 0.12)));
  slab.addColorStop(0.55, rgba(shade(finish.colour, -0.02)));
  slab.addColorStop(1, rgba(shade(finish.colour, -0.5)));
  ctx.fillStyle = slab;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + part.w, y);
  ctx.arcTo(x + part.w - taper, y + part.h, x + part.w / 2, y + part.h, round);
  ctx.arcTo(x + taper, y + part.h, x, y, round);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
  ctx.fillRect(body.w * 0.08, y, body.w * 0.84, part.h * 0.07);
  const scoop = part.w * 0.06;
  const dip = ctx.createLinearGradient(0, y, 0, y + part.h * 0.34);
  dip.addColorStop(0, rgba(shade(finish.colour, -0.38)));
  dip.addColorStop(1, rgba(shade(finish.colour, 0.08)));
  ctx.fillStyle = dip;
  ctx.beginPath();
  ctx.ellipse(body.w / 2, y, scoop, part.h * 0.34, 0, 0, Math.PI);
  ctx.fill();
};

// Dark glass lit from the upper left and a picture glyph: a screen waiting for its screenshot, not a hole.
const paintPlaceholder = (ctx: Context2D, screen: Device['screen']): void => {
  const ground = ctx.createLinearGradient(screen.x, screen.y, screen.x + screen.w * 0.35, screen.y + screen.h);
  ground.addColorStop(0, '#343B4B');
  ground.addColorStop(0.4, '#232934');
  ground.addColorStop(1, '#12151B');
  ctx.fillStyle = ground;
  ctx.fillRect(screen.x, screen.y, screen.w, screen.h);
  const size = Math.min(screen.w, screen.h) * 0.16;
  const x = screen.x + (screen.w - size) / 2;
  const y = screen.y + (screen.h - size * 0.8) / 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = size * 0.055;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.roundRect(x, y, size, size * 0.8, size * 0.14);
  ctx.moveTo(x + size * 0.12, y + size * 0.68);
  ctx.lineTo(x + size * 0.38, y + size * 0.4);
  ctx.lineTo(x + size * 0.58, y + size * 0.6);
  ctx.lineTo(x + size * 0.7, y + size * 0.5);
  ctx.lineTo(x + size * 0.88, y + size * 0.68);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.beginPath();
  ctx.arc(x + size * 0.72, y + size * 0.26, size * 0.08, 0, Math.PI * 2);
  ctx.fill();
};

const paintLens = (ctx: Context2D, x: number, y: number, radius: number): void => {
  const lens = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.3, 0, x, y, radius);
  lens.addColorStop(0, '#3A4766');
  lens.addColorStop(0.45, '#141A28');
  lens.addColorStop(1, '#05060A');
  ctx.fillStyle = lens;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(x - radius * 0.35, y - radius * 0.35, radius * 0.18, 0, Math.PI * 2);
  ctx.fill();
};

const paintCutout = (ctx: Context2D, part: DevicePart): void => {
  if (part.kind === 'island') {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    const r = Math.min(part.w, part.h) / 2;
    ctx.roundRect(part.x, part.y, part.w, part.h, r);
    ctx.fill();
    paintLens(ctx, part.x + part.w - r, part.y + part.h / 2, r * 0.48);
  } else if (part.kind === 'punch-hole') {
    const r = part.w / 2;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(part.x + r, part.y + r, r, 0, Math.PI * 2);
    ctx.fill();
    paintLens(ctx, part.x + r, part.y + r, r * 0.62);
  } else if (part.kind === 'notch') {
    const flare = part.h * 0.3;
    const round = part.h * 0.45;
    const bottom = part.y + part.h;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(part.x - flare, part.y);
    ctx.quadraticCurveTo(part.x, part.y, part.x, part.y + flare);
    ctx.arcTo(part.x, bottom, part.x + round, bottom, round);
    ctx.arcTo(part.x + part.w, bottom, part.x + part.w, bottom - round, round);
    ctx.lineTo(part.x + part.w, part.y + flare);
    ctx.quadraticCurveTo(part.x + part.w, part.y, part.x + part.w + flare, part.y);
    ctx.closePath();
    ctx.fill();
    paintLens(ctx, part.x + part.w / 2, part.y + part.h * 0.45, part.h * 0.2);
  } else if (part.kind === 'camera') {
    ctx.fillStyle = '#0D0F13';
    ctx.beginPath();
    ctx.arc(part.x, part.y, part.d / 2, 0, Math.PI * 2);
    ctx.fill();
    paintLens(ctx, part.x, part.y, part.d * 0.32);
  }
};

const paintCrease = (ctx: Context2D, device: Device, at: number, band: number): void => {
  const half = device.body.w * 0.012;
  const crease = ctx.createLinearGradient(at - half, 0, at + half, 0);
  crease.addColorStop(0, 'rgba(0, 0, 0, 0)');
  crease.addColorStop(0.4, 'rgba(0, 0, 0, 0.1)');
  crease.addColorStop(0.5, 'rgba(0, 0, 0, 0.22)');
  crease.addColorStop(0.57, 'rgba(255, 255, 255, 0.07)');
  crease.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = crease;
  ctx.fillRect(at - half, 0, half * 2, device.body.h);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(at - band * 0.12, 0, band * 0.24, band * 1.2);
  ctx.fillRect(at - band * 0.12, device.body.h - band * 1.2, band * 0.24, band * 1.2);
};

const tracePath = (ctx: Context2D, points: Point[]): void => {
  ctx.beginPath();
  for (const { x, y } of points) ctx.lineTo(x, y);
  ctx.closePath();
};

// A soft sheet of light with a crisp leading edge, and a thin streak behind it; both slide across the glass as the device turns.
const paintGlare = (ctx: Context2D, device: Device, strength: number, tilt: Point): void => {
  const { w, h } = device.body;
  const shift = (tilt.y / 35) * w * 0.25 - (tilt.x / 35) * w * 0.12;
  const from = { x: -0.25 * w + shift, y: -0.1 * h };
  const along = { x: 1.2 * w, y: 0.52 * h };
  const sheet = ctx.createLinearGradient(from.x, from.y, from.x + along.x, from.y + along.y);
  sheet.addColorStop(0, `rgba(255, 255, 255, ${String(0.13 * strength)})`);
  sheet.addColorStop(0.4, `rgba(255, 255, 255, ${String(0.05 * strength)})`);
  sheet.addColorStop(0.401, 'rgba(255, 255, 255, 0)');
  sheet.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  sheet.addColorStop(0.53, `rgba(255, 255, 255, ${String(0.06 * strength)})`);
  sheet.addColorStop(0.56, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheet;
  // Only the lit side of the streak: filling the clear rest costs as much as the light itself.
  const edge = { x: from.x + along.x * 0.57, y: from.y + along.y * 0.57 };
  tracePath(ctx, [
    { x: edge.x + along.y * 4, y: edge.y - along.x * 4 },
    { x: edge.x - along.y * 4, y: edge.y + along.x * 4 },
    { x: edge.x - along.y * 4 - along.x * 4, y: edge.y + along.x * 4 - along.y * 4 },
    { x: edge.x + along.y * 4 - along.x * 4, y: edge.y - along.x * 4 - along.y * 4 },
  ]);
  ctx.fill();
};

const roundRectPath = (ctx: Context2D, x: number, y: number, w: number, h: number, radius: number): void => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(radius, w / 2, h / 2)));
};

type RoundBox = { x: number; y: number; w: number; h: number; r: number };

// Fills between two boxes only: large gradients are slow, and the parts inside are painted over.
const fillRing = (ctx: Context2D, outer: RoundBox, inner: RoundBox): void => {
  roundRectPath(ctx, outer.x, outer.y, outer.w, outer.h, outer.r);
  ctx.roundRect(inner.x, inner.y, inner.w, inner.h, Math.max(0, inner.r));
  ctx.fill('evenodd');
};

const inset = (box: RoundBox, by: number): RoundBox => ({ x: box.x + by, y: box.y + by, w: box.w - by * 2, h: box.h - by * 2, r: box.r - by });

// The front face of a frame in device units, with the body's top left at the origin.
const faceOf = (ctx: Context2D, device: Device, finish: Finish, tilt: Point) => {
  const { body, screen } = device;
  const band = bandOf(device);
  const outside: RoundBox = { x: 0, y: 0, w: body.w, h: body.h, r: body.cornerRadius };
  const front = band > 0 ? ctx.createLinearGradient(0, 0, 0, body.h) : sheenGradient(ctx, body.w, body.h, finish, tilt);
  if (band > 0) {
    front.addColorStop(0, '#0C0D10');
    front.addColorStop(1, '#050506');
  }
  return {
    band,
    outside,
    glass: inset(outside, band),
    window: { x: screen.x, y: screen.y, w: screen.w, h: screen.h, r: screen.cornerRadius },
    front,
    hair: Math.max(body.w, body.h) * 0.0016,
    pixel: 1 / ctx.getTransform().a,
  };
};

// What lies under the screenshot; `tilt` only turns the light, so a zero tilt paints the flat frame.
const paintUnderScreen = (ctx: Context2D, device: Device, finish: Finish, tilt: Point): void => {
  const { body } = device;
  const { band, outside, glass, window, front, hair, pixel } = faceOf(ctx, device, finish, tilt);
  const p = protrusionOf(device);
  for (const part of device.parts) {
    if (isKey(part) && facesViewer(part.side, tilt)) continue;
    if (part.kind === 'button') paintKey(ctx, device, finish, part, p, p * 0.9);
    if (part.kind === 'crown') paintCrown(ctx, device, finish, part);
  }

  // How far each painted part reaches under the next, so no gap shows between their smoothed edges.
  const lap = hair + pixel * 2;
  ctx.fillStyle = sheenGradient(ctx, body.w, body.h, finish, tilt);
  fillRing(ctx, outside, inset(band > 0 ? glass : window, lap));
  // Chamfer: a lit rim on the side facing the light, a dark one on the far side.
  const rim = ctx.createLinearGradient(0, 0, body.w, body.h);
  rim.addColorStop(0, 'rgba(255, 255, 255, 0.6)');
  rim.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
  rim.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = hair;
  roundRectPath(ctx, hair / 2, hair / 2, body.w - hair, body.h - hair, body.cornerRadius - hair / 2);
  ctx.stroke();

  if (band > 0) {
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.lineWidth = hair * 1.5;
    roundRectPath(ctx, glass.x, glass.y, glass.w, glass.h, glass.r);
    ctx.stroke();
    ctx.fillStyle = front;
    fillRing(ctx, inset(glass, hair * 0.5), inset(window, lap));
  }
  ctx.fillStyle = '#000000';
  roundRectPath(ctx, window.x, window.y, window.w, window.h, window.r);
  ctx.fill();
  // A turned laptop shows its deck instead, drawn in perspective.
  if (tilt.x === 0 && tilt.y === 0) for (const part of device.parts) if (part.kind === 'base') paintBase(ctx, device, finish, part);
};

const paintScreen = (ctx: Context2D, device: Device, layer: DeviceLayer, unitsPerDesign: number, screenshot: ImageBitmap | undefined): void => {
  const { screen } = device;
  ctx.save();
  roundRectPath(ctx, screen.x, screen.y, screen.w, screen.h, screen.cornerRadius);
  ctx.clip();
  if (screenshot) {
    const offset = { x: layer.screenshotOffset.x * unitsPerDesign, y: layer.screenshotOffset.y * unitsPerDesign };
    const placed = fitRect(screenshot, { x: screen.x, y: screen.y, width: screen.w, height: screen.h }, layer.screenshotFit, offset, layer.screenshotScale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(screenshot, placed.x, placed.y, placed.width, placed.height);
  } else {
    paintPlaceholder(ctx, screen);
  }
  if (layer.statusBar) drawStatusBar(ctx, device, layer.statusBar);
  ctx.restore();
};

// What lies over the screenshot: the screen's edge, the cut-out, the light on the glass.
const paintOverScreen = (ctx: Context2D, device: Device, finish: Finish, layer: DeviceLayer, tilt: Point): void => {
  const { body, screen } = device;
  const { band, glass, front, hair, pixel } = faceOf(ctx, device, finish, tilt);
  ctx.save();
  roundRectPath(ctx, screen.x, screen.y, screen.w, screen.h, screen.cornerRadius);
  ctx.clip();
  // Glass sits a little above the pixels: a soft dark inner border where the screen meets the bezel.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = hair * 2.4;
  roundRectPath(ctx, screen.x, screen.y, screen.w, screen.h, screen.cornerRadius);
  ctx.stroke();
  ctx.restore();
  // Canvas clips are not antialiased here, so an antialiased border covers the clip's stepped edge.
  ctx.strokeStyle = front;
  ctx.lineWidth = Math.max(hair, pixel * 2);
  roundRectPath(ctx, screen.x, screen.y, screen.w, screen.h, screen.cornerRadius);
  ctx.stroke();

  for (const part of device.parts) paintCutout(ctx, part);

  ctx.save();
  roundRectPath(ctx, glass.x, glass.y, glass.w, glass.h, glass.r);
  ctx.clip();
  for (const part of device.parts) if (part.kind === 'hinge' && part.at > 0 && part.at < body.w) paintCrease(ctx, device, part.at, Math.max(band, hair * 4));
  if (layer.glare) paintGlare(ctx, device, rangeValue(layer.glareStrength, 'glareStrength') * 2, tilt);
  ctx.restore();
  // The glass edge catches a thin line of light.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = hair * 0.8;
  roundRectPath(ctx, glass.x + hair, glass.y + hair, glass.w - hair * 2, glass.h - hair * 2, glass.r - hair);
  ctx.stroke();
};

// The body's outline as straight segments, clockwise from the top edge, each with its outward normal.
const outline = (x: number, y: number, w: number, h: number, radius: number): { points: Point[]; normals: Point[] } => {
  const r = Math.min(radius, w / 2, h / 2);
  const corners = [
    { cx: x + w - r, cy: y + r, start: -Math.PI / 2 },
    { cx: x + w - r, cy: y + h - r, start: 0 },
    { cx: x + r, cy: y + h - r, start: Math.PI / 2 },
    { cx: x + r, cy: y + r, start: Math.PI },
  ];
  const points: Point[] = [];
  for (const { cx, cy, start } of corners) {
    for (let i = 0; i <= cornerSteps; i += 1) {
      const angle = start + (i / cornerSteps) * (Math.PI / 2);
      points.push({ x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
    }
  }
  const normals = points.map((point, i) => {
    const next = points[(i + 1) % points.length] ?? point;
    const length = Math.hypot(next.x - point.x, next.y - point.y) || 1;
    return { x: (next.y - point.y) / length, y: -(next.x - point.x) / length };
  });
  return { points, normals };
};

const sideNormals: Record<Side, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

const turnNormal = (normal: Point, tilt: Point): Point & { z: number } => {
  const ax = (tilt.x * Math.PI) / 180;
  const ay = (tilt.y * Math.PI) / 180;
  const z1 = -normal.y * Math.sin(ax);
  return { x: normal.x * Math.cos(ay) - z1 * Math.sin(ay), y: normal.y * Math.cos(ax), z: normal.x * Math.sin(ay) + z1 * Math.cos(ay) };
};

const facesViewer = (side: Side, tilt: Point): boolean => turnNormal(sideNormals[side], tilt).z < 0;

// Each wall segment is shaded by how its turned normal faces the light, so the visible side darkens or catches light with the tilt.
const litColour = ({ x, y, z }: Point & { z: number }, finish: Finish): Rgb => {
  const lit = Math.max(0, (x * light.x + y * light.y + z * light.z) / Math.hypot(light.x, light.y, light.z));
  const gloss = finish.material === 'matte' ? 0 : lit ** 6 * (finish.material === 'glossy' ? 0.55 : 0.3);
  return shade(mix(shade(finish.colour, -0.34), shade(finish.colour, 0.3), lit), gloss);
};

const wallColour = (normal: Point, tilt: Point, finish: Finish): Rgb => litColour(turnNormal(normal, tilt), finish);

// Maps the body's own units, `z` behind its front, to the tilted picture.
type Place = (point: Point, z: number) => Point;

// Pixels a wall must show beyond the front's edge to be drawn: a thinner one breaks into dashes along that edge.
const minWallReach = 1;

/** How far, in pixels, `far` lies outside the edge from `from` to `to`, whose inside is on its right as in a clockwise outline. */
const reachBeyond = (from: Point, to: Point, far: Point): number => ((far.x - from.x) * (to.y - from.y) - (far.y - from.y) * (to.x - from.x)) / (Math.hypot(to.x - from.x, to.y - from.y) || Infinity);

// The body's side between two depths, given as shares of its thickness, in slices parallel to the front edge.
const paintWall = (ctx: Context2D, device: Device, finish: Finish, tilt: Point, place: Place, from: number, to: number): void => {
  const { w, h, cornerRadius, depth } = device.body;
  const { points, normals } = outline(0, 0, w, h, cornerRadius);
  const segments = points.flatMap((point, i) => {
    const next = points[(i + 1) % points.length] ?? point;
    const start = place(point, 0);
    const end = place(next, 0);
    if (reachBeyond(start, end, place(point, depth)) < minWallReach) return [];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const along = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    // A pixel further along and a pixel further in, so no gap shows beside the next segment or under the front's soft edge.
    const lapped = (at: Point, z: number, on: number, inward: number): Point => {
      const { x, y } = place(at, z);
      return { x: x + along.x * on - along.y * inward, y: y + along.y * on + along.x * inward };
    };
    return [{ point, next, lapped, colour: wallColour(normals[i] ?? point, tilt, finish) }];
  });
  // Each slice reaches back to the start and the next covers all but its rim: side by side, their soft edges would add up to a stepped one.
  for (let slice = Math.round(to * wallSlices) - 1; slice >= Math.round(from * wallSlices); slice -= 1) {
    const near = from * depth;
    const far = ((slice + 1) / wallSlices) * depth;
    const amount = profileAt(wallProfile, (slice + 0.5) / wallSlices);
    for (const { point, next, lapped, colour } of segments) {
      ctx.fillStyle = rgba(shade(colour, amount));
      tracePath(ctx, [lapped(point, near, 0, 1), lapped(next, near, 1, 1), lapped(next, far, 1, 0), lapped(point, far, 0, 0)]);
      ctx.fill();
    }
  }
};

// A key on a side that faces the viewer: slices stacked outward from the middle of the wall, lit on the outer one.
const paintRaisedKey = (ctx: Context2D, device: Device, finish: Finish, tilt: Point, place: Place, part: Key): void => {
  const { w, h, depth } = device.body;
  const crown = part.kind === 'crown';
  const rise = riseOf(device, part);
  const half = depth * (crown ? 0.27 : 0.15);
  const colour = wallColour(sideNormals[part.side], tilt, finish);
  const at = (along: number, z: number, out: number): Point => {
    if (part.side === 'left') return place({ x: -out, y: along }, z);
    if (part.side === 'right') return place({ x: w + out, y: along }, z);
    if (part.side === 'top') return place({ x: along, y: -out }, z);
    return place({ x: along, y: h + out }, z);
  };
  // `from` and `to` are shares of the key's width, 0 at the edge nearer the front.
  const slice = (out: number, grow = 0, from = 0, to = 1): void => {
    const top = depth / 2 - half + from * half * 2 - grow;
    const width = (to - from) * half * 2 + grow * 2;
    const { points } = outline(part.at - grow, top, part.length + grow * 2, width, half * (crown ? 0.5 : 1) + grow);
    tracePath(ctx, points.map(({ x, y }) => at(x, y, out)));
  };
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  slice(0, depth * 0.03);
  ctx.fill();
  const slices = 8;
  for (let i = 1; i < slices; i += 1) {
    ctx.fillStyle = rgba(shade(colour, -0.35 + (i / slices) * 0.3));
    slice((rise * i) / slices);
    ctx.fill();
  }
  for (const [from, to, amount] of [[0, 1, 0.02], [0, 0.88, 0.2], [0.06, 0.3, 0.5]] as const) {
    ctx.fillStyle = rgba(shade(colour, amount));
    slice(rise, 0, from, to);
    ctx.fill();
  }
  if (!crown) return;
  ctx.strokeStyle = rgba(shade(colour, -0.6), 0.55);
  ctx.lineWidth = Math.hypot(at(part.at, 0, rise).x - at(part.at + part.length, 0, rise).x, at(part.at, 0, rise).y - at(part.at + part.length, 0, rise).y) * 0.022;
  ctx.beginPath();
  for (let i = 1; i < 14; i += 1) {
    const along = part.at + (i / 14) * part.length;
    const start = at(along, depth / 2 - half * 0.9, rise);
    const end = at(along, depth / 2 + half * 0.9, rise);
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
  }
  ctx.stroke();
};

type Base = Extract<DevicePart, { kind: 'base' }>;

/** Places a point of a turned laptop's deck: `across` and `out` (from the hinge toward the viewer) in the body's units, `down` below its surface. */
type OnDeck = (across: number, out: number, down?: number) => Point;
type Deck = { on: OnDeck; halfAt: (out: number) => number; depth: number; thickness: number };

// Most the eye rises above a level deck, in degrees. It grows with the tilt from zero, where the deck is edge-on as in the flat frame.
const maxDeckRise = 18;

/** The deck stays level however far the lid leans; closed, the lid covers it, so it is as deep as the body is high. */
const deckOf = ({ body }: Device, base: Base, tilt: Point, place: Place, camera: number): Deck => {
  const depth = body.h;
  const angle = ((tilt.x + Math.min(maxDeckRise, Math.hypot(tilt.x, tilt.y) * 0.9)) * Math.PI) / 180;
  // The flat frame draws the front edge at the base's full size, so its true size is smaller by the perspective there.
  const nearer = 1 - depth / camera;
  const halfAt = (out: number): number => (body.w + (base.w * nearer - body.w) * (out / depth)) / 2;
  const on: OnDeck = (across, out, down = 0) =>
    place({ x: body.w / 2 + across, y: body.h + out * Math.sin(angle) + down * Math.cos(angle) }, down * Math.sin(angle) - out * Math.cos(angle));
  return { on, halfAt, depth, thickness: base.h * nearer };
};

const deckCorners = ({ on, halfAt, depth, thickness }: Deck): Point[] =>
  [-1, 1].flatMap((side) => [on(side * halfAt(0), 0), on(side * halfAt(depth), depth), on(side * halfAt(depth), depth, thickness)]);

const baseOf = (device: Device): Base | undefined => device.parts.find((part) => part.kind === 'base');

/** What a turned laptop shows, in the body's units from the frame's top left: its deck reaches out of the flat frame's box. */
const turnedBounds = (device: Device, base: Base, extent: { w: number; h: number }, margins: Margins, tilt: Point): { x: number; y: number; w: number; h: number } => {
  const size = { width: extent.w, height: extent.h };
  const project = projectTilt(size, tilt);
  const place: Place = ({ x, y }, z) => project({ x: x + margins.left, y: y + margins.top }, z);
  const { w, h, depth } = device.body;
  const points = [
    ...[0, w].flatMap((x) => [0, h].flatMap((y) => [place({ x, y }, 0), place({ x, y }, depth)])),
    ...deckCorners(deckOf(device, base, tilt, place, cameraDistance * Math.max(extent.w, extent.h))),
  ];
  const x = Math.min(...points.map((point) => point.x));
  const y = Math.min(...points.map((point) => point.y));
  return { x, y, w: Math.max(...points.map((point) => point.x)) - x, h: Math.max(...points.map((point) => point.y)) - y };
};

// Keyboard rows from the hinge: each row's height and its keys' widths, in key units.
const keyRows: readonly { height: number; keys: readonly number[] }[] = [
  { height: 0.6, keys: Array<number>(14).fill(1) },
  { height: 1, keys: [...Array<number>(12).fill(1), 1.7] },
  { height: 1, keys: [1.7, ...Array<number>(12).fill(1)] },
  { height: 1, keys: [1.9, ...Array<number>(10).fill(1), 1.9] },
  { height: 1, keys: [2.4, ...Array<number>(9).fill(1), 2.4] },
  { height: 1, keys: [1, 1, 1.3, 5.4, 1.3, 1, 1, 1] },
];

const paintDeck = (ctx: Context2D, device: Device, finish: Finish, tilt: Point, { on, halfAt, depth, thickness }: Deck): void => {
  const yaw = (tilt.y * Math.PI) / 180;
  const round = Math.min(depth * 0.08, halfAt(depth) * 0.2);
  // Clockwise from the hinge's left end; only the front corners are round.
  const edge: { across: number; out: number }[] = [
    { across: -halfAt(0), out: 0 },
    { across: halfAt(0), out: 0 },
  ];
  for (let i = 0; i <= cornerSteps; i += 1) {
    const turn = (i / cornerSteps) * (Math.PI / 2);
    const out = depth - round + Math.sin(turn) * round;
    edge.push({ across: halfAt(out) - round + Math.cos(turn) * round, out });
  }
  for (const { across, out } of edge.slice(2).reverse()) edge.push({ across: -across, out });
  ctx.lineWidth = 1;
  edge.forEach((from, i) => {
    const to = edge[(i + 1) % edge.length] ?? from;
    if (i === 0 || reachBeyond(on(from.across, from.out), on(to.across, to.out), on(from.across, from.out, thickness)) < minWallReach) return;
    const length = Math.hypot(to.across - from.across, to.out - from.out) || 1;
    const normal = { x: (to.out - from.out) / length, z: (to.across - from.across) / length };
    const colour = litColour({ x: normal.x * Math.cos(yaw) - normal.z * Math.sin(yaw), y: 0, z: normal.x * Math.sin(yaw) + normal.z * Math.cos(yaw) }, finish);
    for (const [top, bottom, amount] of [[0, 0.14, 0.42], [0.14, 0.45, 0.06], [0.45, 0.8, -0.1], [0.8, 1, -0.45]] as const) {
      ctx.fillStyle = rgba(shade(colour, amount));
      ctx.strokeStyle = ctx.fillStyle;
      tracePath(ctx, [on(from.across, from.out, top * thickness), on(to.across, to.out, top * thickness), on(to.across, to.out, bottom * thickness), on(from.across, from.out, bottom * thickness)]);
      ctx.fill();
      ctx.stroke();
    }
  });
  const rear = on(0, 0);
  const front = on(0, depth);
  const top = ctx.createLinearGradient(rear.x, rear.y, rear.x, front.y);
  for (const [at, amount] of [[0, -0.42], [0.12, -0.18], [0.6, 0], [1, 0.16]] as const) top.addColorStop(at, rgba(shade(finish.colour, amount)));
  ctx.fillStyle = top;
  tracePath(ctx, edge.map(({ across, out }) => on(across, out)));
  ctx.fill();

  // A patch of the deck between shares of its half width and of its depth.
  const patch = (left: number, right: number, from: number, to: number): void => {
    const near = halfAt(to * depth);
    const far = halfAt(from * depth);
    tracePath(ctx, [on(left * far, from * depth), on(right * far, from * depth), on(right * near, to * depth), on(left * near, to * depth)]);
  };
  ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
  patch(-0.86, 0.86, 0, 0.035);
  ctx.fill();
  const well = { side: 0.84, from: 0.1, to: 0.57 };
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  patch(-well.side, well.side, well.from, well.to);
  ctx.fill();
  const gap = 0.1;
  const rowUnit = (well.to - well.from) / (keyRows.reduce((sum, row) => sum + row.height, 0) + gap);
  let row = well.from + gap * rowUnit;
  for (const { height, keys } of keyRows) {
    const unit = (well.side * 2) / (keys.reduce((sum, width) => sum + width, 0) + gap);
    let key = -well.side + gap * unit;
    const bottom = row + (height - gap) * rowUnit;
    for (const width of keys) {
      const right = key + (width - gap) * unit;
      ctx.fillStyle = '#17191D';
      patch(key, right, row, bottom);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
      patch(key, right, row, row + (bottom - row) * 0.16);
      ctx.fill();
      key += width * unit;
    }
    row += height * rowUnit;
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
  patch(-0.25, 0.25, 0.63, 0.94);
  ctx.fill();
  ctx.stroke();
};

// A picture and where its top left lies in the frame of the flat sheet, in target pixels.
type Projected = { ctx: OffscreenCanvasRenderingContext2D; x: number; y: number };

// Canvas 2D has only affine transforms, so each grid cell of a flat image is drawn with the affine that fits its projected corners.
const drawCells = (out: Context2D, source: OffscreenCanvas, tilt: Point, z: number, left: number, top: number): void => {
  const size = { width: source.width, height: source.height };
  out.save();
  out.imageSmoothingQuality = 'high';
  for (const { source: cell, transform, corners } of tiltCells(size, tilt, z)) {
    const [a, b, c, d, e, f] = transform;
    out.save();
    // Clips are not antialiased here, so each pixel belongs to one cell; painted by two, a half-covered edge pixel shows as a speck.
    out.setTransform(1, 0, 0, 1, -left, -top);
    tracePath(out, corners);
    out.clip();
    out.setTransform(a, b, c, d, e - left, f - top);
    const x0 = Math.max(0, cell.x - cellOverlap);
    const y0 = Math.max(0, cell.y - cellOverlap);
    const x1 = Math.min(size.width, cell.x + cell.width + cellOverlap);
    const y1 = Math.min(size.height, cell.y + cell.height + cellOverlap);
    out.drawImage(source, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
    out.restore();
  }
  out.restore();
};

// What a turned frame shows behind its front, back to front: the far half of the side wall, the parts that leave the body at mid-thickness, the near half, a laptop's deck, the keys.
const projectSides = (size: { width: number; height: number }, behind: OffscreenCanvas | undefined, device: Device, finish: Finish, tilt: Point, pixels: number, origin: Point, pad: number): Projected => {
  const project = projectTilt(size, tilt);
  const depth = device.body.depth * pixels;
  const placeIn = (point: Point, z: number): Point => project({ x: (point.x + origin.x) * pixels, y: (point.y + origin.y) * pixels }, z * pixels);
  const base = baseOf(device);
  const camera = (cameraDistance * Math.max(size.width, size.height)) / pixels;
  const corners = [
    { x: 0, y: 0 },
    { x: size.width, y: 0 },
    { x: 0, y: size.height },
    { x: size.width, y: size.height },
  ].map((corner) => project(corner));
  if (base) corners.push(...deckCorners(deckOf(device, base, tilt, placeIn, camera)));
  const left = Math.floor(Math.min(...corners.map((corner) => corner.x)) - depth) - 1 - pad;
  const top = Math.floor(Math.min(...corners.map((corner) => corner.y)) - depth) - 1 - pad;
  const right = Math.ceil(Math.max(...corners.map((corner) => corner.x)) + depth) + 1 + pad;
  const bottom = Math.ceil(Math.max(...corners.map((corner) => corner.y)) + depth) + 1 + pad;
  const out = workCanvas(right - left, bottom - top);
  const place: Place = (point, z) => {
    const placed = placeIn(point, z);
    return { x: placed.x - left, y: placed.y - top };
  };
  paintWall(out, device, finish, tilt, place, behind ? 0.5 : 0, 1);
  if (behind) {
    drawCells(out, behind, tilt, depth / 2, left, top);
    paintWall(out, device, finish, tilt, place, 0, 0.5);
  }
  if (base) paintDeck(out, device, finish, tilt, deckOf(device, base, tilt, place, camera));
  for (const part of device.parts) if (isKey(part) && facesViewer(part.side, tilt)) paintRaisedKey(out, device, finish, tilt, place, part);
  return { ctx: out, x: left, y: top };
};

// Blurred at this share of full size: a soft shadow looks the same and costs a fraction.
const contactScale = 0.25;

const contactReach = (bodyPixels: number): number => Math.ceil(bodyPixels * 0.046);

// Paints on `ctx`, under what it holds, the tight shadow `canvas` throws where the frame meets the ground; the wide soft one comes from the layer's shadow when the picture is drawn.
const paintContactShadow = (ctx: Context2D, canvas: OffscreenCanvas, bodyPixels: number): void => {
  const small = workCanvas(canvas.width * contactScale, canvas.height * contactScale);
  // The picture itself lands outside the canvas, so only its shadow is kept.
  const aside = small.canvas.width * 2;
  small.shadowColor = 'rgba(0, 0, 0, 0.38)';
  small.shadowBlur = bodyPixels * 0.018 * contactScale;
  small.shadowOffsetX = aside;
  small.shadowOffsetY = bodyPixels * 0.006 * contactScale;
  small.drawImage(canvas, -aside, 0, canvas.width * contactScale, canvas.height * contactScale);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(small.canvas, 0, 0, small.canvas.width / contactScale, small.canvas.height / contactScale);
  ctx.restore();
  release(small.canvas);
};

// A painted frame without its screenshot: the flat sheets under and over the screen, and what a turned frame shows behind them.
type PaintedFrame = { under: OffscreenCanvasRenderingContext2D; over: OffscreenCanvas; sides?: Projected };

// Frees a canvas's pixels now; a large frame holds several at once, and the browser collects them too late.
const release = (canvas: OffscreenCanvas): void => {
  canvas.width = 0;
};

const canvasesOf = ({ under, over, sides }: PaintedFrame): OffscreenCanvas[] => [under.canvas, over, ...(sides ? [sides.ctx.canvas] : [])];

const bytesOf = ({ width, height }: { width: number; height: number }): number => width * height * 4;

// Frames stay painted between draws, so dragging a layer does not paint every frame again.
const keepFrame = createFrameStore(
  32 * 1024 * 1024,
  (frame: PaintedFrame) => canvasesOf(frame).reduce((sum, canvas) => sum + bytesOf(canvas), 0),
  (frame) => {
    canvasesOf(frame).forEach(release);
  },
);

// A device with its screenshot, and where its top left lies in the frame of the flat sheet, in target pixels.
type FinishedDevice = { canvas: OffscreenCanvas; x: number; y: number };
// Finished devices stay too, because scaling the screenshot costs more than the rest of a draw beside a device that does not change.
const keepDevice = createFrameStore(
  16 * 1024 * 1024,
  ({ canvas }: FinishedDevice) => bytesOf(canvas),
  ({ canvas }) => {
    release(canvas);
  },
);
let lastSlide: string | undefined;
let repeated = false;

/** Call before the devices of a slide are drawn. Finished devices are kept from the second draw in a row of one slide until another slide is drawn, so a visit to every slide holds none of them. */
export const startSlide = (slideId: string): void => {
  repeated = slideId === lastSlide;
  lastSlide = slideId;
  if (!repeated) keepDevice.clear();
};

// Most pixels in one sheet of a frame: a little over three times a 1320 by 2868 slide each way, and far enough inside the browser's 16384 by 16384 for a turned frame.
const maxFramePixels = 35_000_000;
/** Softens devices for the frames of a drag: one that has to be painted and has more than `sharpPixels` in a sheet gets at most
 * `sheetPixels` in it. Its box and shadow stay in place. */
export type Draft = { sharpPixels: number; sheetPixels: number };

// A frame this small beside a pixel shows nothing, and dividing by its size would overflow.
const minUnitPixels = 1e-9;

const drawSheet = (ctx: Context2D, canvas: OffscreenCanvas): void => {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
};

const finishOf = (colour: string | undefined, material: Material | undefined): Finish => ({
  colour: (colour === undefined ? null : parseHex(colour)) ?? fallbackColour,
  material: material ?? 'matte',
});

const drawFrame = (ctx: Context2D, layer: DeviceLayer, scale: number, screenshot: ImageBitmap | undefined, draft: Draft | undefined): DeviceProblem[] => {
  const problems: DeviceProblem[] = [];
  const known = getDevice(layer.deviceId);
  if (!known) problems.push('unknown-device');
  const device = known ?? devicePack.devices[0];
  if (!device) return problems;
  const named = device.finishes.find((candidate) => candidate.id === layer.finishId);
  if (!named) problems.push('unknown-finish');
  const chosen = named ?? device.finishes[0];
  const finish = finishOf(chosen?.colour, chosen?.material);
  const { body } = device;
  const margins = frameMargins(device);
  const extent = frameExtent(device);
  const tilt = { x: rangeValue(layer.tilt.x, 'tilt'), y: rangeValue(layer.tilt.y, 'tilt') };
  // No tilt is the identity projection, so it shares the flat path and its pixels.
  const tilted = layer.style === '3d' && (tilt.x !== 0 || tilt.y !== 0);
  const base = tilted ? baseOf(device) : undefined;
  const shown = base ? turnedBounds(device, base, extent, margins, tilt) : { x: 0, y: 0, ...extent };
  const fit = Math.min(layer.w / Math.max(extent.w, shown.w), layer.h / Math.max(extent.h, shown.h));
  // Past the largest canvas the browser gives one that ignores every draw without an error, so a huge layer is drawn at a lower density.
  const densityFor = (sheetPixels: number): number => Math.sqrt(sheetPixels / (Math.max(extent.w, shown.w) * Math.max(extent.h, shown.h))) / fit;
  const contact = layer.frameShadow && !layer.shadow;
  const frameKeyAt = (unitPixels: number): string => JSON.stringify([device.id, finish, unitPixels, tilted && tilt, contact, layer.glare && layer.glareStrength]);
  // The hash names the screenshot's content for good; one that is missing is drawn as such until it arrives.
  const shot = screenshot && [layer.screenshotAsset, screenshot.width, screenshot.height, layer.screenshotFit, layer.screenshotOffset, layer.screenshotScale];
  const deviceKeyAt = (unitPixels: number): string => JSON.stringify([frameKeyAt(unitPixels), fit, shot, layer.statusBar]);
  const full = Math.min(scale, densityFor(maxFramePixels));
  const fullPixels = fit * full;
  // One that is painted already costs a drag nothing, so it stays sharp.
  const softens = draft && extent.w * extent.h * fullPixels ** 2 > draft.sharpPixels && !keepDevice.has(deviceKeyAt(fullPixels)) && !keepFrame.has(frameKeyAt(fullPixels));
  const density = softens ? Math.min(full, densityFor(draft.sheetPixels)) : full;
  const pixels = fit * density;
  if (!(pixels > minUnitPixels)) return problems;
  const lightTilt = tilted ? tilt : { x: 0, y: 0 };
  // A picture that touches its canvas edge gets stepped edges when it is tilted, so a tilted sheet keeps clear of it.
  const bodyPixels = Math.min(body.w, body.h) * pixels;
  const reach = contact ? contactReach(bodyPixels) : 0;
  const clear = tilted ? 2 : reach;
  const origin = { x: margins.left + clear / pixels, y: margins.top + clear / pixels };
  const sheet = (): OffscreenCanvasRenderingContext2D => {
    const flat = workCanvas(extent.w * pixels + clear * 2, extent.h * pixels + clear * 2);
    flat.scale(pixels, pixels);
    flat.translate(origin.x, origin.y);
    return flat;
  };
  const paintFrame = (): PaintedFrame => {
    const under = sheet();
    const behind = tilted && hasPartsBehind(device) ? sheet() : undefined;
    paintBehind(behind ?? under, device, finish);
    paintUnderScreen(under, device, finish, lightTilt);
    const sides = tilted ? projectSides(under.canvas, behind?.canvas, device, finish, tilt, pixels, origin, reach) : undefined;
    if (behind) release(behind.canvas);
    if (contact) {
      const whole = sides ? workCanvas(sides.ctx.canvas.width, sides.ctx.canvas.height) : under;
      if (sides) {
        drawSheet(whole, sides.ctx.canvas);
        drawCells(whole, under.canvas, tilt, 0, sides.x, sides.y);
      }
      paintContactShadow(sides?.ctx ?? under, whole.canvas, bodyPixels);
      if (sides) release(whole.canvas);
    }
    const over = sheet();
    paintOverScreen(over, device, finish, layer, lightTilt);
    return { under, over: over.canvas, ...(sides && { sides }) };
  };
  const paintDevice = (): FinishedDevice => {
    let kept = true as boolean;
    const { under, over, sides } = keepFrame(frameKeyAt(pixels), paintFrame, () => {
      kept = false;
    });
    // The store owns the canvases of a frame it keeps.
    if (kept) working.length = 0;
    // A frame that is not kept is drawn on itself, without copies.
    const front = kept ? sheet() : under;
    if (kept) drawSheet(front, under.canvas);
    paintScreen(front, device, layer, 1 / fit, screenshot);
    drawSheet(front, over);
    if (!kept) release(over);
    if (!sides) return { canvas: front.canvas, x: 0, y: 0 };
    const image = kept ? workCanvas(sides.ctx.canvas.width, sides.ctx.canvas.height) : sides.ctx;
    if (kept) drawSheet(image, sides.ctx.canvas);
    drawCells(image, front.canvas, tilt, 0, sides.x, sides.y);
    release(front.canvas);
    return { canvas: image.canvas, x: sides.x, y: sides.y };
  };
  let kept = repeated;
  const { canvas, ...at } = repeated
    ? keepDevice(deviceKeyAt(pixels), paintDevice, () => {
        kept = false;
      })
    : paintDevice();
  if (kept) working.length = 0;
  const x = layer.x + (layer.w - shown.w * fit) / 2 - shown.x * fit;
  const y = layer.y + (layer.h - shown.h * fit) / 2 - shown.y * fit;
  ctx.drawImage(canvas, x + (at.x - clear) / density, y + (at.y - clear) / density, canvas.width / density, canvas.height / density);
  return problems;
};

/** Draws the device fitted (contain) into the layer box; the transform of `ctx` must map design units, `scale` is target pixels per unit.
 * The frame is drawn flat first and then projected when tilted, so every clip happens on an axis-aligned canvas. */
export const drawDevice = (ctx: Context2D, layer: DeviceLayer, scale: number, screenshot: ImageBitmap | undefined, draft?: Draft): DeviceProblem[] => {
  try {
    return drawFrame(ctx, layer, scale, screenshot, draft);
  } finally {
    for (const canvas of working.splice(0)) release(canvas);
  }
};
