// Only this much is read; an SVG whose root starts later is not recognised.
const svgPrefixBytes = 64 * 1024;
const spaces = new Set([' ', '\t', '\r', '\n']);
// One character per byte, which is all an ASCII markup scan needs.
const latin1 = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes);

/** The root's start tag, up to its `>` or the end of the part read, when the root is `svg` (any prefix); else null. Skips an XML
 * declaration, comments and a DOCTYPE; each search starts where the last ended, so the scan is linear. */
export const svgRootTag = (bytes: Uint8Array): string | null => {
  const head = latin1(bytes.subarray(0, svgPrefixBytes));
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const skipTo = (from: number, end: string): number => {
    const found = head.indexOf(end, from);
    return found < 0 ? -1 : found + end.length;
  };
  // Quoted values, comments and instructions in a DOCTYPE may hold brackets, so those are stepped over whole.
  const doctypeEnd = (from: number): number => {
    let next = from;
    let subset = false;
    while (next >= 0 && next < head.length) {
      const char = head.charAt(next);
      if (char === '"' || char === "'") next = skipTo(next + 1, char);
      else if (head.startsWith('<!--', next)) next = skipTo(next + 4, '-->');
      else if (head.startsWith('<?', next)) next = skipTo(next + 2, '?>');
      else if (char === '>' && !subset) return next + 1;
      else {
        if (char === '[') subset = true;
        else if (char === ']') subset = false;
        next += 1;
      }
    }
    return -1;
  };
  while (at >= 0 && at < head.length) {
    if (spaces.has(head.charAt(at))) at += 1;
    else if (head.startsWith('<?', at)) at = skipTo(at + 2, '?>');
    else if (head.startsWith('<!--', at)) at = skipTo(at + 4, '-->');
    else if (head.startsWith('<!DOCTYPE', at)) at = doctypeEnd(at);
    else if (head.startsWith('<', at)) {
      // A root name with a prefix is a few dozen characters at most.
      const limit = Math.min(head.length, at + 128);
      let end = at + 1;
      while (end < limit && !spaces.has(head.charAt(end)) && head.charAt(end) !== '>' && head.charAt(end) !== '/') end += 1;
      const name = head.slice(at + 1, end);
      if (name.slice(name.lastIndexOf(':') + 1) !== 'svg') return null;
      // A quoted attribute value may hold '>'.
      let quote = '';
      for (; end < head.length; end += 1) {
        const char = head.charAt(end);
        if (quote !== '') {
          if (char === quote) quote = '';
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '>') return head.slice(at, end + 1);
      }
      return head.slice(at);
    } else return null;
  }
  return null;
};

const svgNamespace = 'http://www.w3.org/2000/svg';

// Where the white space, comments and processing instructions from `from` on stop, or -1 when one of them is not closed.
const miscEnd = (text: string, from: number): number => {
  let at = from;
  while (at < text.length) {
    if (spaces.has(text.charAt(at))) at += 1;
    else if (text.startsWith('<!--', at) || text.startsWith('<?', at)) {
      const instruction = text.startsWith('<?', at);
      const end = text.indexOf(instruction ? '?>' : '-->', at + (instruction ? 2 : 4));
      if (end < 0) return -1;
      at = end + (instruction ? 2 : 3);
    } else break;
  }
  return at;
};

const endsWithEndTag = (text: string, endTag: string): boolean => {
  // One read of the text in all: end tags that each open a comment would cost one read each. Past that the drawing decides.
  let left = text.length;
  for (let at = text.lastIndexOf(endTag); at >= 0; at = at > 0 ? text.lastIndexOf(endTag, at - 1) : -1) {
    let next = at + endTag.length;
    while (spaces.has(text.charAt(next))) next += 1;
    if (text.charAt(next) !== '>') continue;
    const end = miscEnd(text, next + 1);
    if (end === text.length) return true;
    left -= (end < 0 ? text.length : end) - next;
    if (left < 0) return true;
  }
  return false;
};

/** False only when it is certain that the root, as `svgRootTag` gives it, lacks the SVG namespace or that the bytes do not end with
 * its end tag: a browser shows nothing for such a file. True does not mean the file is well formed. */
export const svgRootIsWhole = (bytes: Uint8Array, rootTag: string): boolean => {
  const head = latin1(bytes.subarray(0, svgPrefixBytes));
  // A tag that runs past the part read may hold its namespace, or close itself, further on.
  if (bytes.length > svgPrefixBytes && head.endsWith(rootTag)) return true;
  // Not \s: read as one character, byte A0 of a UTF-8 letter is a no-break space, which \s matches.
  const name = rootTag.slice(1).split(/[ \t\r\n/>]/, 1)[0] ?? '';
  const colon = name.indexOf(':');
  const declaration = colon < 0 ? 'xmlns' : `xmlns:${name.slice(0, colon)}`;
  // Sticky, so each attribute is read once from where the last ended and a long tag costs linear time.
  const attribute = /[ \t\r\n]+([^ \t\r\n=/>]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/y;
  attribute.lastIndex = 1 + name.length;
  let namespace: string | undefined;
  for (let match = attribute.exec(rootTag); match; match = attribute.exec(rootTag)) if (match[1] === declaration) namespace = match[2] ?? match[3];
  // A namespace may also come from a default in the DOCTYPE, which an entity can declare too, or be written with references.
  const unknown = head.includes('<!ATTLIST') || head.includes('<!ENTITY') || namespace?.includes('&') === true;
  if (!unknown && namespace !== svgNamespace) return false;
  if (rootTag.endsWith('/>')) return true;
  // The whole file is read only when what follows the root is longer than the tail: as a string it would cost main its size again.
  const endTag = `</${name}`;
  return endsWithEndTag(latin1(bytes.subarray(-svgPrefixBytes)), endTag) || (bytes.length > svgPrefixBytes && endsWithEndTag(latin1(bytes), endTag));
};
