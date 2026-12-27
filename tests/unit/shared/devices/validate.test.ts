import { describe, expect, it } from 'vitest';
import { devicePack, type DevicePack } from '../../../../src/shared/devices/devices';
import { validateDevicePack } from '../../../../src/shared/devices/validate';
import { deviceLimits, sparseDevice, sparseDeviceFilled } from '../../../render/device-limits';

type Mutable = Record<string, unknown>;

const phone = (): Mutable => ({
  id: 'test-phone',
  label: 'Test phone',
  kind: 'phone',
  body: { w: 1000, h: 2000, cornerRadius: 150, depth: 80 },
  screen: { x: 40, y: 40, w: 920, h: 1920, cornerRadius: 110 },
  parts: [
    { kind: 'island', x: 380, y: 80, w: 240, h: 70 },
    { kind: 'button', side: 'right', at: 500, length: 200 },
  ],
  finishes: [{ id: 'ink', label: 'Ink', colour: '#202124', material: 'matte' }],
});

const pack = (devices: unknown[] = [phone()]): Mutable => ({ id: 'com.example.phones', name: 'Example phones', version: '1.0.0', license: 'CC0-1.0', devices });

const withDevice = (change: (device: Mutable) => void): Mutable => {
  const device = phone();
  change(device);
  return pack([device]);
};

const parts = (device: Mutable): Mutable[] => device['parts'] as Mutable[];
const body = (device: Mutable): Mutable => device['body'] as Mutable;

describe('validateDevicePack', () => {
  it('accepts the bundled pack', () => {
    expect(validateDevicePack(devicePack)).toEqual({ ok: true, value: devicePack });
  });

  it('accepts a small well-formed pack', () => {
    expect(validateDevicePack(pack()).ok).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a value that is not an object', 'devices'],
    ['an extra field on the pack', { ...pack(), script: 'run()' }],
    ['an extra field on a device', withDevice((device) => (device['html'] = '<b>x</b>'))],
    ['a string in a number field', withDevice((device) => (body(device)['w'] = '1000'))],
    ['a number out of range', withDevice((device) => (body(device)['w'] = 1e9))],
    ['a colour that is not a colour', withDevice((device) => ((device['finishes'] as Mutable[])[0] = { id: 'x', label: 'X', colour: 'url(#x)', material: 'matte' }))],
    ['an unknown material', withDevice((device) => ((device['finishes'] as Mutable[])[0] = { id: 'x', label: 'X', colour: '#FFFFFF', material: 'chrome' }))],
    ['too many devices', pack(Array.from({ length: 25 }, (_, index) => ({ ...phone(), id: `phone-${String(index)}` })))],
    ['too many parts', withDevice((device) => (device['parts'] = Array.from({ length: 13 }, (_, index) => ({ kind: 'button', side: 'left', at: 200 + index * 100, length: 50 }))))],
    ['too many finishes', withDevice((device) => (device['finishes'] = Array.from({ length: 9 }, (_, index) => ({ id: `f${String(index)}`, label: 'F', colour: '#FFFFFF', material: 'matte' }))))],
    ['a part of an unknown kind', withDevice((device) => parts(device).push({ kind: 'speaker', x: 10, y: 10, w: 10, h: 10 }))],
    ['an address in a label', withDevice((device) => (device['label'] = 'https://example.com/phone'))],
    ['a bare domain in a label', withDevice((device) => (device['label'] = 'Get it at example.com'))],
    ['markup in a label', withDevice((device) => (device['label'] = '<img src=x onerror=alert(1)>'))],
    ['markup in a finish name', withDevice((device) => ((device['finishes'] as Mutable[])[0] = { id: 'x', label: '<b>Ink</b>', colour: '#FFFFFF', material: 'matte' }))],
    ['an unknown device kind', withDevice((device) => (device['kind'] = 'toaster'))],
    ['a duplicate device id', pack([phone(), phone()])],
    ['a duplicate finish id', withDevice((device) => (device['finishes'] = [{ id: 'a', label: 'A', colour: '#FFFFFF', material: 'matte' }, { id: 'a', label: 'B', colour: '#000000', material: 'glossy' }]))],
  ])('refuses %s', (_name, raw) => {
    expect(validateDevicePack(raw).ok).toBe(false);
  });

  it.each<[string, (device: Mutable) => void]>([
    ['a screen that reaches the body edge', (device) => ((device['screen'] as Mutable)['w'] = 960)],
    ['a corner radius larger than half the side', (device) => (body(device)['cornerRadius'] = 600)],
    ['an island outside the screen', (device) => (parts(device)[0] = { kind: 'island', x: 380, y: 10, w: 240, h: 70 })],
    ['a notch that does not hang from the top of the screen', (device) => (parts(device)[0] = { kind: 'notch', x: 380, y: 200, w: 240, h: 70 })],
    ['a punch-hole that is not round', (device) => (parts(device)[0] = { kind: 'punch-hole', x: 480, y: 80, w: 40, h: 60 })],
    ['a camera on the screen', (device) => (parts(device)[0] = { kind: 'camera', x: 500, y: 500, d: 20 })],
    ['a button that runs into a rounded corner', (device) => (parts(device)[1] = { kind: 'button', side: 'right', at: 1900, length: 80 })],
    ['a crown on a phone', (device) => parts(device).push({ kind: 'crown', side: 'right', at: 500, length: 100 })],
    ['a laptop base on a phone', (device) => parts(device).push({ kind: 'base', w: 1200, h: 60 })],
    ['a hinge on a phone', (device) => parts(device).push({ kind: 'hinge', at: 500 })],
    ['a body deeper than a quarter of its shorter side', (device) => (body(device)['depth'] = 251)],
    ['a body too narrow for its length', (device) => {
      device['parts'] = [];
      device['body'] = { w: 199, h: 2000, cornerRadius: 20, depth: 20 };
      device['screen'] = { x: 10, y: 10, w: 179, h: 1980, cornerRadius: 10 };
    }],
    ['bands so long that the body is lost between them', (device) => {
      device['kind'] = 'watch';
      device['parts'] = [{ kind: 'band', side: 'top', w: 500, length: 4001 }, { kind: 'band', side: 'bottom', w: 500, length: 4000 }];
    }],
    ['a base so wide that the body is lost on it', (device) => {
      device['kind'] = 'laptop';
      device['parts'] = [{ kind: 'base', w: 10001, h: 60 }];
    }],
    ['a store size whose shape the screen does not have', (device) => (device['screenshotSizes'] = [{ w: 1080, h: 1920 }])],
  ])('refuses a device with %s', (_name, change) => {
    expect(validateDevicePack(withDevice(change)).ok).toBe(false);
  });

  it.each<[string, (device: Mutable) => void]>([
    ['a body as deep as a quarter of its shorter side', (device) => (body(device)['depth'] = 250)],
    ['a body a tenth as wide as it is long', (device) => {
      device['parts'] = [];
      device['body'] = { w: 200, h: 2000, cornerRadius: 20, depth: 20 };
      device['screen'] = { x: 10, y: 10, w: 180, h: 1980, cornerRadius: 10 };
    }],
  ])('accepts a device with %s', (_name, change) => {
    expect(validateDevicePack(withDevice(change))).toMatchObject({ ok: true });
  });

  it.each(deviceLimits.map((device) => [device.id, device] as const))('accepts a device at a limit of the format: %s', (_id, device) => {
    expect(validateDevicePack(pack([device]))).toMatchObject({ ok: true });
  });

  const freeText: [string, (text: string) => Mutable][] = [
    ['pack name', (text) => ({ ...pack(), name: text })],
    ['device label', (text) => withDevice((device) => (device['label'] = text))],
    ['finish label', (text) => withDevice((device) => ((device['finishes'] as Mutable[])[0] = { id: 'x', label: text, colour: '#FFFFFF', material: 'matte' }))],
  ];
  const licence: [string, (text: string) => Mutable] = ['licence', (text) => ({ ...pack(), license: text })];

  it.each([...freeText, licence].flatMap(([field, make]) => ['163.com', 'web3.io', 'free4.app', '192.168.0.1', 'evil.example.com', 'EXAMPLE.COM'].map((text) => [text, field, make] as const)))(
    'refuses the address %s as a %s',
    (text, _field, make) => {
      expect(validateDevicePack(make(text)).ok).toBe(false);
    },
  );

  // A character that draws nothing, or a small mark on any character, leaves the address readable on screen.
  const marked = ['163.\u034Fcom', '163.\uFE0Fcom', '163.\u{E0100}com', '163.\u180Bcom', '163.\u17B4com', '163.\u0301com', '163.\u20E3com', '192\u034F.168.0.1', '192.\u0301168.0.1', 'http\u034F://localhost', 'www\u034F.x', '163.\u3164com', '163.\uFFFCcom', '192\uFFFC.168.0.1', 'http\uFFFC://localhost', 'www\uFFFC.x', '192\u0323.168.0.1', '192.1\u030168.0.1', 'http\u0323://localhost', 'www\u0323.x', 'fe80:\u0323:1'];
  it.each(freeText.flatMap(([field, make]) => marked.map((text) => [JSON.stringify(text), field, text, make] as const)))('refuses the address %s with a mark inside it as a %s', (_shown, _field, text, make) => {
    expect(validateDevicePack(make(text)).ok).toBe(false);
  });

  it.each(freeText.flatMap(([field, make]) => ['Watch \u231A\uFE0F', 'Caf\u0065\u0301 6.1', '\u0939\u093F\u0928\u094D\u0926\u0940 6.9'].map((text) => [text, field, make] as const)))('accepts %s, which holds marks and no address, as a %s', (text, _field, make) => {
    expect(validateDevicePack(make(text))).toMatchObject({ ok: true });
  });

  it.each(freeText.flatMap(([field, make]) => ['Visit web3.io today', 'Host 10.0.0.1 now', 'См. пример.рф'].map((text) => [text, field, make] as const)))(
    'refuses the address inside %s as a %s',
    (text, _field, make) => {
      expect(validateDevicePack(make(text)).ok).toBe(false);
    },
  );

  it.each(freeText.flatMap(([field, make]) => ['Phone 6.9", island', 'Frames 4.0', 'Frames 1.2.3', 'Laptop 16 by 10', 'No. 5'].map((text) => [text, field, make] as const)))('accepts %s as a %s', (text, _field, make) => {
    expect(validateDevicePack(make(text))).toMatchObject({ ok: true });
  });

  // Hindi and Thai for "phone" hold combining marks; the last two are one accented letter, composed and not.
  const ordinaryText = [
    'Laptop 16:10', 'Phone 19.5:9', 'Phone 6.9\u2033', 'Tablet 12.9\u201D', 'Jane\u2019s Frames', 'Frames \u2013 Vol. 2', 'Frames: Spring', 'Rose/Gold', 'Black #2', '100% Black', 'Phone @2x', 'Studio // Black',
    '\u092B\u093C\u094B\u0928', '\u0E42\u0E17\u0E23\u0E28\u0E31\u0E1E\u0E17\u0E4C', 'Caf\u00E9', 'Cafe\u0301',
    'U.S. Edition', 'e.g. Phone', 'Ph.D', 'rev.B', '13.3in', 'x'.repeat(60), '\u{1F4F1}'.repeat(60),
  ];
  it.each(freeText.flatMap(([field, make]) => ordinaryText.map((text) => [text, field, make] as const)))('accepts the ordinary text %s as a %s', (text, _field, make) => {
    expect(validateDevicePack(make(text))).toMatchObject({ ok: true });
  });

  const refusedText: [string, string][] = [
    ['no text', ''],
    ['more than 60 characters', 'x'.repeat(61)],
    ['an opening angle bracket', 'a < b'],
    ['a closing angle bracket', 'a > b'],
    ['a line break', 'Phone\nblack'],
    ['a control character', 'Phone\u0007'],
    ['a direction override', 'Phone \u202Eknalb'],
    ['a zero-width space', 'example.\u200Bcom'],
    ['a scheme', 'letters://x'],
    ['a scheme without its colon', 'https//x'],
    ['a scheme before a domain', 'http:example.com'],
    ['www', 'See www.x'],
    ['www in capitals', 'WWW.X'],
    ['a mail address', 'me@example'],
    ['a dotted name with a hyphen', 'my-site.example'],
    ['a dotted name in decomposed letters', 'cafe\u0301.example'],
    ['a dotted name in Hindi', '\u0909\u0926\u093E\u0939\u0930\u0923.\u092D\u093E\u0930\u0924'],
    ['a dotted name with an encoded ending', 'example.xn--p1ai'],
    ['a full-width dot', 'example\uFF0Ecom'],
    ['a one-dot leader', 'example\u2024com'],
    ['an ideographic full stop', 'example\u3002com'],
    ['a half-width ideographic full stop', 'example\uFF61com'],
    ['four numbers in full-width digits', '\uFF11\uFF10.\uFF10.\uFF10.\uFF11'],
    ['four numbers with one-dot leaders', '10\u20240\u20240\u20241'],
    ['a short numeric host address', '::1'],
    ['a shortened numeric host address', 'fe80::1'],
    ['a full numeric host address', '2001:db8:0:0:0:0:0:1'],
    ['an abbreviation of two letters joined to a name', 'St.Gallen'],
  ];
  it.each(freeText.flatMap(([field, make]) => refusedText.map(([what, text]) => [what, field, make, text] as const)))('refuses text with %s as a %s', (_what, _field, make, text) => {
    expect(validateDevicePack(make(text)).ok).toBe(false);
  });

  it('says which text holds an address', () => {
    expect(validateDevicePack({ ...pack(), name: 'web3.io' })).toEqual({ ok: false, errors: ['name: an address is not allowed'] });
  });

  it.each(['CC0-1.0', 'MIT', 'GPL-3.0-or-later', 'PolyForm-Perimeter-1.0.0', 'LPPL-1.3c', 'LicenseRef-Proprietary', 'GPL-2.0+', 'MIT OR Apache-2.0', '(MIT AND CC0-1.0)', 'GPL-2.0-only WITH Classpath-exception-2.0', '(MIT OR (Apache-2.0 AND CC0-1.0)) AND ISC'])(
    'accepts the licence %s',
    (license) => {
      expect(validateDevicePack({ ...pack(), license })).toMatchObject({ ok: true });
    },
  );

  it.each(['', ' ', 'MIT OR', 'OR MIT', 'MIT ISC', 'MIT OR AND ISC', '(MIT', 'MIT)', ')MIT(', '()', '(MIT)(ISC)', 'MIT/ISC', 'MIT\nOR ISC', 'M+IT', '<b>MIT</b>', 'MIT OR evil.example.com', 'LicenseRef-evil.example.com', '10.0.0.1', 'https://example.com', 'x'.repeat(201)])(
    'refuses the licence %j',
    (license) => {
      expect(validateDevicePack({ ...pack(), license }).ok).toBe(false);
    },
  );

  it.each(['0.0.0', '1.0.0', '10.20.30', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-0.3.7', '1.0.0-x-y-z.92', '1.0.0+20130313144700', '1.0.0-beta+exp.sha.5114f85', '1.0.0-01a'])('accepts the version %s', (version) => {
    expect(validateDevicePack({ ...pack(), version })).toMatchObject({ ok: true });
  });

  it.each(['', '1', '1.0', '1.0.0.0', 'v1.0.0', '01.0.0', '1.0.0-', '1.0.0-01', '1.0.0-a..b', '1.0.0+', '1.0.0+a+b', '1.0.0-a_b', '1.0.0 ', '1.0.0\n', `1.0.0-${'a'.repeat(100)}`])('refuses the version %j', (version) => {
    expect(validateDevicePack({ ...pack(), version }).ok).toBe(false);
  });

  it.each(['mypack', 'com.example.phones', 'my-pack', '3d', 'a', 'a'.repeat(96)])('accepts the pack id %s', (id) => {
    expect(validateDevicePack({ ...pack(), id })).toMatchObject({ ok: true });
  });

  it.each(['', '.hidden', '-pack', 'com.Example.x', '../up', 'a/b', 'a b', 'a_b', 'a'.repeat(97)])('refuses the pack id %j', (id) => {
    expect(validateDevicePack({ ...pack(), id }).ok).toBe(false);
  });

  it.each(['Phone', 'phone_1', 'com.phone', '-phone'])('refuses the device id and the finish id %s', (id) => {
    expect(validateDevicePack(withDevice((device) => (device['id'] = id))).ok).toBe(false);
    expect(validateDevicePack(withDevice((device) => ((device['finishes'] as Mutable[])[0] = { id, colour: '#FFFFFF' }))).ok).toBe(false);
  });

  const only = (changes: Mutable = {}): Mutable => ({ ...sparseDevice, ...changes });

  it('fills in everything a device may leave out', () => {
    expect(validateDevicePack(pack([only()]))).toEqual({ ok: true, value: pack([sparseDeviceFilled]) });
  });

  it('fills in the label and the material of a finish', () => {
    expect(validateDevicePack(pack([only({ finishes: [{ id: 'ink-blue', colour: '#202144' }] })]))).toMatchObject({ value: { devices: [{ finishes: [{ id: 'ink-blue', label: 'ink-blue', colour: '#202144', material: 'matte' }] }] } });
  });

  it('gives a device with an empty list of finishes the default one', () => {
    expect(validateDevicePack(pack([only({ finishes: [] })]))).toMatchObject({ value: { devices: [{ finishes: [{ id: 'graphite' }] }] } });
  });

  it('leaves the pack it was given as it was', () => {
    const raw = pack([only()]);
    validateDevicePack(raw);
    expect(raw).toEqual(pack([only()]));
  });

  it.each([[50, 50], [20000, 20000], [2000, 20000]])('gives a body of %d by %d a depth that the depth rule allows', (w, h) => {
    expect(validateDevicePack(pack([only({ body: { w, h }, screen: { x: 1, y: 1, w: w - 2, h: h - 2 } })]))).toMatchObject({ ok: true });
  });

  it.each<[string, Mutable]>([
    ['a body without a width', { body: { h: 2000 } }],
    ['a body without a height', { body: { w: 1000 } }],
    ['a screen without a place', { screen: { w: 920, h: 1920 } }],
    ['a screen without a size', { screen: { x: 40, y: 40 } }],
    ['a finish without an id', { finishes: [{ colour: '#FFFFFF' }] }],
    ['a finish without a colour', { finishes: [{ id: 'ink' }] }],
    ['an extra field on a body', { body: { w: 1000, h: 2000, url: 'x' } }],
    ['a part that a phone does not have', { parts: [{ kind: 'base', w: 1000, h: 50 }] }],
  ])('refuses %s', (_name, change) => {
    expect(validateDevicePack(pack([only(change)])).ok).toBe(false);
  });

  const crown = (at: number): Mutable => ({ kind: 'crown', side: 'right', at, length: 100 });
  const band = (side: string): Mutable => ({ kind: 'band', side, w: 500, length: 300 });
  it.each<[string, string, Mutable[]]>([
    ['base', 'laptop', [{ kind: 'base', w: 1000, h: 50 }, { kind: 'base', w: 1200, h: 50 }]],
    ['band on one side', 'watch', [band('top'), band('bottom'), band('top')]],
    ['hinge on an edge', 'foldable', [{ kind: 'hinge', at: 500 }, { kind: 'hinge', at: 0 }, { kind: 'hinge', at: 1000 }]],
  ])('refuses one more %s than a device can show', (_name, kind, all) => {
    expect(validateDevicePack(pack([only({ kind, parts: all.slice(0, -1) })]))).toMatchObject({ ok: true });
    expect(validateDevicePack(pack([only({ kind, parts: all })])).ok).toBe(false);
  });

  // The drawing shows every one of these, as a phone that folds twice needs.
  it.each<[string, string, Mutable[]]>([
    ['hinges', 'foldable', [{ kind: 'hinge', at: 300 }, { kind: 'hinge', at: 700 }]],
    ['notches', 'phone', [{ kind: 'notch', x: 100, y: 40, w: 100, h: 50 }, { kind: 'notch', x: 500, y: 40, w: 100, h: 50 }]],
    ['islands', 'phone', [{ kind: 'island', x: 100, y: 80, w: 100, h: 50 }, { kind: 'island', x: 500, y: 80, w: 100, h: 50 }]],
    ['crowns', 'watch', [200, 400, 600, 800, 1000].map(crown)],
  ])('accepts several %s on one device', (_name, kind, all) => {
    expect(validateDevicePack(pack([only({ kind, parts: all })]))).toMatchObject({ ok: true });
  });

  it('names the device and the rule a refused pack breaks', () => {
    const result = validateDevicePack(withDevice((device) => (parts(device)[0] = { kind: 'island', x: 380, y: 10, w: 240, h: 70 })));
    expect(result).toEqual({ ok: false, errors: [expect.stringContaining('test-phone') as unknown as string] });
  });

  it('returns the pack typed when it passes', () => {
    const result = validateDevicePack(pack());
    const value: DevicePack | undefined = result.ok ? result.value : undefined;
    expect(value?.devices[0]?.id).toBe('test-phone');
  });
});
