import { describe, expect, it } from 'vitest';
import { searchElements } from '../../../../src/shared/elements/search';

const element = (id: string, name: string, category: string, tags: string[]) => ({ id, name, category, tags, file: `${id}.png` });

const elements = [
  element('kite', 'Kite', 'Sky', ['wind', 'red']),
  element('boat', 'Red boat', 'Sea', ['sail', 'wind']),
  element('cafe', 'Café cup', 'Food', ['drink', 'hot']),
  element('cloud', 'Cloud', 'Sky', ['weather', 'rain']),
  element('string', 'String of flags', 'Sea', ['bunting']),
  element('phool', 'फूल', 'Garden', ['berry', 'box']),
];
const search = (query: string): string[] => searchElements(elements, query).map(({ id }) => id);

describe('searchElements', () => {
  it.each(['', '   '])('gives every element for the empty query %j, grouped by category in pack order', (query) => {
    expect(search(query)).toEqual(['kite', 'cloud', 'boat', 'string', 'cafe', 'phool']);
  });

  it.each([
    ['cloud', ['cloud']],
    ['bunting', ['string']],
    ['sky', ['kite', 'cloud']],
  ])('finds %s by name, tag or category', (query, found) => {
    expect(search(query)).toEqual(found);
  });

  it.each(['CAFE', 'café', 'Cafe\u0301', 'ca'])('ignores case and accents, and takes the start of a word: %s', (query) => {
    expect(search(query)).toEqual(['cafe']);
  });

  it('does not match inside a word', () => {
    expect(search('ring')).toEqual([]);
  });

  it('keeps combining marks in a word', () => {
    expect(search('लाल')).toEqual([]);
    expect(search('फूल')).toEqual(['phool']);
  });

  it.each(['%', '★', ' - '])('finds nothing for a query of signs only: %j', (query) => {
    expect(search(query)).toEqual([]);
  });

  it.each([
    ['kites', ['kite']],
    ['boxes', ['phool']],
    ['berries', ['phool']],
    ['red boats', ['boat']],
    ['cafecup', ['cafe']],
    ['cafécups', ['cafe']],
  ])('finds a plural and words written as one: %s', (query, found) => {
    expect(search(query)).toEqual(found);
  });

  it.each(['kited', 'boxer', 'cloudy'])('does not take another longer word for a plural: %s', (query) => {
    expect(search(query)).toEqual([]);
  });

  it('gives a name of signs only no plural', () => {
    expect(searchElements([element('mark', '★', 'Signs', [])], 's').map(({ id }) => id)).toEqual(['mark']);
    expect(searchElements([element('mark', '★', 'Other', [])], 's')).toEqual([]);
  });

  it('needs every word of the query, in any order', () => {
    expect(search('sail red')).toEqual(['boat']);
    expect(search('red rain')).toEqual([]);
  });

  it('puts name matches before tag matches and keeps pack order within each', () => {
    expect(search('red')).toEqual(['boat', 'kite']);
    expect(search('wind')).toEqual(['kite', 'boat']);
  });
});
