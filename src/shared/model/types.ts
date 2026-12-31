/** `#RRGGBB` or `#RRGGBBAA`. */
export type Colour = string;
/** Lowercase hex SHA-256 of the asset bytes. */
export type AssetHash = string;
/** Lowercase UUID version 4. */
export type Id = string;

export type Point = { x: number; y: number };

/** Keyed by locale code. */
export type LocalisedText = Record<string, string>;

export type Locale = {
  code: string;
  label: string;
  dir: 'ltr' | 'rtl';
  isDefault: boolean;
};

export type SizeGroup = {
  id: Id;
  label: string;
  designSpace: { width: number; height: number };
  targetSizeIds: string[];
};

type Grain = { grain?: number };

export type SolidBackground = Grain & { type: 'solid'; colour: Colour };

export type GradientStop = { colour: Colour; position: number };

export type GradientBackground = Grain & { type: 'gradient'; stops: GradientStop[] } & (
    | { kind: 'linear'; angle: number }
    // radius is a fraction of the larger design dimension
    | { kind: 'radial'; x: number; y: number; radius: number }
  );

export type MeshGlow = { colour: Colour; x: number; y: number; radius: number; opacity: number };

export type MeshBackground = Grain & { type: 'mesh'; base: Colour; glows: MeshGlow[] };

export type ImageBackground = Grain & {
  type: 'image';
  asset: AssetHash;
  blur: number;
  darken: number;
  position: Point;
  /** 1 is a cover fit. */
  scale: number;
};

export type PatternBackground = Grain & {
  type: 'pattern';
  patternId: string;
  scale: number;
  opacity: number;
  colours: Colour[];
};

export type PanoramaBackground = { type: 'panorama'; panoramaId: Id };

export type PanoramaFill = SolidBackground | GradientBackground | MeshBackground | ImageBackground | PatternBackground;

export type Background = PanoramaFill | PanoramaBackground;

export type Panorama = { id: Id; background: PanoramaFill };

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

export type Shadow = { colour: Colour; blur: number; offsetX: number; offsetY: number };

export type Stroke = { colour: Colour; width: number };

/** Geometry is in design units with the origin top-left; rotation is degrees clockwise. */
export type LayerBase = {
  id: Id;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  locked: boolean;
  hidden: boolean;
  blendMode?: BlendMode;
  shadow?: Shadow;
  spanSlides?: boolean;
  /** Mirrors the layer about its own centre, before rotation. */
  flipX?: boolean;
  flipY?: boolean;
};

export type TextLayer = LayerBase & {
  type: 'text';
  content: LocalisedText;
  fontId: string;
  weight: number;
  size: number;
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right' | 'start' | 'end';
  colours: { base: Colour; highlight: Colour; accent: Colour };
  autoFit: boolean;
  maxLines?: number;
  uppercase?: boolean;
  outline?: Stroke;
};

/** `time` is shown as it is, 1 to 8 characters without the spaces around it; `battery` is a percentage; `tone` colours the marks. */
export type StatusBar = { time: string; battery: number; tone: 'light' | 'dark' };

export type DeviceLayer = LayerBase & {
  type: 'device';
  deviceId: string;
  finishId: string;
  style: 'flat' | '3d';
  tilt: Point;
  screenshotAsset: AssetHash | null;
  screenshotFit: 'cover' | 'contain';
  screenshotOffset: Point;
  screenshotScale: number;
  /** Switches the frame's shadow: `shadow` when set, otherwise a soft default. */
  frameShadow: boolean;
  glare: boolean;
  /** 0 to 1; without it the glare draws at 0.5. */
  glareStrength?: number;
  /** Drawn over the top of the screen when set, on a device whose kind has a status bar. */
  statusBar?: StatusBar;
};

export type BadgeLayer = LayerBase & {
  type: 'badge';
  badgeType: string;
  value: LocalisedText;
  label: LocalisedText;
  icon?: string;
  colours: { background: Colour; foreground: Colour };
  variant: string;
};

export type ShapeLayer = LayerBase & {
  type: 'shape';
  kind: 'rect' | 'ellipse' | 'line' | 'star' | 'arrow' | 'blob' | 'ring' | 'burst';
  fill?: Colour;
  stroke?: Stroke;
  /** Rounds the corners of a rect, star, burst or arrow. */
  cornerRadius?: number;
  starPoints?: number;
  /** Inner radius of a star as a fraction of the outer one. */
  starInnerRatio?: number;
  burstPoints?: number;
  /** How far a burst's notches cut in, as a fraction of its radius. */
  burstDepth?: number;
  /** Band width of a ring as a fraction of its radius. */
  ringThickness?: number;
  /** Length of an arrow's head as a fraction of the box width. */
  arrowHead?: number;
  blobSeed?: number;
};

export type ElementLayer = LayerBase & { type: 'element'; packId: string; elementId: string; tint?: Colour };

export type ImageLayer = LayerBase & {
  type: 'image';
  asset: AssetHash;
  fit: 'cover' | 'contain';
  /** Design units the image moves from the centre of the box. */
  offset?: Point;
  /** Multiplies the fitted size; 1 without it. */
  scale?: number;
};

/** Children are ids of layers in the same slide; they stay in the slide's flat layer list. */
export type GroupLayer = LayerBase & { type: 'group'; children: Id[] };

export type Layer = TextLayer | DeviceLayer | BadgeLayer | ShapeLayer | ElementLayer | ImageLayer | GroupLayer;

export type Slide = {
  id: Id;
  groupId: Id;
  name: string;
  background: Background;
  /** Later layers draw on top. */
  layers: Layer[];
  focalPoint?: Point;
  notes?: string;
};

export type Asset = {
  sha256: AssetHash;
  ext: 'png' | 'jpg' | 'webp' | 'avif' | 'svg' | 'ttf' | 'otf' | 'woff' | 'woff2';
  kind: 'image' | 'font';
  width?: number;
  height?: number;
  /** Shown in the asset library: the base name of the file it came from, never a folder, at most 200 characters. */
  name?: string;
  sourcePath?: string;
  /** Milliseconds since the Unix epoch. */
  sourceMtime?: number;
};

export type Brand = { name: string; icon?: AssetHash; palette: Colour[]; fontIds: string[] };

/** Records where the design came from; the project never needs the pack to render. */
export type ThemeRef = { packId: string; version: string; variantId: string };

export type ProjectSettings = { format: 'png' | 'jpeg' | 'webp'; namingTemplate: string };

export type Project = {
  id: Id;
  name: string;
  schemaVersion: 1;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601. */
  updatedAt: string;
  brand?: Brand;
  themeRef?: ThemeRef;
  locales: Locale[];
  sizeGroups: SizeGroup[];
  /** Slide order is array order. */
  slides: Slide[];
  panoramas: Panorama[];
  assets: Asset[];
  settings: ProjectSettings;
};
