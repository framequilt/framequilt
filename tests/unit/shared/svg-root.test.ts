import { describe, expect, it } from 'vitest';
import { svgRootIsWhole, svgRootTag } from '../../../src/shared/svg-root';

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

describe('svgRootTag', () => {
  it('returns the start tag of an SVG root with its attributes', () => {
    expect(svgRootTag(text('<?xml version="1.0"?>\n<!-- a <svg> in a comment -->\n<svg width="40" height="20"><rect/></svg>'))).toBe('<svg width="40" height="20">');
  });

  it('keeps a closing angle bracket inside a quoted attribute value', () => {
    expect(svgRootTag(text(`<svg data-note='a > b' viewBox="0 0 4 2"/>`))).toBe(`<svg data-note='a > b' viewBox="0 0 4 2"/>`);
  });

  it('reads a root with a namespace prefix after a DOCTYPE with an internal subset', () => {
    expect(svgRootTag(text(`<!DOCTYPE svg [${'<!ENTITY e "x">'.repeat(2000)}]><svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="10"/>`))).toBe(
      '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="10"/>',
    );
  });

  it.each([
    ['a comment', `[<!-- ]><svg> don't -->]`],
    ['an entity value', `[<!ENTITY e "a]>b">]`],
    ['an instruction', `[<?pi ]>" ?>]`],
  ])('finds the root after a DOCTYPE with brackets inside %s', (_name, inside) => {
    expect(svgRootTag(text(`<!DOCTYPE svg ${inside}><s:svg width="1"/>`))).toBe('<s:svg width="1"/>');
  });

  it.each([
    ['an HTML root', text('<html><svg width="1"/></html>')],
    ['a root past the part that is read', text(`${'<!-- a comment -->'.repeat(5000)}<svg/>`)],
    ['no root at all', text('<!---->'.repeat(200))],
  ])('returns nothing for %s', (_name, bytes) => {
    expect(svgRootTag(bytes)).toBeNull();
  });

  it('stops a start tag that never closes at the end of the part that is read', () => {
    const tag = svgRootTag(text(`<svg width="1" ${'a'.repeat(200_000)}`));
    expect(tag?.startsWith('<svg width="1" ')).toBe(true);
    expect(tag?.length).toBeLessThanOrEqual(64 * 1024);
  });
});

const ns = 'xmlns="http://www.w3.org/2000/svg"';
const whole = (file: string, bytes = text(file)): boolean => svgRootIsWhole(bytes, svgRootTag(bytes) ?? '');

describe('svgRootIsWhole', () => {
  it.each([
    ['a plain file', `<svg ${ns} width="4"><rect/></svg>`],
    ['an XML declaration, a DOCTYPE, comments and an instruction before the root', `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY e "x">]><!-- a --><?pi x?>\n<svg ${ns}/>`],
    ['white space, comments and instructions after the root', `<svg ${ns}></svg >\r\n<!-- </svg> x --> <?pi a <? b?>\n`],
    ['a single-quoted namespace with spaces around the equals sign', `<svg xmlns = 'http://www.w3.org/2000/svg'></svg>`],
    ['a lower-case prefix', '<svg:svg xmlns:svg="http://www.w3.org/2000/svg"></svg:svg>'],
    ['an upper-case prefix', '<SVG:svg xmlns:SVG="http://www.w3.org/2000/svg"></SVG:svg>'],
    ['a namespace written with a character reference', '<svg xmlns="http://www.w3.org/2000/&#115;vg"></svg>'],
    ['a namespace given by a default in the DOCTYPE', '<!DOCTYPE svg [<!ATTLIST svg xmlns CDATA #FIXED "http://www.w3.org/2000/svg">]><svg></svg>'],
    ['a namespace default built from a parameter entity in the DOCTYPE', `<!DOCTYPE svg [<!ENTITY % a "&#60;!ATTLIST svg xmlns CDATA #FIXED 'http://www.w3.org/2000/svg'&#62;"> %a;]><svg></svg>`],
    ['a comment after the root that starts with >', `<svg ${ns}></svg><!--> end of file -->`],
    ['a comment after the root that starts with ->', `<svg ${ns}></svg><!---> end of file -->`],
    // The UTF-8 bytes of these letters include A0, a no-break space when read one byte at a time.
    ['an accented attribute name before the namespace', `<svg data-àb="1" ${ns}></svg>`],
    ['a Chinese attribute name before the namespace', `<svg data-你好="1" ${ns}></svg>`],
    ['an accented prefix', '<à:svg xmlns:à="http://www.w3.org/2000/svg"></à:svg>'],
    ['an end tag that is also quoted inside the drawing', `<svg ${ns}><text>&lt;/svg></text><!-- </svg> --></svg>`],
  ])('accepts %s', (_name, file) => {
    expect(whole(file)).toBe(true);
  });

  it('accepts a byte order mark before the root', () => {
    expect(whole('', new Uint8Array([0xef, 0xbb, 0xbf, ...text(`<svg ${ns}></svg>`)]))).toBe(true);
  });

  it('accepts comments after the root longer than the part read from the end', () => {
    expect(whole(`<svg ${ns}></svg><!--${' '.repeat(70_000)}--><!-- -->`)).toBe(true);
  });

  it('refuses a large file cut off inside the drawing', () => {
    expect(whole(`<svg ${ns}>${'<rect width="4"/>'.repeat(10_000)}<rect`)).toBe(false);
  });

  // Every end tag starts a search that reaches the end of the file; at the size cap that would hold the main process for minutes.
  it.each([
    ['comments', '</svg><!--', ''],
    ['instructions', '</svg><?', ''],
    ['comments closed before trailing text', '</svg><!--', '-->x'],
  ])('leaves a file of end tags that each open %s to the drawing instead of reading it once for each', (_name, unit, end) => {
    expect(whole(`<svg ${ns}>${unit.repeat(1000)}${end}`)).toBe(true);
  });

  it('accepts a root start tag longer than the part read, whose namespace may come later', () => {
    expect(whole(`<svg width="1" ${'a'.repeat(70_000)} ${ns}></svg>`)).toBe(true);
  });

  it('accepts a self-closing root whose start tag is longer than the part read', () => {
    expect(whole(`<svg ${ns} data-note="${'a'.repeat(70_000)}"/>`)).toBe(true);
  });

  it('accepts a root start tag cut right after a > in a quoted value, before its namespace', () => {
    expect(whole(`<svg data-note="${'>'.repeat(70_000)}" ${ns}></svg>`)).toBe(true);
  });

  it.each([
    ['no namespace', '<svg width="4"><rect/></svg>'],
    ['another namespace', '<svg xmlns="http://www.w3.org/1999/xhtml"></svg>'],
    ['a namespace for another prefix', '<s:svg xmlns="http://www.w3.org/2000/svg"></s:svg>'],
    ['a file cut off inside the drawing', `<svg ${ns}><rect width="4"`],
    ['a file cut off inside the root start tag', `<svg ${ns} width="4`],
    ['a file cut off before the root closes', `<svg ${ns}><rect/></sv`],
    ['the end tag of a different prefix', '<s:svg xmlns:s="http://www.w3.org/2000/svg"></svg>'],
    ['text after the root', `<svg ${ns}></svg>trailing`],
    ['an unclosed comment after the root', `<svg ${ns}></svg><!-- open`],
  ])('refuses %s', (_name, file) => {
    expect(whole(file)).toBe(false);
  });
});
