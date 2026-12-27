import type { Element } from './validate';
import { fold } from '../fold';

const words = (text: string): string[] => fold(text).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

// English endings; the names and tags are English.
const plurals = (word: string): string[] => [`${word}s`, `${word}es`, word.replace(/y$/u, 'ies')];

/**
 * The elements where every word of the query starts a word of the name, the category or a tag, or is its plural; words written as
 * one match too. Case and accents are ignored. Those whose name alone matches come first, each part in pack order. An empty query
 * gives all, category by category in pack order.
 */
export const searchElements = <E extends Pick<Element, 'name' | 'category' | 'tags'>>(elements: readonly E[], query: string): E[] => {
  if (query.trim() === '') return [...Map.groupBy(elements, ({ category }) => category).values()].flat();
  const wanted = words(query);
  if (wanted.length === 0) return [];
  const holds = (texts: readonly string[]): boolean => {
    const found = texts.map(words).flatMap((parts) => (parts.length > 1 ? [...parts, parts.join('')] : parts));
    return wanted.every((word) => found.some((candidate) => candidate.startsWith(word) || plurals(candidate).includes(word)));
  };
  const matches = elements.filter(({ name, category, tags }) => holds([name, category, ...tags]));
  const named = new Set(matches.filter(({ name }) => holds([name])));
  return [...named, ...matches.filter((element) => !named.has(element))];
};
