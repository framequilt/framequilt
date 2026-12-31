import { formatCss, parseColour, type Rgba } from '../../shared/colour';
import { getSize } from '../../shared/model/sizes';
import { rangeValue } from '../../shared/ranges';
import type {
  AssetHash,
  BadgeLayer,
  ElementLayer,
  GradientStop,
  GroupLayer,
  Id,
  ImageBackground,
  ImageLayer,
  Layer,
  PanoramaFill,
  Project,
  ShapeLayer,
  Slide,
  TextLayer,
} from '../../shared/model/types';
import { badgeFont, badgeWeights, drawBadge, isKnownBadge } from './badge';
import { paintedBounds, layerShadow } from './bounds';
import { clamp, css, noShadow, offscreen, tracePolygon, type Context2D } from './canvas';
import { drawDevice, startSlide, type Draft as DeviceDraft } from './device';
import type { Rect } from './geometry';
import type { Recolour } from './recolour';
import { arrowOutline, blobOutline, burstOutline, ringInner, starOutline } from './shapes';
import { layoutText } from './layout';
import { backgroundTransform, contentTransform, cropToBox, fitRect, safeAreaFor, type Size, type Transform } from './mapping';
import { drawPattern } from './pattern';
import { pixelNoise } from './random';
import { statusFont } from './status-bar';
import { groupedIds, panoramaStrip, visitingLayers } from './strip';
import { fallbackFontIds, fontStack, textSource } from './text';

export type { Context2D } from './canvas';
/**
 * Resolves to the decoded image, or null when the asset is not available.
 * The bitmap must be CPU-backed (decoded bytes, or a canvas made with `willReadFrequently: true`): a GPU-backed bitmap can rasterise differently on page and offscreen canvases.
 */
export type ImageProvider = (hash: AssetHash) => Promise<ImageBitmap | null>;
/** Makes the font usable by canvas under the CSS family name equal to `fontId`; resolves false when it cannot. */
export type FontProvider = (fontId: string, weight: number) => Promise<boolean>;
/** The decoded element image, CPU-backed as for `ImageProvider`, or null when the pack or element is not available.
 * With `recolour` it resolves to what `apply` makes of that image, so a provider can keep the result between draws. */
export type ElementProvider = (packId: string, elementId: string, recolour?: Recolour<ImageBitmap>) => Promise<ImageBitmap | null>;
export type Providers = { image: ImageProvider; font: FontProvider; element: ElementProvider };

export type RenderWarningKind =
  | 'missing-slide'
  | 'missing-size-group'
  | 'missing-asset'
  | 'missing-font'
  | 'locale-fallback'
  | 'text-overflow'
  | 'invalid-group-child'
  | 'missing-screenshot'
  | 'unknown-device'
  | 'unknown-finish'
  | 'missing-element'
  | 'unknown-pattern'
  | 'unknown-badge'
  | 'render-failed'
  | 'missing-panorama';
/** `layerId` is absent for warnings about the slide or its background. */
export type RenderWarning = { kind: RenderWarningKind; layerId?: Id };

/** What the frames of a drag draw softer: devices, or tinted elements, whose picture is made again for each new tint with at most `tintPixels` pixels. */
export type Draft = DeviceDraft | { tintPixels: number };

export type RenderInput = {
  project: Project;
  slideId: Id;
  locale: string;
  /** Target pixels; the context's canvas must have this size. */
  size: Size;
  /** Registry size the target stands for; its safe area is scaled to `size`. Without it the safe area is zero. */
  sizeId?: string;
  providers: Providers;
  context: Context2D;
  /** Keeps the drawn background of one slide between calls, so it is drawn again only when something it depends on changes. */
  backgroundCache?: BackgroundCache;
  /** Export never sets it. */
  draft?: Draft;
};

/** Pass the same object on each call for a slide; the pixels match a call without it. */
export type BackgroundCache = { current: { key: readonly unknown[]; picture: OffscreenCanvas; warnings: RenderWarning[] } | null };

type Scene = {
  ctx: Context2D;
  input: RenderInput;
  slide: Slide;
  images: Map<AssetHash, ImageBitmap>;
  elements: Map<string, ImageBitmap>;
  fonts: Map<string, boolean>;
  content: Transform;
  warnings: RenderWarning[];
};

const fallbackColour = '#000000';
const grainStrength = 48;
// Device pixels after which Skia's gradient dither pattern repeats (measured: slices offset by 1080 or 448 pixels match the strip, by 452 they do not).
const ditherPeriod = 8;

const fontKey = (fontId: string, weight: number): string => `${fontId}:${String(weight)}`;

const fontCss = (layer: TextLayer, size: number): string => `${String(layer.weight)} ${String(size)}px ${fontStack(layer.fontId)}`;

const elementKey = (layer: ElementLayer): string => `${layer.packId}\n${layer.elementId}\n${layer.tint ?? ''}`;

// The layer and every layer it holds, once each.
const withChildren = (layer: Layer, layers: readonly Layer[]): Layer[] => {
  const found = new Map<Id, Layer>([[layer.id, layer]]);
  const open = [layer];
  for (let next = open.pop(); next; next = open.pop()) {
    if (next.type !== 'group') continue;
    for (const child of layers) {
      if (!next.children.includes(child.id) || found.has(child.id)) continue;
      found.set(child.id, child);
      open.push(child);
    }
  }
  return [...found.values()];
};

const assetsOf = (fill: PanoramaFill | undefined, layers: readonly Layer[]): AssetHash[] => [
  ...(fill?.type === 'image' ? [fill.asset] : []),
  ...layers.flatMap((layer) => {
    if (layer.hidden) return [];
    if (layer.type === 'image') return [layer.asset];
    if (layer.type === 'device' && layer.screenshotAsset !== null) return [layer.screenshotAsset];
    return [];
  }),
];

const load = async <T>(promise: () => Promise<T>, failed: T): Promise<T> => {
  try {
    return await promise();
  } catch {
    return failed;
  }
};

const addStops = (gradient: CanvasGradient, stops: readonly GradientStop[]): void => {
  for (const stop of stops) gradient.addColorStop(clamp(stop.position, 0, 1), css(stop.colour));
};

// Fills the whole target, expressed in design units under the background transform.
const fillTarget = (scene: Scene, area: Rect, style: string | CanvasGradient): void => {
  scene.ctx.fillStyle = style;
  scene.ctx.fillRect(area.x, area.y, area.width, area.height);
};

const drawImageBackground = (scene: Scene, background: ImageBackground, design: Size, transform: Transform, area: Rect): void => {
  const { ctx } = scene;
  const bitmap = scene.images.get(background.asset);
  if (!bitmap) {
    scene.warnings.push({ kind: 'missing-asset' });
    fillTarget(scene, area, fallbackColour);
    return;
  }
  // The blur margin keeps transparent edges out of the blurred result.
  const margin = background.blur * 2;
  const box = { width: design.width + margin * 2, height: design.height + margin * 2 };
  const image = { width: bitmap.width, height: bitmap.height };
  const cover = backgroundTransform(image, box, background.position);
  // Zooming about the focal point keeps the image covering the box because that point lies inside it.
  const focal = { x: background.position.x * image.width, y: background.position.y * image.height };
  const scale = cover.scale * background.scale;
  const x = focal.x * cover.scale + cover.x - focal.x * scale - margin;
  const y = focal.y * cover.scale + cover.y - focal.y * scale - margin;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  if (background.blur > 0) ctx.filter = `blur(${String(background.blur * transform.scale)}px)`;
  ctx.drawImage(
    bitmap,
    x * transform.scale + transform.x,
    y * transform.scale + transform.y,
    image.width * scale * transform.scale,
    image.height * scale * transform.scale,
  );
  ctx.restore();
  if (background.darken > 0) fillTarget(scene, area, `rgba(0, 0, 0, ${String(background.darken)})`);
};

// Soft falloff: alpha follows 1 - smoothstep(t) from the centre to the radius.
const glowStops = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ offset: t, alpha: 1 - t * t * (3 - 2 * t) }));

// Fills the whole canvas of `scene.ctx`; `design` and `transform` may describe a whole panorama strip. Grain is left to the caller.
const drawFill = (scene: Scene, background: PanoramaFill, design: Size, transform: Transform): void => {
  const { ctx } = scene;
  const area = {
    x: -transform.x / transform.scale,
    y: -transform.y / transform.scale,
    width: ctx.canvas.width / transform.scale,
    height: ctx.canvas.height / transform.scale,
  };
  ctx.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y);
  switch (background.type) {
    case 'solid':
      fillTarget(scene, area, css(background.colour));
      break;
    case 'gradient': {
      const gradient =
        background.kind === 'linear'
          ? (() => {
              const radians = (background.angle * Math.PI) / 180;
              const dx = Math.sin(radians);
              const dy = -Math.cos(radians);
              // CSS gradient line length: the corners of the box land on the first and last stop.
              const half = (Math.abs(design.width * dx) + Math.abs(design.height * dy)) / 2;
              const cx = design.width / 2;
              const cy = design.height / 2;
              return ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
            })()
          : (() => {
              const cx = background.x * design.width;
              const cy = background.y * design.height;
              const radius = Math.max(background.radius * Math.max(design.width, design.height), Number.EPSILON);
              return ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
            })();
      addStops(gradient, background.stops);
      fillTarget(scene, area, gradient);
      break;
    }
    case 'mesh':
      fillTarget(scene, area, css(background.base));
      for (const glow of background.glows) {
        const radius = glow.radius * Math.max(design.width, design.height);
        if (radius <= 0) continue;
        const cx = glow.x * design.width;
        const cy = glow.y * design.height;
        const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        for (const stop of glowStops) gradient.addColorStop(stop.offset, css(glow.colour, glow.opacity * stop.alpha));
        fillTarget(scene, area, gradient);
      }
      break;
    case 'image':
      drawImageBackground(scene, background, design, transform, area);
      break;
    case 'pattern':
      if (!drawPattern(ctx, background, transform)) scene.warnings.push({ kind: 'unknown-pattern' });
      break;
  }
};

const drawBackground = (scene: Scene, design: Size): void => {
  const { input, slide } = scene;
  const { background } = slide;
  const centre = { x: 0.5, y: 0.5 };
  if (background.type !== 'panorama') {
    drawFill(scene, background, design, backgroundTransform(design, input.size, slide.focalPoint ?? centre));
    if (background.grain) drawGrain(scene, background.grain, slide.id, 0);
    return;
  }
  const panorama = input.project.panoramas.find((candidate) => candidate.id === background.panoramaId);
  if (!panorama) {
    scene.warnings.push({ kind: 'missing-panorama' });
    drawFill(scene, { type: 'solid', colour: fallbackColour }, design, backgroundTransform(design, input.size, centre));
    return;
  }
  // The first slide of the strip sets the focal point and grain seed, so a one-slide strip draws like a plain background.
  const { index, slides } = panoramaStrip(input.project, slide, panorama.id);
  const lead = slides[0] ?? slide;
  const strip = { width: design.width * slides.length, height: design.height };
  const transform = backgroundTransform(strip, { width: input.size.width * slides.length, height: input.size.height }, lead.focalPoint ?? centre);
  const left = Math.round(index * input.size.width);
  // Gradients are dithered in a pattern tied to device pixels, so the slice draws on a canvas whose origin keeps the strip's dither phase.
  const pad = left % ditherPeriod;
  const slice = offscreen(input.size.width + pad, input.size.height);
  drawFill({ ...scene, ctx: slice }, panorama.background, strip, { ...transform, x: transform.x - left + pad });
  scene.ctx.setTransform(1, 0, 0, 1, 0, 0);
  scene.ctx.drawImage(slice.canvas, -pad, 0);
  if (panorama.background.grain) drawGrain(scene, panorama.background.grain, lead.id, left);
};

type CachedBackground = NonNullable<BackgroundCache['current']>;

// Everything drawBackground reads apart from images, which an asset hash names for good; model objects are replaced, never changed.
const backgroundKey = (input: RenderInput, slide: Slide, design: Size, fill: PanoramaFill | undefined): unknown[] => {
  const strip = slide.background.type === 'panorama' ? panoramaStrip(input.project, slide, slide.background.panoramaId) : null;
  const lead = strip?.slides[0];
  return [fill, slide.id, slide.focalPoint, input.size.width, input.size.height, design.width, design.height, strip?.index, strip?.slides.length, lead?.id, lead?.focalPoint];
};

const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

const drawBackgroundCached = (scene: Scene, design: Size, cache: BackgroundCache, key: unknown[], reuse: CachedBackground | null): void => {
  const picture =
    reuse ??
    (() => {
      const target = offscreen(scene.input.size.width, scene.input.size.height);
      const warnings: RenderWarning[] = [];
      drawBackground({ ...scene, ctx: target, warnings }, design);
      return { key, picture: target.canvas, warnings };
    })();
  cache.current = picture;
  scene.warnings.push(...picture.warnings);
  // Drawn at one to one over the cleared canvas, the copy has the same bytes as drawing the background in place.
  scene.ctx.setTransform(1, 0, 0, 1, 0, 0);
  scene.ctx.drawImage(picture.picture, 0, 0);
};

// Noise follows the pixel's place in the strip, so slides of one panorama share one grain field.
const drawGrain = (scene: Scene, amount: number, seed: string, originX: number): void => {
  const { ctx } = scene;
  const { width, height } = scene.input.size;
  const pixels = ctx.getImageData(0, 0, width, height);
  const noiseAt = pixelNoise(seed);
  const { data } = pixels;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const noise = (noiseAt(originX + x, y) - 0.5) * 2 * amount * grainStrength;
      data[i] = (data[i] ?? 0) + noise;
      data[i + 1] = (data[i + 1] ?? 0) + noise;
      data[i + 2] = (data[i + 2] ?? 0) + noise;
    }
  }
  ctx.putImageData(pixels, 0, 0);
};

// Mirrors about the layer's centre, then turns about it.
const placeLayer = (ctx: Context2D, layer: Layer): void => {
  if (layer.rotation === 0 && !layer.flipX && !layer.flipY) return;
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  ctx.translate(cx, cy);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
  ctx.translate(-cx, -cy);
};

const applyPaint = (scene: Scene, layer: Layer, shadow = layer.shadow): void => {
  const { ctx } = scene;
  ctx.globalCompositeOperation = !layer.blendMode || layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
  if (shadow) {
    // Shadow lengths are not scaled by the transform, so they are converted to target pixels here.
    ctx.shadowColor = css(shadow.colour);
    ctx.shadowBlur = shadow.blur * scene.content.scale;
    ctx.shadowOffsetX = shadow.offsetX * scene.content.scale;
    ctx.shadowOffsetY = shadow.offsetY * scene.content.scale;
  }
};

const traceEllipse = (ctx: Context2D, box: Rect, anticlockwise = false): void => {
  ctx.ellipse(box.x + box.width / 2, box.y + box.height / 2, Math.max(0, box.width / 2), Math.max(0, box.height / 2), 0, 0, Math.PI * 2, anticlockwise);
};

const traceShape = (ctx: Context2D, layer: ShapeLayer): void => {
  const box = { x: layer.x, y: layer.y, width: layer.w, height: layer.h };
  const radius = rangeValue(layer.cornerRadius, 'cornerRadius');
  switch (layer.kind) {
    case 'rect':
      ctx.roundRect(layer.x, layer.y, layer.w, layer.h, clamp(layer.cornerRadius ?? 0, 0, Math.min(layer.w, layer.h) / 2));
      return;
    case 'ellipse':
      traceEllipse(ctx, box);
      return;
    case 'line':
      ctx.moveTo(layer.x, layer.y + layer.h / 2);
      ctx.lineTo(layer.x + layer.w, layer.y + layer.h / 2);
      return;
    case 'ring': {
      const hole = ringInner(box, rangeValue(layer.ringThickness, 'ringThickness'));
      traceEllipse(ctx, box);
      // A new subpath, or the arc would join the outer edge with a line; it runs the other way, so the non-zero fill leaves the hole empty.
      ctx.moveTo(hole.x + hole.width, hole.y + hole.height / 2);
      traceEllipse(ctx, hole, true);
      return;
    }
    case 'star':
      tracePolygon(ctx, starOutline(box, rangeValue(layer.starPoints, 'starPoints'), rangeValue(layer.starInnerRatio, 'starInnerRatio')), radius);
      return;
    case 'burst':
      tracePolygon(ctx, burstOutline(box, rangeValue(layer.burstPoints, 'burstPoints'), rangeValue(layer.burstDepth, 'burstDepth')), radius);
      return;
    case 'arrow':
      tracePolygon(ctx, arrowOutline(box, rangeValue(layer.arrowHead, 'arrowHead')), radius);
      return;
    case 'blob': {
      const { start, segments } = blobOutline(box, rangeValue(layer.blobSeed, 'blobSeed'));
      ctx.moveTo(start.x, start.y);
      for (const [c1, c2, end] of segments) ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
      ctx.closePath();
      return;
    }
  }
};

const drawShape = (ctx: Context2D, layer: ShapeLayer): void => {
  ctx.beginPath();
  traceShape(ctx, layer);
  // Round joins keep a stroke within half its width of the outline, which painted bounds rely on; a rect keeps its square corners.
  if (layer.kind !== 'rect') ctx.lineJoin = 'round';
  if (layer.fill && layer.kind !== 'line') {
    ctx.fillStyle = css(layer.fill);
    ctx.fill();
    // One shadow per layer: the stroke must not cast a second one.
    ctx.shadowColor = noShadow;
  }
  if (layer.stroke && layer.stroke.width > 0) {
    ctx.lineWidth = layer.stroke.width;
    ctx.strokeStyle = css(layer.stroke.colour);
    ctx.stroke();
  }
};

const drawImageLayer = (scene: Scene, layer: ImageLayer): void => {
  const { ctx } = scene;
  const bitmap = scene.images.get(layer.asset);
  if (!bitmap) {
    scene.warnings.push({ kind: 'missing-asset', layerId: layer.id });
    return;
  }
  ctx.imageSmoothingQuality = 'high';
  const box = { x: layer.x, y: layer.y, width: layer.w, height: layer.h };
  const placed = fitRect(bitmap, box, layer.fit, layer.offset ?? { x: 0, y: 0 }, rangeValue(layer.scale, 'fitScale'));
  // The part outside the box is cropped from the source instead of clipped: a clip under rotation rasterises differently on page and offscreen canvases.
  const crop = cropToBox(bitmap, placed, box);
  if (!crop) return;
  const { source, target } = crop;
  ctx.drawImage(bitmap, source.x, source.y, source.width, source.height, target.x, target.y, target.width, target.height);
};

const drawText = (scene: Scene, layer: TextLayer): void => {
  const { ctx, input } = scene;
  const source = textSource(layer, input.project.locales, input.locale);
  if (!source) return;
  if (source.fallback) scene.warnings.push({ kind: 'locale-fallback', layerId: layer.id });
  if (!scene.fonts.get(fontKey(layer.fontId, layer.weight))) scene.warnings.push({ kind: 'missing-font', layerId: layer.id });
  ctx.direction = source.direction;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '0px';
  ctx.font = fontCss(layer, layer.size);
  const sample = ctx.measureText('Hg');
  const layout = layoutText({
    runs: source.runs,
    width: layer.w,
    height: layer.h,
    fontSize: layer.size,
    lineHeight: layer.lineHeight,
    letterSpacing: layer.letterSpacing,
    ...(layer.maxLines === undefined ? {} : { maxLines: layer.maxLines }),
    autoFit: layer.autoFit,
    direction: source.direction,
    align: layer.align,
    uppercase: false,
    measure: (text, _style, fontSize) => {
      ctx.font = fontCss(layer, fontSize);
      return ctx.measureText(text).width;
    },
    metrics: { ascent: sample.fontBoundingBoxAscent / layer.size, descent: sample.fontBoundingBoxDescent / layer.size },
  });
  // Overflowing text is clipped by the bounds of a box-sized canvas, drawn afterwards with the layer's rotation; a rotated clip anti-aliases differently on page and offscreen canvases.
  const scale = scene.content.scale;
  const box = layout.overflow ? offscreen(Math.ceil(layer.w * scale), Math.ceil(layer.h * scale)) : undefined;
  if (box) {
    scene.warnings.push({ kind: 'text-overflow', layerId: layer.id });
    box.setTransform(scale, 0, 0, scale, -layer.x * scale, -layer.y * scale);
    box.direction = source.direction;
    box.textAlign = 'left';
    box.textBaseline = 'alphabetic';
  }
  const target = box ?? ctx;
  target.font = fontCss(layer, layout.fontSize);
  target.letterSpacing = `${String(layer.letterSpacing * layout.fontSize)}px`;
  const segments = layout.lines.flat();
  const outline = layer.outline && layer.outline.width > 0 ? layer.outline : undefined;
  if (outline) {
    target.strokeStyle = css(outline.colour);
    // Half of the stroke sits under the fill, so the visible outline is `width` wide.
    target.lineWidth = outline.width * 2;
    target.lineJoin = 'round';
    for (const segment of segments) target.strokeText(segment.text, layer.x + segment.x, layer.y + segment.y);
    target.shadowColor = noShadow;
  }
  for (const segment of segments) {
    target.fillStyle = css(layer.colours[segment.style]);
    target.fillText(segment.text, layer.x + segment.x, layer.y + segment.y);
  }
  if (box) ctx.drawImage(box.canvas, layer.x, layer.y, box.canvas.width / scale, box.canvas.height / scale);
};

const drawBadgeLayer = (scene: Scene, layer: BadgeLayer): void => {
  const { input } = scene;
  const value = textSource({ content: layer.value }, input.project.locales, input.locale);
  const label = textSource({ content: layer.label }, input.project.locales, input.locale);
  if (value?.fallback || label?.fallback) scene.warnings.push({ kind: 'locale-fallback', layerId: layer.id });
  if (!scene.fonts.get(fontKey(badgeFont, badgeWeights.value)) || !scene.fonts.get(fontKey(badgeFont, badgeWeights.label)))
    scene.warnings.push({ kind: 'missing-font', layerId: layer.id });
  if (!isKnownBadge(layer)) scene.warnings.push({ kind: 'unknown-badge', layerId: layer.id });
  drawBadge(scene.ctx, layer, { value, label });
};

const tintPicture = (picture: ImageBitmap, { a: strength, ...colour }: Rgba, width: number, height: number): ImageBitmap => {
  const tinted = offscreen(width, height);
  tinted.drawImage(picture, 0, 0, width, height);
  // The blend shows the bare tint where the backdrop is see-through, so edges and glass are first made all but solid.
  for (let i = 0; i < 4; i += 1) tinted.drawImage(tinted.canvas, 0, 0);
  tinted.globalCompositeOperation = 'color';
  tinted.fillStyle = formatCss({ ...colour, a: 1 });
  tinted.fillRect(0, 0, width, height);
  // Both parts carry the object's own alpha, and their shares add up to one.
  tinted.globalCompositeOperation = 'destination-in';
  tinted.globalAlpha = strength;
  tinted.drawImage(picture, 0, 0, width, height);
  tinted.globalCompositeOperation = 'lighter';
  tinted.globalAlpha = 1 - strength;
  tinted.drawImage(picture, 0, 0, width, height);
  return tinted.canvas.transferToImageBitmap();
};

const recolourOf = ({ tint }: ElementLayer, draft: Draft | undefined): Recolour<ImageBitmap> | undefined => {
  const colour = tint ? parseColour(tint) : null;
  if (!tint || !colour?.ok) return undefined;
  const pixels = draft && 'tintPixels' in draft ? draft.tintPixels : Infinity;
  return {
    key: pixels === Infinity ? tint : `${tint} at ${String(pixels)}`,
    apply: (picture) => {
      const scale = Math.min(1, Math.sqrt(pixels / (picture.width * picture.height)));
      return tintPicture(picture, colour.value, Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
    },
  };
};

const drawElement = (scene: Scene, layer: ElementLayer): void => {
  const bitmap = scene.elements.get(elementKey(layer));
  if (!bitmap) {
    scene.warnings.push({ kind: 'missing-element', layerId: layer.id });
    return;
  }
  const scale = Math.min(layer.w / bitmap.width, layer.h / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  scene.ctx.imageSmoothingQuality = 'high';
  scene.ctx.drawImage(bitmap, layer.x + (layer.w - width) / 2, layer.y + (layer.h - height) / 2, width, height);
};

// Children draw into a target-sized canvas under the group's rotation, then composite once with the group's opacity, blend and shadow.
const drawGroup = (scene: Scene, group: GroupLayer, layers: readonly Layer[], groups: ReadonlySet<Id>): void => {
  const { ctx } = scene;
  const inner = new Set([...groups, group.id]);
  const ids = new Set(layers.map((layer) => layer.id));
  for (const id of group.children) if (inner.has(id) || !ids.has(id)) scene.warnings.push({ kind: 'invalid-group-child', layerId: group.id });
  const layerCtx = offscreen(ctx.canvas.width, ctx.canvas.height);
  layerCtx.setTransform(ctx.getTransform());
  const children = new Set(group.children);
  const child = { ...scene, ctx: layerCtx };
  for (const layer of layers) if (children.has(layer.id) && !inner.has(layer.id)) drawLayer(child, layer, layers, inner);
  applyPaint(scene, group);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layerCtx.canvas, 0, 0);
};

const drawLayer = (scene: Scene, layer: Layer, layers: readonly Layer[], groups: ReadonlySet<Id>): void => {
  if (layer.hidden) return;
  const { ctx } = scene;
  ctx.save();
  placeLayer(ctx, layer);
  ctx.globalAlpha *= layer.opacity;
  switch (layer.type) {
    case 'group':
      drawGroup(scene, layer, layers, groups);
      break;
    case 'shape':
      applyPaint(scene, layer);
      drawShape(ctx, layer);
      break;
    case 'image':
      applyPaint(scene, layer);
      drawImageLayer(scene, layer);
      break;
    case 'text':
      applyPaint(scene, layer);
      drawText(scene, layer);
      break;
    case 'device': {
      // A device's own shadow wins over the soft frame shadow; canvas paints one shadow per draw.
      applyPaint(scene, layer, layerShadow(layer));
      const screenshot = layer.screenshotAsset === null ? undefined : scene.images.get(layer.screenshotAsset);
      if (layer.screenshotAsset === null) scene.warnings.push({ kind: 'missing-screenshot', layerId: layer.id });
      else if (!screenshot) scene.warnings.push({ kind: 'missing-asset', layerId: layer.id });
      if (layer.statusBar && !scene.fonts.get(fontKey(statusFont.fontId, statusFont.weight))) scene.warnings.push({ kind: 'missing-font', layerId: layer.id });
      const { draft } = scene.input;
      for (const kind of drawDevice(ctx, layer, scene.content.scale, screenshot, draft && 'sheetPixels' in draft ? draft : undefined)) scene.warnings.push({ kind, layerId: layer.id });
      break;
    }
    case 'badge':
      applyPaint(scene, layer);
      drawBadgeLayer(scene, layer);
      break;
    case 'element':
      applyPaint(scene, layer);
      drawElement(scene, layer);
      break;
  }
  ctx.restore();
};

/**
 * Draws one slide at the target size into `context`. Never throws for bad content: it draws what it can and returns warnings.
 * Order: background, spanned layers visiting from other slides of the size group (slide order, then layer order), then the slide's own layers.
 */
export const renderSlide = async (input: RenderInput): Promise<RenderWarning[]> => {
  const { project, providers, size, context: ctx } = input;
  const slide = project.slides.find((candidate) => candidate.id === input.slideId);
  if (!slide) return [{ kind: 'missing-slide' }];
  const warnings: RenderWarning[] = [];
  const group = project.sizeGroups.find((candidate) => candidate.id === slide.groupId);
  if (!group) warnings.push({ kind: 'missing-size-group' });
  const design = group?.designSpace ?? size;
  const content = contentTransform(design, size, safeAreaFor(input.sizeId === undefined ? undefined : getSize(input.sizeId), size));
  const visible = { x: -content.x / content.scale, y: -content.y / content.scale, width: size.width / content.scale, height: size.height / content.scale };
  const visitors = visitingLayers(project, slide, visible);

  const { background } = slide;
  const fill = background.type === 'panorama' ? project.panoramas.find((candidate) => candidate.id === background.panoramaId)?.background : background;
  const layers = [...slide.layers, ...visitors.flatMap((visitor) => withChildren(visitor.layer, visitor.layers))].filter((layer) => !layer.hidden);
  const { backgroundCache } = input;
  const key = backgroundCache ? backgroundKey(input, slide, design, fill) : [];
  const kept = backgroundCache?.current;
  // A picture drawn with a warning, such as a missing image, is drawn again in case the image has arrived since.
  const reuse = kept && kept.warnings.length === 0 && sameKey(kept.key, key) ? kept : null;
  // A reused background needs no image, so its bitmap may be let go between draws.
  const hashes = [...new Set(assetsOf(reuse ? undefined : fill, layers))];
  const elementLayers = [...new Map(layers.flatMap((layer) => (layer.type === 'element' ? [[elementKey(layer), layer] as const] : []))).values()];
  const faces = [
    ...layers.flatMap((layer) => (layer.type === 'text' ? [{ fontId: layer.fontId, weight: layer.weight }] : [])),
    ...(layers.some((layer) => layer.type === 'device' && layer.statusBar) ? [statusFont] : []),
    ...(layers.some((layer) => layer.type === 'badge') ? Object.values(badgeWeights).map((weight) => ({ fontId: badgeFont, weight })) : []),
  ];
  const fontKeys = [
    ...new Map(
      faces.flatMap(({ fontId, weight }) => [fontId, ...fallbackFontIds].map((id) => [fontKey(id, weight), { fontId: id, weight }] as const)),
    ).entries(),
  ];
  // Everything loads before the first draw so no await interleaves with drawing.
  const [bitmaps, elementBitmaps, loaded] = await Promise.all([
    Promise.all(hashes.map((hash) => load(() => providers.image(hash), null))),
    Promise.all(elementLayers.map((layer) => load(() => providers.element(layer.packId, layer.elementId, recolourOf(layer, input.draft)), null))),
    Promise.all(fontKeys.map(([, font]) => load(() => providers.font(font.fontId, font.weight), false))),
  ]);
  const images = new Map(hashes.flatMap((hash, i) => (bitmaps[i] ? [[hash, bitmaps[i]] as const] : [])));
  const elements = new Map(elementLayers.flatMap((layer, i) => (elementBitmaps[i] ? [[elementKey(layer), elementBitmaps[i]] as const] : [])));
  const fonts = new Map(fontKeys.map(([key], i) => [key, loaded[i] ?? false]));
  const scene: Scene = { ctx, input, slide, images, elements, fonts, content, warnings };

  startSlide(slide.id);
  ctx.reset();
  if (backgroundCache) drawBackgroundCached(scene, design, backgroundCache, key, reuse);
  else drawBackground(scene, design);
  // Skia anti-aliases a path that crosses the canvas edge differently from one inside it. Layers of a slide that spans draw on a canvas
  // widened to the painted bounds of its spanned layers (at most a slide each side), so they rasterise as in the strip; the slide is then copied back.
  const spanned = [
    ...visitors.map((visitor) => visitor.bounds),
    ...slide.layers.filter((layer) => layer.spanSlides && !layer.hidden).map((layer) => paintedBounds(layer, slide.layers)),
  ];
  const spans = spanned.length > 0;
  const reach = (edge: number): number => clamp(Math.ceil(edge * content.scale), 0, size.width);
  const left = spans ? reach(Math.max(...spanned.map((bounds) => visible.x - bounds.x))) : 0;
  const right = spans ? reach(Math.max(...spanned.map((bounds) => bounds.x + bounds.width - visible.x - visible.width))) : 0;
  const target = spans ? offscreen(size.width + left + right, size.height) : ctx;
  if (spans) target.drawImage(ctx.canvas, left, 0);
  const layerScene = { ...scene, ctx: target };
  target.setTransform(content.scale, 0, 0, content.scale, content.x + left, content.y);
  for (const visitor of visitors) {
    // Shifted copies, not a translated transform: a translation carrying a rounding error can move a blurred shadow by a whole pixel.
    const shift = (layer: Layer): Layer => ({ ...layer, x: layer.x + visitor.offset });
    drawLayer(layerScene, shift(visitor.layer), visitor.layers.map(shift), new Set());
  }
  const grouped = groupedIds(slide.layers);
  for (const layer of slide.layers) if (!grouped.has(layer.id)) drawLayer(layerScene, layer, slide.layers, new Set());
  if (spans) ctx.putImageData(target.getImageData(left, 0, size.width, size.height), 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return warnings;
};
