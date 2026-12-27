import { Ajv2020 } from 'ajv/dist/2020';
import type { Device, DevicePack, DevicePart } from './devices';
import schema from './device-pack.schema.json';

export type DevicePackResult = { ok: true; value: DevicePack } | { ok: false; errors: string[] };

type Finish = Device['finishes'][number];
type GivenDevice = Pick<Device, 'id' | 'label'> &
  Partial<Pick<Device, 'kind' | 'parts' | 'screenshotSizes'>> & {
    body: Pick<Device['body'], 'w' | 'h'> & Partial<Device['body']>;
    screen: Omit<Device['screen'], 'cornerRadius'> & Partial<Device['screen']>;
    finishes?: (Pick<Finish, 'id' | 'colour'> & Partial<Finish>)[];
  };
type GivenPack = Omit<DevicePack, 'devices'> & { devices: GivenDevice[] };

// allErrors stays off, so a hostile pack is not walked to the end after it breaks a cap.
const validate = new Ajv2020({ discriminator: true, strict: true }).compile<GivenPack>(schema);

const defaultFinish: Finish = { id: 'graphite', label: 'Graphite', colour: '#2B2D31', material: 'matte' };
// The thickness of a usual phone, as a share of the body's shorter side.
const defaultDepthShare = 0.08;

const withDefaults = (device: GivenDevice): Device => ({
  ...device,
  kind: device.kind ?? 'phone',
  body: { ...device.body, cornerRadius: device.body.cornerRadius ?? 0, depth: device.body.depth ?? Math.min(device.body.w, device.body.h) * defaultDepthShare },
  screen: { ...device.screen, cornerRadius: device.screen.cornerRadius ?? 0 },
  parts: device.parts ?? [],
  finishes: device.finishes?.length ? device.finishes.map((finish) => ({ ...finish, label: finish.label ?? finish.id, material: finish.material ?? 'matte' })) : [defaultFinish],
});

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
const holdsAddress = (text: string): boolean => {
  const plain = text.normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}\uFFFC]/gu, '').normalize('NFKC').replaceAll('\u3002', '.');
  return addresses.some((address) => address.test(plain));
};

/** SPDX licence ids joined by AND, OR or WITH, with balanced brackets. */
const isLicence = (text: string): boolean => {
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

/** How far a store size's shape may differ from its screen's, as a fraction; cover then crops under 1 percent on each side. */
export const storeShapeTolerance = 0.02;

type Box = { x: number; y: number; w: number; h: number };

const inside = (inner: Box, outer: Box): boolean => inner.x > outer.x && inner.y > outer.y && inner.x + inner.w < outer.x + outer.w && inner.y + inner.h < outer.y + outer.h;
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const allowedParts: Record<Device['kind'], readonly DevicePart['kind'][]> = {
  phone: ['island', 'notch', 'punch-hole', 'camera', 'button'],
  foldable: ['island', 'notch', 'punch-hole', 'camera', 'button', 'hinge'],
  tablet: ['island', 'notch', 'punch-hole', 'camera', 'button'],
  watch: ['button', 'crown', 'band'],
  laptop: ['notch', 'camera', 'base'],
  frameless: [],
};

// A turned laptop shows one base and a folded device one spine; every other part is drawn, under the cap on all parts.
const mostParts: Partial<Record<DevicePart['kind'], number>> = { base: 1 };

const countProblems = ({ parts, body }: Device): string[] => {
  const problems = Object.entries(mostParts).flatMap(([kind, most]) => (parts.filter((part) => part.kind === kind).length > most ? [`at most ${String(most)} ${kind} is allowed`] : []));
  const bandSides = parts.flatMap((part) => (part.kind === 'band' ? [part.side] : []));
  if (new Set(bandSides).size !== bandSides.length) problems.push('at most 1 band is allowed on each side');
  if (parts.filter((part) => part.kind === 'hinge' && (part.at <= 0 || part.at >= body.w)).length > 1) problems.push('at most 1 hinge is allowed on an edge');
  return problems;
};

const partProblem = (device: Device, part: DevicePart): string | undefined => {
  const { body, screen } = device;
  const screenBox = { x: screen.x, y: screen.y, w: screen.w, h: screen.h };
  if (!allowedParts[device.kind].includes(part.kind)) return `a ${part.kind} does not belong on a ${device.kind}`;
  switch (part.kind) {
    case 'island':
    case 'punch-hole':
      if (part.kind === 'punch-hole' && part.w !== part.h) return 'a punch-hole must be round';
      return inside(part, screenBox) ? undefined : `the ${part.kind} must lie inside the screen`;
    case 'notch':
      return part.y === screen.y && part.x > screen.x && part.x + part.w < screen.x + screen.w && part.h < screen.h / 4 ? undefined : 'a notch must hang from the top edge of the screen';
    case 'camera': {
      const lens = { x: part.x - part.d / 2, y: part.y - part.d / 2, w: part.d, h: part.d };
      return inside(lens, { x: 0, y: 0, w: body.w, h: body.h }) && !overlaps(lens, screenBox) ? undefined : 'a camera must sit in the bezel';
    }
    case 'button':
    case 'crown': {
      const side = part.side === 'left' || part.side === 'right' ? body.h : body.w;
      return part.at >= body.cornerRadius && part.at + part.length <= side - body.cornerRadius ? undefined : `a ${part.kind} must sit on the straight part of its side`;
    }
    case 'band':
      return part.w <= body.w - body.cornerRadius ? undefined : 'a band must be narrower than the body between its corners';
    case 'hinge':
      return part.at <= body.w ? undefined : 'a hinge must lie across the body';
    case 'base':
      return part.w >= body.w && part.h < body.h ? undefined : 'a base must be at least as wide as the body';
  }
};

// Thicker bodies would reach past the bounds the engine allows a tilted device, and past the largest canvas.
const maxDepthShare = 1 / 4;
// A frame is fitted whole into its layer, so a body thinner than this beside its bands, base or own length vanishes in a small preview.
const minBodyShare = 1 / 10;

/** The longer side of the whole frame: the body with its bands and base. */
const frameLength = ({ body, parts }: Device): number => {
  const reach = { top: 0, bottom: 0 };
  let width = body.w;
  for (const part of parts) {
    if (part.kind === 'band') reach[part.side] = Math.max(reach[part.side], part.length);
    if (part.kind === 'base') {
      reach.bottom = Math.max(reach.bottom, part.h);
      width = Math.max(width, part.w);
    }
  }
  return Math.max(width, body.h + reach.top + reach.bottom);
};

const deviceProblems = (device: Device): string[] => {
  const { body, screen } = device;
  const problems: string[] = [];
  if (!inside(screen, { x: 0, y: 0, w: body.w, h: body.h })) problems.push('the screen must lie inside the body');
  for (const box of [body, screen]) if (box.cornerRadius > Math.min(box.w, box.h) / 2) problems.push('a corner radius must be at most half the shorter side');
  const shorter = Math.min(body.w, body.h);
  if (body.depth > shorter * maxDepthShare) problems.push('the body must be at most a quarter as deep as its shorter side');
  if (shorter < frameLength(device) * minBodyShare) problems.push('the shorter side of the body must be at least a tenth of the longest side of the frame');
  if (new Set(device.finishes.map((finish) => finish.id)).size !== device.finishes.length) problems.push('finish ids must be unique');
  problems.push(...countProblems(device));
  for (const part of device.parts) {
    const problem = partProblem(device, part);
    if (problem) problems.push(problem);
  }
  const shape = screen.w / screen.h;
  for (const size of device.screenshotSizes ?? []) {
    if (Math.abs(size.w / size.h - shape) / shape > storeShapeTolerance) problems.push(`the screen does not have the shape of ${String(size.w)} by ${String(size.h)}`);
  }
  return problems.map((problem) => `${device.id}: ${problem}`);
};

/** Checks a pack against the schema and the rules the schema cannot express, and fills in what it leaves out; packs from outside must pass before use. */
export const validateDevicePack = (raw: unknown): DevicePackResult => {
  if (!validate(raw)) return { ok: false, errors: (validate.errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message ?? error.keyword}`) };
  const devices = raw.devices.map(withDefaults);
  const texts = [['name', raw.name], ['license', raw.license], ...devices.flatMap(({ id, label, finishes }) => [[id, label], ...finishes.map((finish) => [`${id} ${finish.id}`, finish.label])])];
  const errors = texts.flatMap(([where = '', text = '']) => (holdsAddress(text) ? [`${where}: an address is not allowed`] : []));
  if (!isLicence(raw.license)) errors.push('license: not a licence expression');
  errors.push(...devices.flatMap(deviceProblems));
  if (new Set(devices.map((device) => device.id)).size !== devices.length) errors.push('device ids must be unique');
  return errors.length === 0 ? { ok: true, value: { ...raw, devices } } : { ok: false, errors };
};
