import packRules from './pack-rules.schema.json';

// The device pack's schema refers to the same rules, so both formats refuse the same text.
export { packRules };

const addresses: readonly RegExp[] = [
  // A scheme, with or without its colon.
  /[\p{L}\p{N}]:\/\/|\p{L}\/\/\p{L}/u,
  /(?<![\p{L}\p{N}])www\./iu,
  /\S@\S/u,
  /\p{N}\.\p{N}+\.\p{N}+\.\p{N}/u,
  // Two characters or more on each side of the dot, letters after it: "U.S." and "Ph.D" are not names of hosts.
  /[\p{L}\p{N}-][\p{L}\p{N}]\.\p{L}{2,}(?![\p{L}\p{N}])/u,
  // A host address in hexadecimal groups.
  /[\da-f]::|::[\da-f]|(?:[\da-f]{1,4}:){3}/iu,
];

// NFKC turns full-width letters, digits and signs and the one-dot leader into plain ones; the ideographic full stop separates host names too.
// Marks and characters that draw nothing are taken out first: with them an address still reads as one on screen.
/** Whether the text reads as a web, mail or network address. */
export const holdsAddress = (text: string): boolean => {
  const plain = text.normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}\uFFFC]/gu, '').normalize('NFKC').replaceAll('\u3002', '.');
  return addresses.some((address) => address.test(plain));
};

/** Whether Windows opens a device, not a file, for this name, whatever extension follows. */
export const isReservedFileName = (name: string): boolean => /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/iu.test(name);

/** SPDX licence ids joined by AND, OR or WITH, with balanced brackets. */
export const isLicence = (text: string): boolean => {
  let open = 0;
  let idNext = true;
  for (const token of text.match(/[()]|[^ ()]+/g) ?? []) {
    if (token === ')' || ['AND', 'OR', 'WITH'].includes(token)) {
      if (idNext) return false;
      if (token === ')') open -= 1;
      else idNext = true;
      if (open < 0) return false;
    } else {
      if (!idNext) return false;
      if (token === '(') open += 1;
      else if (/^[A-Za-z0-9.-]+\+?$/.test(token)) idNext = false;
      else return false;
    }
  }
  return !idNext && open === 0;
};

type Rule = keyof typeof packRules.$defs;

const patterns = Object.fromEntries(Object.entries(packRules.$defs).map(([rule, { pattern }]) => [rule, new RegExp(pattern, 'u')]));

/** What a value of a pack breaks, or null when it fits the rule. */
export const packTextProblem = (rule: Rule, value: unknown): string | null => {
  if (value === undefined) return 'missing';
  if (typeof value !== 'string') return 'not text';
  const { maxLength = Infinity } = packRules.$defs[rule] as { maxLength?: number };
  if (value.length > maxLength || !patterns[rule]?.test(value)) return rule === 'license' ? 'not a licence expression' : 'not allowed';
  if (rule === 'license') return holdsAddress(value) ? 'an address is not allowed' : isLicence(value) ? null : 'not a licence expression';
  return rule === 'text' && holdsAddress(value) ? 'an address is not allowed' : null;
};
