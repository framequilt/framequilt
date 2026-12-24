import { interFaces, interFontId, interWeights } from '../assets/fonts/inter';
import { notoSansArabicFaces, notoSansArabicFontId, notoSansArabicWeights } from '../assets/fonts/noto-sans-arabic';
import type { Providers } from '../engine/render';

type BundledFont = { weights: string; faces: { url: string; unicodeRange: string }[] };

const bundledFonts = new Map<string, BundledFont>([
  [interFontId, { weights: interWeights, faces: interFaces }],
  [notoSansArabicFontId, { weights: notoSansArabicWeights, faces: notoSansArabicFaces }],
]);
const fontsReady = new Map<string, Promise<boolean>>();

// The faces load from the app's own files, which the content security policy allows as 'self'.
const loadFont = async (fontId: string, font: BundledFont): Promise<boolean> => {
  const faces = font.faces.map((face) => new FontFace(fontId, `url(${face.url})`, { weight: font.weights, unicodeRange: face.unicodeRange }));
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
  return true;
};

const provideFont = (fontId: string): Promise<boolean> => {
  const font = bundledFonts.get(fontId);
  if (!font) return Promise.resolve(false);
  const ready = fontsReady.get(fontId) ?? loadFont(fontId, font);
  fontsReady.set(fontId, ready);
  return ready;
};

// Uploads and element packs come later; until then every image is reported missing by the engine.
export const previewProviders: Providers = {
  image: () => Promise.resolve(null),
  element: () => Promise.resolve(null),
  font: provideFont,
};
