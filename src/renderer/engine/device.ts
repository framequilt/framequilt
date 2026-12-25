import { devicePack, getDevice, type Device } from '../../shared/devices/devices';
import type { DeviceLayer } from '../../shared/model/types';
import { rangeValue } from '../../shared/ranges';
import { offscreen, type Context2D } from './canvas';
import { fitRect } from './mapping';
import { projectTilt, tiltCells } from './tilt';

export type DeviceProblem = 'unknown-device' | 'unknown-finish';

const bezelColour = '#0B0C0E';
const emptyScreenColour = '#1A1D23';
// Source pixels each projected cell reaches past its edges, so neighbouring cells overlap instead of leaving hairline gaps.
const cellOverlap = 1;

// Draws in device units: the body, a light rim inside a dark hairline, the bezel, then the screen content clipped to its rounded rectangle.
const paintDevice = (ctx: Context2D, device: Device, colour: string, layer: DeviceLayer, unitsPerDesign: number, screenshot: ImageBitmap | undefined): void => {
  const { body, screen } = device;
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.roundRect(0, 0, body.w, body.h, body.cornerRadius);
  ctx.fill();
  const rim = body.w * 0.008;
  for (const [inset, style] of [
    [rim * 0.25, 'rgba(0, 0, 0, 0.35)'],
    [rim * 0.75, 'rgba(255, 255, 255, 0.22)'],
  ] as const) {
    ctx.lineWidth = rim / 2;
    ctx.strokeStyle = style;
    ctx.beginPath();
    ctx.roundRect(inset, inset, body.w - inset * 2, body.h - inset * 2, Math.max(0, body.cornerRadius - inset));
    ctx.stroke();
  }
  const bezel = Math.min(screen.x, screen.y) * 0.5;
  ctx.fillStyle = bezelColour;
  ctx.beginPath();
  ctx.roundRect(screen.x - bezel, screen.y - bezel, screen.w + bezel * 2, screen.h + bezel * 2, screen.cornerRadius + bezel);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(screen.x, screen.y, screen.w, screen.h, screen.cornerRadius);
  ctx.clip();
  ctx.fillStyle = emptyScreenColour;
  ctx.fillRect(screen.x, screen.y, screen.w, screen.h);
  if (screenshot) {
    const offset = { x: layer.screenshotOffset.x * unitsPerDesign, y: layer.screenshotOffset.y * unitsPerDesign };
    const placed = fitRect(screenshot, { x: screen.x, y: screen.y, width: screen.w, height: screen.h }, layer.screenshotFit, offset, layer.screenshotScale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(screenshot, placed.x, placed.y, placed.width, placed.height);
  }
  if (layer.glare) {
    // Strength 0.5 is the plain glare; the ends scale with it.
    const strength = rangeValue(layer.glareStrength, 'glareStrength') * 2;
    const glare = ctx.createLinearGradient(screen.x, screen.y, screen.x + screen.w * 0.4, screen.y + screen.h * 0.25);
    glare.addColorStop(0, `rgba(255, 255, 255, ${String(0.2 * strength)})`);
    glare.addColorStop(1, `rgba(255, 255, 255, ${String(0.03 * strength)})`);
    ctx.fillStyle = glare;
    ctx.beginPath();
    ctx.moveTo(screen.x, screen.y);
    ctx.lineTo(screen.x + screen.w * 0.8, screen.y);
    ctx.lineTo(screen.x, screen.y + screen.h * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
};

// Canvas 2D has only affine transforms, so each grid cell of the flat image is drawn with the affine that fits its projected corners.
const projectImage = (source: OffscreenCanvas, tilt: { x: number; y: number }): { canvas: OffscreenCanvas; x: number; y: number } => {
  const size = { width: source.width, height: source.height };
  const project = projectTilt(size, tilt);
  const corners = [
    { x: 0, y: 0 },
    { x: size.width, y: 0 },
    { x: 0, y: size.height },
    { x: size.width, y: size.height },
  ].map(project);
  const left = Math.floor(Math.min(...corners.map((corner) => corner.x))) - 1;
  const top = Math.floor(Math.min(...corners.map((corner) => corner.y))) - 1;
  const right = Math.ceil(Math.max(...corners.map((corner) => corner.x))) + 1;
  const bottom = Math.ceil(Math.max(...corners.map((corner) => corner.y))) + 1;
  const out = offscreen(right - left, bottom - top);
  out.imageSmoothingQuality = 'high';
  for (const { source: cell, transform } of tiltCells(size, tilt)) {
    const [a, b, c, d, e, f] = transform;
    out.setTransform(a, b, c, d, e - left, f - top);
    const x0 = Math.max(0, cell.x - cellOverlap);
    const y0 = Math.max(0, cell.y - cellOverlap);
    const x1 = Math.min(size.width, cell.x + cell.width + cellOverlap);
    const y1 = Math.min(size.height, cell.y + cell.height + cellOverlap);
    out.drawImage(source, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  }
  return { canvas: out.canvas, x: left, y: top };
};

/**
 * Draws the device fitted (contain) into the layer box on `ctx`, whose transform maps design units; `scale` is target pixels per design unit.
 * The frame is drawn flat in target pixels first, then projected when tilted, so every clip happens on an axis-aligned offscreen canvas.
 */
export const drawDevice = (ctx: Context2D, layer: DeviceLayer, scale: number, screenshot: ImageBitmap | undefined): DeviceProblem[] => {
  const problems: DeviceProblem[] = [];
  const known = getDevice(layer.deviceId);
  if (!known) problems.push('unknown-device');
  const device = known ?? devicePack.devices[0];
  if (!device) return problems;
  const finish = device.finishes.find((candidate) => candidate.id === layer.finishId);
  if (!finish) problems.push('unknown-finish');
  const { body } = device;
  const fit = Math.min(layer.w / body.w, layer.h / body.h);
  const pixels = fit * scale;
  const flat = offscreen(body.w * pixels, body.h * pixels);
  flat.scale(pixels, pixels);
  paintDevice(flat, device, finish?.colour ?? device.finishes[0]?.colour ?? bezelColour, layer, 1 / fit, screenshot);
  const tilt = { x: rangeValue(layer.tilt.x, 'tilt'), y: rangeValue(layer.tilt.y, 'tilt') };
  // No tilt is the identity projection, so it shares the flat path and its pixels.
  const image = layer.style === '3d' && (tilt.x !== 0 || tilt.y !== 0) ? projectImage(flat.canvas, tilt) : { canvas: flat.canvas, x: 0, y: 0 };
  const x = layer.x + (layer.w - body.w * fit) / 2;
  const y = layer.y + (layer.h - body.h * fit) / 2;
  ctx.drawImage(image.canvas, x + image.x / scale, y + image.y / scale, image.canvas.width / scale, image.canvas.height / scale);
  return problems;
};
