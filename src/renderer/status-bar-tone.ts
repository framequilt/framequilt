import { contrastRatio, type Rgb } from '../shared/colour';
import type { DeviceLayer, StatusBar } from '../shared/model/types';
import { screenSize, shownDevice } from './device-layout';
import { offscreen } from './engine/canvas';
import { fitRect } from './engine/mapping';
import { coveredAreas, statusBarPlace } from './engine/status-bar';

// The screen's width in pixels when what lies under the bar is read.
const readWidth = 512;
// The least contrast at which a mark still reads well; light marks keep a mid colour, as most apps have it.
const leastContrast = 3;

const white = { r: 255, g: 255, b: 255 };
const black = { r: 0, g: 0, b: 0 };

const meanColour = ({ data }: ImageData): Rgb => {
  const mean = (channel: number): number => {
    let sum = 0;
    for (let i = channel; i < data.length; i += 4) sum += data[i] ?? 0;
    return (sum * 4) / data.length;
  };
  return { r: mean(0), g: mean(1), b: mean(2) };
};

/** The tone that stands out on what the layer's screen shows under the time and under the marks of its status bar: light wherever that is easy to see at both.
 * `picture` is the screenshot, at any size. */
export const toneOver = (picture: OffscreenCanvas, layer: DeviceLayer): StatusBar['tone'] => {
  const device = shownDevice(layer);
  const place = device && statusBarPlace(device);
  if (!place) return 'light';
  const { screen } = device;
  const perDesignUnit = readWidth / screenSize(layer).x;
  const perUnit = readWidth / screen.w;
  const offset = { x: layer.screenshotOffset.x * perDesignUnit, y: layer.screenshotOffset.y * perDesignUnit };
  const grounds = coveredAreas(place).map((area) => {
    const box = { x: (screen.x - area.x) * perUnit, y: (screen.y - area.y) * perUnit, width: readWidth, height: screen.h * perUnit };
    const placed = fitRect(picture, box, layer.screenshotFit, offset, layer.screenshotScale);
    const ctx = offscreen(area.width * perUnit, area.height * perUnit);
    // Where the picture does not reach, the screen is black.
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(picture, placed.x, placed.y, placed.width, placed.height);
    return meanColour(ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height));
  });
  const light = Math.min(...grounds.map((ground) => contrastRatio(ground, white)));
  // Where white is too weak at one end only, the tone whose weaker end is the better one.
  return light >= leastContrast || light >= Math.min(...grounds.map((ground) => contrastRatio(ground, black))) ? 'light' : 'dark';
};
