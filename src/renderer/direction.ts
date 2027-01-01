export type TextDirection = 'ltr' | 'rtl';

/** The side of `box` where a line of text starts in this page, in viewport CSS px. */
export const startEdge = (box: DOMRect): number => (document.documentElement.dir === 'rtl' ? box.right : box.left);

/** The left side of a panel `width` wide that opens from the start edge `at` towards the end of the line. */
export const leftFrom = (at: number, width: number): number => (document.documentElement.dir === 'rtl' ? at - width : at);

const rtlLanguages = new Set(['ar', 'arc', 'ckb', 'dv', 'fa', 'he', 'iw', 'ks', 'ku', 'nqo', 'ps', 'sd', 'syr', 'ug', 'ur', 'yi']);
const rtlScripts = new Set(['adlm', 'arab', 'hebr', 'mand', 'nkoo', 'rohg', 'syrc', 'thaa']);

// An explicit script subtag (az-Arab, ku-Latn) decides over the language's usual script.
export const textDirection = (language: string): TextDirection => {
  const [lang = '', ...rest] = language.toLowerCase().split('-');
  const script = rest.find((subtag) => /^[a-z]{4}$/.test(subtag));
  if (script) return rtlScripts.has(script) ? 'rtl' : 'ltr';
  return rtlLanguages.has(lang) ? 'rtl' : 'ltr';
};
