import type { Device } from '../../src/shared/devices/devices';

const ink: Device['finishes'] = [{ id: 'ink', label: 'Ink', colour: '#30343C', material: 'brushed' }];
const box = (w: number, h: number, cornerRadius = 0): Pick<Device, 'body' | 'screen'> => {
  const edge = Math.min(w, h) * 0.05;
  return { body: { w, h, cornerRadius, depth: Math.min(2000, w / 4, h / 4) }, screen: { x: edge, y: edge, w: w - edge * 2, h: h - edge * 2, cornerRadius: Math.max(0, cornerRadius - edge) } };
};
const sides = ['left', 'right', 'top', 'bottom'] as const;
const limits: Omit<Device, 'label' | 'finishes'>[] = [
  { id: 'smallest-body', kind: 'phone', ...box(50, 50), parts: [] },
  { id: 'smallest-screen', kind: 'phone', body: { w: 1000, h: 1000, cornerRadius: 0, depth: 250 }, screen: { x: 1, y: 989, w: 10, h: 10, cornerRadius: 5 }, parts: [] },
  { id: 'largest-body', kind: 'phone', ...box(20000, 20000), parts: [] },
  { id: 'tallest-body', kind: 'phone', ...box(2000, 20000), parts: [] },
  { id: 'widest-body', kind: 'phone', ...box(20000, 2000), parts: [] },
  { id: 'flat-body', kind: 'phone', ...box(1000, 2000), body: { w: 1000, h: 2000, cornerRadius: 0, depth: 0 }, parts: [] },
  { id: 'largest-radius', kind: 'phone', ...box(1000, 1000, 500), parts: [] },
  { id: 'thinnest-bezel', kind: 'phone', ...box(1000, 2000), screen: { x: 0.001, y: 0.001, w: 999.998, h: 1999.998, cornerRadius: 0 }, parts: [] },
  { id: 'longest-buttons', kind: 'phone', ...box(1000, 2000), parts: sides.map((side) => ({ kind: 'button', side, at: 0, length: side === 'left' || side === 'right' ? 2000 : 1000 })) },
  { id: 'longest-crowns', kind: 'watch', ...box(1000, 1000), parts: sides.map((side) => ({ kind: 'crown', side, at: 0, length: 1000 })) },
  { id: 'widest-bands', kind: 'watch', ...box(1000, 1000), parts: [{ kind: 'band', side: 'top', w: 1000, length: 500 }, { kind: 'band', side: 'bottom', w: 1000, length: 500 }] },
  { id: 'longest-bands', kind: 'watch', ...box(1000, 1000, 200), parts: [{ kind: 'band', side: 'top', w: 800, length: 4500 }, { kind: 'band', side: 'bottom', w: 1, length: 4500 }] },
  { id: 'widest-base', kind: 'laptop', ...box(2000, 1000), parts: [{ kind: 'base', w: 10000, h: 999 }] },
  { id: 'thinnest-base', kind: 'laptop', ...box(2000, 1000), parts: [{ kind: 'base', w: 2000, h: 1 }] },
  { id: 'hinge-at-the-start', kind: 'foldable', ...box(1000, 2000, 500), parts: [{ kind: 'hinge', at: 0 }] },
  { id: 'hinge-at-the-end', kind: 'foldable', ...box(1000, 2000), parts: [{ kind: 'hinge', at: 1000 }] },
  { id: 'hinge-beside-the-edge', kind: 'foldable', ...box(1000, 2000), parts: [{ kind: 'hinge', at: 0.001 }] },
  { id: 'largest-island', kind: 'phone', ...box(1000, 2000), parts: [{ kind: 'island', x: 50.001, y: 50.001, w: 899.998, h: 1899.998 }] },
  { id: 'narrowest-island', kind: 'phone', ...box(1000, 2000), parts: [{ kind: 'island', x: 500, y: 60, w: 1, h: 1800 }] },
  { id: 'largest-punch-hole', kind: 'phone', ...box(1000, 2000), parts: [{ kind: 'punch-hole', x: 50.001, y: 50.001, w: 899.998, h: 899.998 }] },
  { id: 'largest-notch', kind: 'phone', ...box(1000, 2000), parts: [{ kind: 'notch', x: 50.001, y: 50, w: 899.998, h: 474 }] },
  { id: 'largest-camera', kind: 'phone', body: { w: 1000, h: 2000, cornerRadius: 0, depth: 250 }, screen: { x: 10, y: 1000, w: 980, h: 980, cornerRadius: 0 }, parts: [{ kind: 'camera', x: 500, y: 499.5, d: 998.9 }] },
  { id: 'most-parts', kind: 'phone', ...box(1000, 2000), parts: Array.from({ length: 12 }, () => ({ kind: 'button', side: 'left', at: 0, length: 2000 })) },
];

/** Devices at the limits of what a pack may hold: the pack check must accept each, and the engine must draw it. */
export const deviceLimits: Device[] = limits.map((device) => ({ ...device, label: 'Limit', finishes: ink }));

/** The least a pack may say about a device, and the full device the pack check must make of it. */
export const sparseDevice = { id: 'fewest-fields', label: 'Plain', body: { w: 1000, h: 2000 }, screen: { x: 40, y: 40, w: 920, h: 1920 } };
export const sparseDeviceFilled: Device = {
  id: 'fewest-fields',
  label: 'Plain',
  kind: 'phone',
  body: { w: 1000, h: 2000, cornerRadius: 0, depth: 80 },
  screen: { x: 40, y: 40, w: 920, h: 1920, cornerRadius: 0 },
  parts: [],
  finishes: [{ id: 'graphite', label: 'Graphite', colour: '#2B2D31', material: 'matte' }],
};
