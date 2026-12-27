import * as vm from 'node:vm';
import { app, BrowserWindow, session, type NativeImage, type ProcessMetric, type Session } from 'electron';
import { svgLimits, type SvgRaster, type SvgRefusal } from '../shared/ipc';
import { svgRootIsWhole, svgRootTag } from '../shared/svg-root';
import { encodePng } from './png';
import { rasterSize, svgSize, type PixelSize } from './svg-size';

const scheme = 'framequilt-svg';
const pageUrl = `${scheme}:page`;
const imageUrl = `${scheme}:image`;
// An SVG shown as an image runs no script and loads nothing, whatever it holds; as a background, one that fails shows nothing rather
// than a broken-image icon. It is laid out at its own size, then zoomed: zoom draws vectors at the new scale.
const page = ({ width, height }: PixelSize, scale: number): string =>
  `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:transparent}div{width:${String(width)}px;height:${String(height)}px;zoom:${String(scale)};background:url("${imageUrl}") 0 0/100% 100% no-repeat}</style><div></div>`;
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

const paintedFrame = async (window: BrowserWindow): Promise<NativeImage> => {
  let loaded = false;
  // A complex drawing is painted a frame or more after the load event, so a frame taken at load can still be empty.
  const frame = new Promise<NativeImage>((resolve) => {
    window.webContents.on('paint', (_event, _dirty, image) => {
      if (loaded) resolve(image);
    });
  });
  await window.loadURL(pageUrl);
  loaded = true;
  return frame;
};

const lockedWindow = (drawing: Session, { width, height }: PixelSize): BrowserWindow =>
  new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      // Offscreen windows draw at one pixel per CSS pixel whatever the screen, and are not held to the screen's size.
      offscreen: { deviceScaleFactor: 1 },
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
const drawFrame = async (bytes: Uint8Array<ArrayBuffer>, size: PixelSize, raster: PixelSize): Promise<NativeImage | SvgRefusal> => {
  const drawing = lockedSession();
  const html = page(size, raster.width / size.width);
  let window: BrowserWindow | undefined;
  let timer: NodeJS.Timeout | undefined;
  let watch: NodeJS.Timeout | undefined;
  // The graphics process is shared with the editor, so only what it grows by during the drawing counts.
  const graphicsAtStart = graphicsKilobytes(app.getAppMetrics());
  try {
    const drawWindow = lockedWindow(drawing, raster);
    window = drawWindow;
    // The picture is served once the empty page has painted, so no frame painted without it can arrive after the load event.
    const emptyPage = new Promise((resolve) => {
      drawWindow.webContents.once('paint', resolve);
    });
    drawing.protocol.handle(scheme, async (request) => {
      if (request.url === pageUrl) return new Response(html, { headers: { 'content-type': 'text/html', 'content-security-policy': pagePolicy } });
      if (request.url !== imageUrl) return new Response(null, { status: 404 });
      await emptyPage;
      return new Response(bytes, { headers: { 'content-type': 'image/svg+xml' } });
    });
    const late = new Promise<SvgRefusal>((resolve) => {
      timer = setTimeout(() => {
        resolve('too-slow');
      }, svgLimits.drawMs);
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
    return await Promise.race([paintedFrame(drawWindow), late, large, gone]);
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
  const frame = await drawFrame(bytes, size, raster);
  if (typeof frame === 'string') return { refused: frame };
  if (frame.isEmpty()) return { refused: 'not-drawable' };
  // The offscreen window draws at one pixel per CSS pixel, so the size in CSS pixels is the size in pixels.
  const { width, height } = frame.getSize();
  const png = await encodePng(frame.toBitmap(), width, height);
  return png ? { png, width, height } : { refused: 'not-drawable' };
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
