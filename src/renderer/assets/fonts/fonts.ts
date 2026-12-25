/** Bundled families are under the SIL Open Font License 1.1; each folder holds its licence text and Latin or Arabic subsets. */
export const fontCategories = ['sans', 'serif', 'display', 'mono', 'handwriting'] as const;
export type FontCategory = (typeof fontCategories)[number];

/** `weight` is a CSS font-weight value: one weight, or a range for a variable face. */
export type FontFile = { url: string; weight: string; unicodeRange: string };

/** `id` is the CSS family name canvas draws with; `licence` is relative to this folder; `sample` is a word in the script of a family without Latin letters. */
export type BundledFont = {
  id: string;
  name: string;
  category: FontCategory;
  weights: { min: number; max: number };
  files: FontFile[];
  licence: string;
  sample?: { text: string; lang: string };
};

// Every family's Latin and Latin Extended files share these ranges; a code point a file lacks falls through to the next family in the stack.
const latin =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const latinExt =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const arabic =
  'U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC4, U+10EFC-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1';

export const bundledFonts: readonly BundledFont[] = [
  {
    id: 'bebas-neue',
    name: 'Bebas Neue',
    category: 'display',
    weights: { min: 400, max: 400 },
    files: [
      { url: new URL('./bebas-neue/bebas-neue-latin-400-normal.woff2', import.meta.url).href, weight: '400', unicodeRange: latin },
      { url: new URL('./bebas-neue/bebas-neue-latin-ext-400-normal.woff2', import.meta.url).href, weight: '400', unicodeRange: latinExt },
    ],
    licence: 'bebas-neue/LICENSE',
  },
  {
    id: 'bodoni-moda',
    name: 'Bodoni Moda',
    category: 'serif',
    weights: { min: 400, max: 900 },
    files: [
      { url: new URL('./bodoni-moda/bodoni-moda-latin-wght-normal.woff2', import.meta.url).href, weight: '400 900', unicodeRange: latin },
      { url: new URL('./bodoni-moda/bodoni-moda-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '400 900', unicodeRange: latinExt },
    ],
    licence: 'bodoni-moda/LICENSE',
  },
  {
    id: 'bricolage-grotesque',
    name: 'Bricolage Grotesque',
    category: 'display',
    weights: { min: 200, max: 800 },
    files: [
      { url: new URL('./bricolage-grotesque/bricolage-grotesque-latin-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latin },
      { url: new URL('./bricolage-grotesque/bricolage-grotesque-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latinExt },
    ],
    licence: 'bricolage-grotesque/LICENSE',
  },
  {
    id: 'caveat',
    name: 'Caveat',
    category: 'handwriting',
    weights: { min: 400, max: 700 },
    files: [
      { url: new URL('./caveat/caveat-latin-wght-normal.woff2', import.meta.url).href, weight: '400 700', unicodeRange: latin },
      { url: new URL('./caveat/caveat-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '400 700', unicodeRange: latinExt },
    ],
    licence: 'caveat/LICENSE',
  },
  {
    id: 'crimson-pro',
    name: 'Crimson Pro',
    category: 'serif',
    weights: { min: 200, max: 900 },
    files: [
      { url: new URL('./crimson-pro/crimson-pro-latin-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latin },
      { url: new URL('./crimson-pro/crimson-pro-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latinExt },
    ],
    licence: 'crimson-pro/LICENSE',
  },
  {
    id: 'dm-sans',
    name: 'DM Sans',
    category: 'sans',
    weights: { min: 100, max: 1000 },
    files: [
      { url: new URL('./dm-sans/dm-sans-latin-wght-normal.woff2', import.meta.url).href, weight: '100 1000', unicodeRange: latin },
      { url: new URL('./dm-sans/dm-sans-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 1000', unicodeRange: latinExt },
    ],
    licence: 'dm-sans/LICENSE',
  },
  {
    id: 'figtree',
    name: 'Figtree',
    category: 'sans',
    weights: { min: 300, max: 900 },
    files: [
      { url: new URL('./figtree/figtree-latin-wght-normal.woff2', import.meta.url).href, weight: '300 900', unicodeRange: latin },
      { url: new URL('./figtree/figtree-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '300 900', unicodeRange: latinExt },
    ],
    licence: 'figtree/LICENSE',
  },
  {
    id: 'fraunces',
    name: 'Fraunces',
    category: 'serif',
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./fraunces/fraunces-latin-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latin },
      { url: new URL('./fraunces/fraunces-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latinExt },
    ],
    licence: 'fraunces/LICENSE',
  },
  {
    id: 'inter',
    name: 'Inter',
    category: 'sans',
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./inter/inter-latin-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latin },
      { url: new URL('./inter/inter-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latinExt },
    ],
    licence: 'inter/LICENSE',
  },
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    category: 'mono',
    weights: { min: 100, max: 800 },
    files: [
      { url: new URL('./jetbrains-mono/jetbrains-mono-latin-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latin },
      { url: new URL('./jetbrains-mono/jetbrains-mono-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latinExt },
    ],
    licence: 'jetbrains-mono/LICENSE',
  },
  {
    id: 'literata',
    name: 'Literata',
    category: 'serif',
    weights: { min: 200, max: 900 },
    files: [
      { url: new URL('./literata/literata-latin-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latin },
      { url: new URL('./literata/literata-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latinExt },
    ],
    licence: 'literata/LICENSE',
  },
  {
    id: 'manrope',
    name: 'Manrope',
    category: 'sans',
    weights: { min: 200, max: 800 },
    files: [
      { url: new URL('./manrope/manrope-latin-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latin },
      { url: new URL('./manrope/manrope-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latinExt },
    ],
    licence: 'manrope/LICENSE',
  },
  {
    id: 'montserrat',
    name: 'Montserrat',
    category: 'sans',
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./montserrat/montserrat-latin-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latin },
      { url: new URL('./montserrat/montserrat-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latinExt },
    ],
    licence: 'montserrat/LICENSE',
  },
  {
    id: 'newsreader',
    name: 'Newsreader',
    category: 'serif',
    weights: { min: 200, max: 800 },
    files: [
      { url: new URL('./newsreader/newsreader-latin-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latin },
      { url: new URL('./newsreader/newsreader-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latinExt },
    ],
    licence: 'newsreader/LICENSE',
  },
  {
    id: 'noto-sans-arabic',
    name: 'Noto Sans Arabic',
    category: 'sans',
    sample: { text: 'عربي', lang: 'ar' },
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./noto-sans-arabic/noto-sans-arabic-arabic-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: arabic },
    ],
    licence: 'noto-sans-arabic/LICENSE',
  },
  {
    id: 'nunito',
    name: 'Nunito',
    category: 'sans',
    weights: { min: 200, max: 1000 },
    files: [
      { url: new URL('./nunito/nunito-latin-wght-normal.woff2', import.meta.url).href, weight: '200 1000', unicodeRange: latin },
      { url: new URL('./nunito/nunito-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 1000', unicodeRange: latinExt },
    ],
    licence: 'nunito/LICENSE',
  },
  {
    id: 'outfit',
    name: 'Outfit',
    category: 'sans',
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./outfit/outfit-latin-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latin },
      { url: new URL('./outfit/outfit-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latinExt },
    ],
    licence: 'outfit/LICENSE',
  },
  {
    id: 'playpen-sans',
    name: 'Playpen Sans',
    category: 'handwriting',
    weights: { min: 100, max: 800 },
    files: [
      { url: new URL('./playpen-sans/playpen-sans-latin-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latin },
      { url: new URL('./playpen-sans/playpen-sans-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latinExt },
    ],
    licence: 'playpen-sans/LICENSE',
  },
  {
    id: 'plus-jakarta-sans',
    name: 'Plus Jakarta Sans',
    category: 'sans',
    weights: { min: 200, max: 800 },
    files: [
      { url: new URL('./plus-jakarta-sans/plus-jakarta-sans-latin-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latin },
      { url: new URL('./plus-jakarta-sans/plus-jakarta-sans-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 800', unicodeRange: latinExt },
    ],
    licence: 'plus-jakarta-sans/LICENSE',
  },
  {
    id: 'sora',
    name: 'Sora',
    category: 'sans',
    weights: { min: 100, max: 800 },
    files: [
      { url: new URL('./sora/sora-latin-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latin },
      { url: new URL('./sora/sora-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 800', unicodeRange: latinExt },
    ],
    licence: 'sora/LICENSE',
  },
  {
    id: 'space-grotesk',
    name: 'Space Grotesk',
    category: 'sans',
    weights: { min: 300, max: 700 },
    files: [
      { url: new URL('./space-grotesk/space-grotesk-latin-wght-normal.woff2', import.meta.url).href, weight: '300 700', unicodeRange: latin },
      { url: new URL('./space-grotesk/space-grotesk-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '300 700', unicodeRange: latinExt },
    ],
    licence: 'space-grotesk/LICENSE',
  },
  {
    id: 'space-mono',
    name: 'Space Mono',
    category: 'mono',
    weights: { min: 400, max: 700 },
    files: [
      { url: new URL('./space-mono/space-mono-latin-400-normal.woff2', import.meta.url).href, weight: '400', unicodeRange: latin },
      { url: new URL('./space-mono/space-mono-latin-700-normal.woff2', import.meta.url).href, weight: '700', unicodeRange: latin },
      { url: new URL('./space-mono/space-mono-latin-ext-400-normal.woff2', import.meta.url).href, weight: '400', unicodeRange: latinExt },
      { url: new URL('./space-mono/space-mono-latin-ext-700-normal.woff2', import.meta.url).href, weight: '700', unicodeRange: latinExt },
    ],
    licence: 'space-mono/LICENSE',
  },
  {
    id: 'syne',
    name: 'Syne',
    category: 'display',
    weights: { min: 400, max: 800 },
    files: [
      { url: new URL('./syne/syne-latin-wght-normal.woff2', import.meta.url).href, weight: '400 800', unicodeRange: latin },
      { url: new URL('./syne/syne-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '400 800', unicodeRange: latinExt },
    ],
    licence: 'syne/LICENSE',
  },
  {
    id: 'unbounded',
    name: 'Unbounded',
    category: 'display',
    weights: { min: 200, max: 900 },
    files: [
      { url: new URL('./unbounded/unbounded-latin-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latin },
      { url: new URL('./unbounded/unbounded-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '200 900', unicodeRange: latinExt },
    ],
    licence: 'unbounded/LICENSE',
  },
  {
    id: 'work-sans',
    name: 'Work Sans',
    category: 'sans',
    weights: { min: 100, max: 900 },
    files: [
      { url: new URL('./work-sans/work-sans-latin-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latin },
      { url: new URL('./work-sans/work-sans-latin-ext-wght-normal.woff2', import.meta.url).href, weight: '100 900', unicodeRange: latinExt },
    ],
    licence: 'work-sans/LICENSE',
  },
];
