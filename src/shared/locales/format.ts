const numbers = new Map<string | undefined, Intl.NumberFormat>();
const lists = new Map<string, Intl.ListFormat>();

/** A number in the digits and marks of `language`. Pixel sizes are shown without grouping, and no decimal is dropped. */
export const formatNumber = (value: number, language?: string): string => {
  let format = numbers.get(language);
  if (!format) {
    format = new Intl.NumberFormat(language, { useGrouping: false, maximumFractionDigits: 20, signDisplay: 'negative' });
    numbers.set(language, format);
  }
  return format.format(value);
};

/** Parts read one after another, such as the name and the states of a list row, with no "and". */
export const formatParts = (parts: readonly string[], language: string): string => {
  let format = lists.get(language);
  if (!format) {
    format = new Intl.ListFormat(language, { type: 'unit' });
    lists.set(language, format);
  }
  return format.format(parts);
};
