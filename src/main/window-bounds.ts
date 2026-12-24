import type { Rectangle } from 'electron';
import type { WindowState } from '../shared/ipc';

export const minWindowSize = { width: 1100, height: 700 };
const defaultWindowSize = { width: 1280, height: 800 };

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

const overlap = (a: Rectangle, b: Rectangle): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

// Work areas exclude the taskbar and menu bar, so a fitted window never hides behind them.
export const fitWindowBounds = (saved: WindowState | undefined, workAreas: Rectangle[], primary: Rectangle): Rectangle => {
  const size = saved ?? defaultWindowSize;
  const home = saved && workAreas.toSorted((a, b) => overlap(saved, b) - overlap(saved, a)).find((area) => overlap(saved, area) > 0);
  const area = home ?? primary;
  const width = clamp(size.width, minWindowSize.width, Math.max(minWindowSize.width, area.width));
  const height = clamp(size.height, minWindowSize.height, Math.max(minWindowSize.height, area.height));
  if (!saved || !home) {
    return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
  }
  return {
    x: clamp(saved.x, area.x, area.x + area.width - width),
    y: clamp(saved.y, area.y, area.y + area.height - height),
    width,
    height,
  };
};
