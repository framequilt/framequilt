import { bundledFonts, type BundledFont } from '../assets/fonts/fonts';
import type { AssetStore } from '../asset-store';
import { elementImages } from '../element-images';
import type { Providers } from '../engine/render';
import { isUserFontId, userFonts } from '../user-fonts';

const fontsById = new Map(bundledFonts.map((font) => [font.id, font]));
const fontsReady = new Map<string, Promise<boolean>>();

// The faces load from the app's own files, which the content security policy allows as 'self'.
const loadFont = async (font: BundledFont): Promise<boolean> => {
  const faces = font.files.map((file) => new FontFace(font.id, `url(${file.url})`, { weight: file.weight, unicodeRange: file.unicodeRange }));
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
  return true;
};

/** Registers a bundled family under its id, once, or finds an imported one; resolves false for an id neither has. */
export const provideFont = (fontId: string): Promise<boolean> => {
  if (isUserFontId(fontId)) return userFonts.provide(fontId);
  const font = fontsById.get(fontId);
  if (!font) return Promise.resolve(false);
  const ready = fontsReady.get(fontId) ?? loadFont(font);
  fontsReady.set(fontId, ready);
  return ready;
};

export const previewProviders = (assets: AssetStore<ImageBitmap>): Providers => ({ image: assets.image, element: elementImages(assets), font: provideFont });
