import * as vm from 'node:vm';
import { app, BrowserWindow, session, type NativeImage, type ProcessMetric, type Session } from 'electron';
import { svgLimits, type SvgRaster, type SvgRefusal } from '../shared/ipc';
import { svgRootIsWhole, svgRootTag } from '../shared/svg-root';
import { encodePng } from './png';
import { describeFaults, drawingWindow, frameFault, rasterSize, svgSize, type DrawingWindow, type PixelSize } from './svg-size';

const scheme = 'framequilt-svg';
const pageUrl = `${scheme}:page`;
const imageUrl = `${scheme}:image`;
// An SVG shown as an image runs no script and loads nothing; as a background, a broken one shows no icon. Zoom redraws its vectors sharp.
// The mark, the last CSS pixel of the frame, gets its height from the same image, blown up so a tiny one counts: no image yet, no mark.
const page = ({ width, height }: PixelSize, scale: number): string =>
  // A light scheme and no forced colours, so a file gives the same picture in the light and the dark theme of every machine.
  `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:transparent;color-scheme:light;forced-color-adjust:none}div{width:${String(width)}px;height:${String(height)}px;zoom:${String(scale)};background:url("${imageUrl}") 0 0/100% 100% no-repeat}p{position:fixed;right:0;bottom:0;margin:0;width:1px;max-height:1px;overflow:hidden;background:#000}b{display:block;width:10000px}img{display:block;visibility:hidden;zoom:100}</style><div></div><p><b><img src="${imageUrl}"></b></p>`;
const pagePolicy = `default-src 'none'; img-src ${scheme}:; style-src 'unsafe-inline'`;

let drawSession: Session | undefined;

// Used by nothing else and kept in memory only. Electron cannot destroy a session, so its data is cleared after each drawing.
const lockedSession = (): Session => {
  if (drawSession) return drawSession;
  const created = session.fromPartition('framequilt-svg', { cache: false });
  created.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  created.setPermissionCheckHandler(() => false);
  created.setSpellCheckerEnabled(false);
  created.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(`${scheme}:`) });
  });
  created.on('will-download', (event) => {
    event.preventDefault();
  });
  drawSession = created;
  return created;
};

// How often memory is read: a drawing can grow it about 2 MB a millisecond, and one read costs main about 0.05 ms.
const memoryCheckMs = 10;

// workingSetSize is in kilobytes.
const graphicsKilobytes = (metrics: ProcessMetric[]): number =>
  metrics.reduce((sum, metric) => sum + (metric.type === 'GPU' ? metric.memory.workingSetSize : 0), 0);

// A frame without the drawing can arrive at any time: of the still empty page, also after the load event, or white all over, as Electron makes
// an offscreen page clear only once its process has started. `skipped` counts them by the reason they were not taken.
const paintedFrame = async (window: BrowserWindow, view: DrawingWindow, skipped: Map<string, number>): Promise<NativeImage> => {
  const frame = new Promise<NativeImage>((resolve) => {
    window.webContents.on('paint', (_event, _dirty, image) => {
      const fault = frameFault(image, view);
      if (fault === null) resolve(image);
      else skipped.set(fault, (skipped.get(fault) ?? 0) + 1);
    });
  });
  await window.loadURL(pageUrl);
  return frame;
};

const lockedWindow = (drawing: Session, { width, height, factor }: DrawingWindow): BrowserWindow =>
  new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      // Windows and Linux hold even a hidden offscreen window to the screen's size, so the pixels come from the factor, not the window.
      offscreen: { deviceScaleFactor: factor },
      session: drawing,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webgl: false,
      spellcheck: false,
    },
  });

// The drawing's process ends as soon as its frame is in hand, before the frame is encoded.
const drawFrame = async (bytes: Uint8Array<ArrayBuffer>, html: string, view: DrawingWindow): Promise<NativeImage | SvgRefusal> => {
  const drawing = lockedSession();
  let window: BrowserWindow | undefined;
  let timer: NodeJS.Timeout | undefined;
  let watch: NodeJS.Timeout | undefined;
  const skipped = new Map<string, number>();
  // The graphics process is shared with the editor, so only what it grows by during the drawing counts.
  const graphicsAtStart = graphicsKilobytes(app.getAppMetrics());
  try {
    const drawWindow = lockedWindow(drawing, view);
    window = drawWindow;
    // The picture is served at the first frame, which starts `drawMs` too, so that frame never holds it. It is the empty page or, before the
    // page's process has started, a blank white one; `drawMs` then includes that start.
    const firstFrame = new Promise((resolve) => {
      drawWindow.webContents.once('paint', resolve);
    });
    drawing.protocol.handle(scheme, async (request) => {
      if (request.url === pageUrl) return new Response(html, { headers: { 'content-type': 'text/html', 'content-security-policy': pagePolicy } });
      if (request.url !== imageUrl) return new Response(null, { status: 404 });
      await firstFrame;
      return new Response(bytes, { headers: { 'content-type': 'image/svg+xml' } });
    });
    // The graphics process may still be busy with the drawing before this one, so the wait for the first frame has a limit of its own.
    // A drawing therefore takes at most emptyPageMs and drawMs together, plus the start and the close of its window.
    const late = new Promise<SvgRefusal>((resolve) => {
      const startLimit = (ms: number): void => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          console.warn(`SVG drawing ended after ${String(ms)} ms; frames not taken: ${describeFaults(skipped)}`);
          resolve('too-slow');
        }, ms);
      };
      startLimit(svgLimits.emptyPageMs);
      drawWindow.webContents.once('paint', () => {
        startLimit(svgLimits.drawMs);
      });
    });
    const large = new Promise<SvgRefusal>((resolve) => {
      watch = setInterval(() => {
        if (drawWindow.isDestroyed()) return;
        const pid = drawWindow.webContents.getOSProcessId();
        const metrics = app.getAppMetrics();
        const drawingBytes = (metrics.find((metric) => metric.pid === pid)?.memory.workingSetSize ?? 0) * 1024;
        const graphicsRise = Math.max(0, graphicsKilobytes(metrics) - graphicsAtStart) * 1024;
        if (drawingBytes > svgLimits.processBytes || drawingBytes + graphicsRise > svgLimits.withGraphicsBytes) resolve('too-large');
      }, memoryCheckMs);
    });
    // The window also closes when the app quits.
    const gone = new Promise<SvgRefusal>((resolve) => {
      drawWindow.webContents.once('render-process-gone', () => {
        resolve('not-drawable');
      });
      drawWindow.once('closed', () => {
        resolve('not-drawable');
      });
    });
    return await Promise.race([paintedFrame(drawWindow, view, skipped), late, large, gone]);
  } catch {
    return 'not-drawable';
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    if (window && !window.isDestroyed()) {
      // A drawing past a limit may still be running; ending its process stops it at once. The window's own session means no other
      // page shares that process.
      window.webContents.forcefullyCrashRenderer();
      window.destroy();
    }
    drawing.protocol.unhandle(scheme);
    await drawing.clearData().catch(() => undefined);
  }
};

const draw = async (bytes: Uint8Array<ArrayBuffer>): Promise<SvgRaster> => {
  const rootTag = svgRootTag(bytes);
  const size = rootTag === null || !svgRootIsWhole(bytes, rootTag) ? null : svgSize(rootTag);
  const raster = size && rasterSize(size);
  if (!size || !raster) return { refused: 'not-drawable' };
  const view = drawingWindow(raster);
  const frame = await drawFrame(bytes, page(size, raster.width / size.width / view.factor), view);
  if (typeof frame === 'string') return { refused: frame };
  // In pixels, as Electron marks a painted frame as one pixel per CSS pixel whatever the factor. A frame of any other size than asked
  // for would give a cut picture.
  const source = frame.getSize();
  if (source.width !== view.width * view.factor || source.height !== view.height * view.factor) return { refused: 'not-drawable' };
  const png = await encodePng(frame.crop({ x: 0, y: 0, ...raster }).toBitmap(), raster.width, raster.height);
  return png ? { png, ...raster } : { refused: 'not-drawable' };
};

// Files refused before a window opens would else be checked back to back, with main answering nothing in between.
const eventLoopTurn = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

let queue: Promise<unknown> = Promise.resolve();
let pending = 0;

// Main is idle after a drawing, and V8 can leave its pixel buffers, garbage by then, uncollected for minutes. An eager measurement
// starts a collection at once; it runs after the answer has been sent, so the PNG is garbage too.
const collectGarbage = (): void => {
  setTimeout(() => {
    // Experimental in Node: read from the module when called, as a named import of a missing export would stop main at start.
    try {
      vm.measureMemory({ execution: 'eager' }).catch(() => undefined);
    } catch {
      // Without the collection main only keeps its garbage longer.
    }
  }, 0);
};

/** Draws SVG bytes in a throwaway offscreen window, one drawing at a time, and returns a PNG or the reason there is none. */
export const rasteriseSvg = (bytes: Uint8Array<ArrayBuffer>): Promise<SvgRaster> => {
  if (bytes.byteLength > svgLimits.bytes) return Promise.resolve({ refused: 'too-large' });
  if (pending > svgLimits.waiting) return Promise.resolve({ refused: 'busy' });
  pending += 1;
  const turn = queue.then(() => draw(bytes)).finally(() => {
    pending -= 1;
    collectGarbage();
  });
  // The queue must not hold the answer: a PNG kept alive here stays in memory until the next drawing.
  queue = turn.then(eventLoopTurn, eventLoopTurn);
  return turn;
};
