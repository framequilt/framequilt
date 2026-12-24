import { formatCss, parseColour } from '../../shared/colour';
import { sizes } from '../../shared/model/sizes';
import type {
  AssetHash,
  Background,
  GradientStop,
  Id,
  ImageBackground,
  ImageLayer,
  Layer,
  Project,
  ShapeLayer,
  Slide,
  TextLayer,
} from '../../shared/model/types';
import { layoutText } from './layout';
import { backgroundTransform, contentTransform, type Size, type Transform } from './mapping';
import type { Rect } from './geometry';
import { seededRandom } from './random';
import { textSource } from './text';

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Resolves to the decoded image, or null when the asset is not available. */
export type ImageProvider = (hash: AssetHash) => Promise<ImageBitmap | null>;
/** Makes the font usable by canvas under the CSS family name equal to `fontId`; resolves false when it cannot. */
export type FontProvider = (fontId: string, weight: number) => Promise<boolean>;
export type Providers = { image: ImageProvider; font: FontProvider };

export type RenderWarningKind =
  | 'missing-slide'
  | 'missing-size-group'
  | 'missing-asset'
  | 'missing-font'
  | 'locale-fallback'
  | 'text-overflow'
  | 'unsupported-background'
  | 'unsupported-layer';
/** `layerId` is absent for warnings about the slide or its background. */
export type RenderWarning = { kind: RenderWarningKind; layerId?: Id };

export type RenderInput = {
  project: Project;
  slideId: Id;
  locale: string;
  /** Target pixels; the context's canvas must have this size. */
  size: Size;
  providers: Providers;
  context: Context2D;
};

type Scene = {
  ctx: Context2D;
  input: RenderInput;
  slide: Slide;
  images: Map<AssetHash, ImageBitmap>;
  fonts: Map<string, boolean>;
  content: Transform;
  warnings: RenderWarning[];
};

const fallbackColour = '#000000';
const noShadow = 'rgba(0, 0, 0, 0)';
const grainStrength = 48;

const css = (hex: string, alpha = 1): string => {
  const parsed = parseColour(hex);
  return parsed.ok ? formatCss({ ...parsed.value, a: parsed.value.a * alpha }) : noShadow;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const fontKey = (fontId: string, weight: number): string => `${fontId}:${String(weight)}`;

const fontCss = (layer: TextLayer, size: number): string => `${String(layer.weight)} ${String(size)}px "${layer.fontId}", sans-serif`;

const hidesInGroup = (slide: Slide): Set<Id> => new Set(slide.layers.flatMap((layer) => (layer.type === 'group' ? layer.children : [])));

const assetsOf = (slide: Slide): AssetHash[] => [
  ...(slide.background.type === 'image' ? [slide.background.asset] : []),
  ...slide.layers.flatMap((layer) => (layer.type === 'image' && !layer.hidden ? [layer.asset] : [])),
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

const drawBackground = (scene: Scene, background: Background, design: Size): void => {
  const { ctx, input } = scene;
  const focal = scene.slide.focalPoint ?? { x: 0.5, y: 0.5 };
  const transform = backgroundTransform(design, input.size, focal);
  const area = {
    x: -transform.x / transform.scale,
    y: -transform.y / transform.scale,
    width: input.size.width / transform.scale,
    height: input.size.height / transform.scale,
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
    case 'panorama':
      scene.warnings.push({ kind: 'unsupported-background' });
      fillTarget(scene, area, fallbackColour);
      return;
  }
  if (background.grain) drawGrain(scene, background.grain);
};

const drawGrain = (scene: Scene, amount: number): void => {
  const { ctx } = scene;
  const { width, height } = scene.input.size;
  const pixels = ctx.getImageData(0, 0, width, height);
  const random = seededRandom(scene.slide.id);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (random() - 0.5) * 2 * amount * grainStrength;
    data[i] = (data[i] ?? 0) + noise;
    data[i + 1] = (data[i + 1] ?? 0) + noise;
    data[i + 2] = (data[i + 2] ?? 0) + noise;
  }
  ctx.putImageData(pixels, 0, 0);
};

const rotateAboutCentre = (ctx: Context2D, layer: Layer): void => {
  if (layer.rotation === 0) return;
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  ctx.translate(cx, cy);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.translate(-cx, -cy);
};

const applyPaint = (scene: Scene, layer: Layer): void => {
  const { ctx } = scene;
  ctx.globalCompositeOperation = !layer.blendMode || layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
  if (layer.shadow) {
    // Shadow lengths are not scaled by the transform, so they are converted to target pixels here.
    ctx.shadowColor = css(layer.shadow.colour);
    ctx.shadowBlur = layer.shadow.blur * scene.content.scale;
    ctx.shadowOffsetX = layer.shadow.offsetX * scene.content.scale;
    ctx.shadowOffsetY = layer.shadow.offsetY * scene.content.scale;
  }
};

const drawShape = (ctx: Context2D, layer: ShapeLayer): void => {
  ctx.beginPath();
  if (layer.kind === 'ellipse') ctx.ellipse(layer.x + layer.w / 2, layer.y + layer.h / 2, layer.w / 2, layer.h / 2, 0, 0, Math.PI * 2);
  else if (layer.kind === 'line') {
    ctx.moveTo(layer.x, layer.y + layer.h / 2);
    ctx.lineTo(layer.x + layer.w, layer.y + layer.h / 2);
  } else ctx.roundRect(layer.x, layer.y, layer.w, layer.h, clamp(layer.cornerRadius ?? 0, 0, Math.min(layer.w, layer.h) / 2));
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
  // Cover crops the source instead of clipping: a clip under rotation rasterises differently on page and offscreen canvases.
  if (layer.fit === 'cover') {
    const scale = Math.max(layer.w / bitmap.width, layer.h / bitmap.height);
    const width = layer.w / scale;
    const height = layer.h / scale;
    ctx.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) / 2, width, height, layer.x, layer.y, layer.w, layer.h);
    return;
  }
  const scale = Math.min(layer.w / bitmap.width, layer.h / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  ctx.drawImage(bitmap, layer.x + (layer.w - width) / 2, layer.y + (layer.h - height) / 2, width, height);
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
  // Fitting lines stay inside the box, so only overflow needs a clip; a rotated clip edge anti-aliases differently on page and offscreen canvases.
  if (layout.overflow) {
    scene.warnings.push({ kind: 'text-overflow', layerId: layer.id });
    ctx.beginPath();
    ctx.rect(layer.x, layer.y, layer.w, layer.h);
    ctx.clip();
  }
  ctx.font = fontCss(layer, layout.fontSize);
  ctx.letterSpacing = `${String(layer.letterSpacing * layout.fontSize)}px`;
  const segments = layout.lines.flat();
  const outline = layer.outline && layer.outline.width > 0 ? layer.outline : undefined;
  if (outline) {
    ctx.strokeStyle = css(outline.colour);
    // Half of the stroke sits under the fill, so the visible outline is `width` wide.
    ctx.lineWidth = outline.width * 2;
    ctx.lineJoin = 'round';
    for (const segment of segments) ctx.strokeText(segment.text, layer.x + segment.x, layer.y + segment.y);
    ctx.shadowColor = noShadow;
  }
  for (const segment of segments) {
    ctx.fillStyle = css(layer.colours[segment.style]);
    ctx.fillText(segment.text, layer.x + segment.x, layer.y + segment.y);
  }
};

const drawLayer = (scene: Scene, layer: Layer, groups: ReadonlySet<Id>): void => {
  if (layer.hidden) return;
  const { ctx } = scene;
  ctx.save();
  rotateAboutCentre(ctx, layer);
  ctx.globalAlpha *= layer.opacity;
  switch (layer.type) {
    case 'group': {
      // A group passes on its rotation and opacity; `groups` holds the open groups so a cycle stops here.
      const inner = new Set([...groups, layer.id]);
      const children = new Set(layer.children);
      for (const child of scene.slide.layers) if (children.has(child.id) && !inner.has(child.id)) drawLayer(scene, child, inner);
      break;
    }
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
    case 'device':
    case 'badge':
    case 'element':
      scene.warnings.push({ kind: 'unsupported-layer', layerId: layer.id });
      break;
  }
  ctx.restore();
};

/** Draws one slide at the target size into `context`. Never throws for bad content: it draws what it can and returns warnings. */
export const renderSlide = async (input: RenderInput): Promise<RenderWarning[]> => {
  const { project, providers, size, context: ctx } = input;
  const slide = project.slides.find((candidate) => candidate.id === input.slideId);
  if (!slide) return [{ kind: 'missing-slide' }];
  const warnings: RenderWarning[] = [];
  const group = project.sizeGroups.find((candidate) => candidate.id === slide.groupId);
  if (!group) warnings.push({ kind: 'missing-size-group' });
  const design = group?.designSpace ?? size;

  const hashes = [...new Set(assetsOf(slide))];
  const textLayers = slide.layers.filter((layer): layer is TextLayer => layer.type === 'text' && !layer.hidden);
  const fontKeys = [...new Map(textLayers.map((layer) => [fontKey(layer.fontId, layer.weight), layer])).entries()];
  // Everything loads before the first draw so no await interleaves with drawing.
  const [bitmaps, loaded] = await Promise.all([
    Promise.all(hashes.map((hash) => load(() => providers.image(hash), null))),
    Promise.all(fontKeys.map(([, layer]) => load(() => providers.font(layer.fontId, layer.weight), false))),
  ]);
  const images = new Map(hashes.flatMap((hash, i) => (bitmaps[i] ? [[hash, bitmaps[i]] as const] : [])));
  const fonts = new Map(fontKeys.map(([key], i) => [key, loaded[i] ?? false]));

  const safeArea = sizes.find((spec) => spec.width === size.width && spec.height === size.height)?.safeArea ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const content = contentTransform(design, size, safeArea);
  const scene: Scene = { ctx, input, slide, images, fonts, content, warnings };

  ctx.reset();
  drawBackground(scene, slide.background, design);
  ctx.setTransform(content.scale, 0, 0, content.scale, content.x, content.y);
  const grouped = hidesInGroup(slide);
  for (const layer of slide.layers) if (!grouped.has(layer.id)) drawLayer(scene, layer, new Set());
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return warnings;
};
