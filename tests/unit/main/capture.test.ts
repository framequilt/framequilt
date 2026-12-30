import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture, findAdb, isProgram, run, type CaptureSystem, type ToolRun } from '../../../src/main/capture';
import { assetLimits } from '../../../src/shared/image-bytes';

const png = new Uint8Array(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
const text = (output: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(output));
const worked = (output: Uint8Array<ArrayBuffer>): ToolRun => ({ end: 'done', output, errors: '' });
const failed = (errors: string): ToolRun => ({ end: 'failed', output: new Uint8Array(), errors });
const booted = (...states: string[]): ToolRun =>
  worked(text(JSON.stringify({ devices: { 'iOS-26-5': states.map((state) => ({ name: 'Phone', state })), 'watchOS-26-5': [] } })));

type Call = { path: string; args: readonly string[]; env: NodeJS.ProcessEnv; limitMs: number; cwd?: string | undefined };

// The screenshot command writes its picture to the file it is given, and prints none, whatever that file is called.
const writesFile = (args: readonly string[]): boolean => args.includes('screenshot');

/** A system whose tools give these runs in order, and the calls it saw. */
const fakeSystem = (runs: ToolRun[], more: Partial<CaptureSystem> = {}) => {
  const calls: Call[] = [];
  const system: CaptureSystem = {
    platform: 'darwin',
    env: { HOME: '/home/pat', TMPDIR: '/tmp/pat', ANDROID_SERIAL: 'other', ADB_SERVER_SOCKET: 'tcp:far.example:5037', PATH: '/bin' },
    findAdb: () => Promise.resolve('/sdk/platform-tools/adb'),
    run: (path, args, env, limitMs, cwd) => {
      calls.push({ path, args, env, limitMs, cwd });
      const next = runs.shift();
      if (!next) return Promise.reject(new Error('one run too many'));
      if (!writesFile(args) || next.end !== 'done') return Promise.resolve(next);
      writeFileSync(resolve(cwd ?? '.', args.at(-1) ?? ''), next.output);
      return Promise.resolve({ ...next, output: new Uint8Array() });
    },
    ...more,
  };
  return { system, calls };
};

describe('capture from the Simulator', () => {
  let temp = '';
  beforeEach(() => {
    // native: Windows can give the temp folder a short name, which only the native call writes out in full, as the app does.
    temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'framequilt-capture-test-')));
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temp);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    const left = readdirSync(temp);
    rmSync(temp, { recursive: true, force: true });
    // No outcome leaves a picture of the screen behind.
    expect(left).toEqual([]);
  });

  // A system with one booted simulator whose screenshot command does this with the file it is given.
  const taking = (take: (file: string) => void) => {
    const { run: list } = fakeSystem([booted('Booted')]).system;
    return fakeSystem([], {
      run: (...call) => {
        if (!writesFile(call[1])) return list(...call);
        take(call[1].at(-1) ?? '');
        return Promise.resolve(worked(new Uint8Array()));
      },
    }).system;
  };

  it('asks which simulators are booted, then takes the picture of the one, with fixed arguments and an empty environment', async () => {
    const { system, calls } = fakeSystem([booted('Booted'), worked(png)]);
    expect(await capture('simulator', system)).toEqual({ png });
    expect(calls.map(({ path, args, env }) => ({ path, args, env }))).toEqual([
      { path: '/usr/bin/xcrun', args: ['simctl', 'list', '-j', 'devices', 'booted'], env: {} },
      { path: '/usr/bin/xcrun', args: ['simctl', 'io', 'booted', 'screenshot', '--type=png', expect.any(String)], env: {} },
    ]);
    const file = calls[1]?.args.at(-1) ?? '';
    expect(dirname(dirname(file))).toBe(temp);
    expect(basename(file)).toBe('picture.png');
    // Some versions of the tool write into the folder they are started in.
    expect(calls[1]?.cwd).toBe(dirname(file));
    for (const { limitMs } of calls) {
      expect(limitMs).toBeGreaterThan(0);
      expect(limitMs).toBeLessThanOrEqual(10_000);
    }
  });

  it.each([
    ['no simulator is booted', [booted()], 'no-device'],
    ['the only simulator listed is still shut down', [booted('Shutdown')], 'no-device'],
    ['the simulator is closed before the picture', [booted('Booted'), failed('No devices are booted.')], 'no-device'],
    ['several simulators are booted', [booted('Booted', 'Booted')], 'several-devices'],
    ['only the command line tools are installed', [failed('xcrun: error: unable to find utility "simctl", not a developer tool or in PATH')], 'no-tool'],
    ['the developer folder is gone', [failed('xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools)')], 'no-tool'],
    ['no developer tools are installed', [failed('xcode-select: note: No developer tools were found, requesting install.')], 'no-tool'],
    ['the program is not there', [{ ...failed(''), end: 'missing' }], 'no-tool'],
    ['the list is too slow', [{ ...failed(''), end: 'late' }], 'too-slow'],
    ['the picture is too slow', [booted('Booted'), { ...failed(''), end: 'late' }], 'too-slow'],
    ['the list cannot be read', [worked(text('not JSON'))], 'failed'],
    ['the list has another form', [worked(text('{"devices":null}'))], 'failed'],
    ['the tool fails for another reason', [booted('Booted'), failed('/Users/pat/secret')], 'failed'],
    ['the output is no PNG', [booted('Booted'), worked(text('GIF89a'))], 'failed'],
    ['there is no output', [booted('Booted'), worked(new Uint8Array())], 'failed'],
  ] satisfies [string, ToolRun[], string][])('refuses when %s', async (_name, runs, refused) => {
    expect(await capture('simulator', fakeSystem(runs).system)).toEqual({ refused });
  });

  it('takes the picture that a real program writes, within the options that the system takes', async () => {
    const list = `process.stdout.write('{"devices":{"iOS":[{"state":"Booted"}]}}')`;
    const take = `require("node:fs").writeFileSync(process.argv.at(-1), Buffer.from("${Buffer.from(png).toString('hex')}", "hex"))`;
    const { system } = fakeSystem([], {
      run: (_path, args, env, limitMs, cwd) => run(process.execPath, ['-e', writesFile(args) ? take : list, '--', ...args], env, limitMs, cwd),
    });
    expect(await capture('simulator', system)).toEqual({ png });
  });

  it('keeps the picture in a folder that only the user can open', async () => {
    let mode = 0;
    await capture('simulator', taking((file) => {
      mode = statSync(dirname(file)).mode & 0o777;
    }));
    // Windows keeps no such modes; its temporary folder belongs to the user.
    if (process.platform !== 'win32') expect(mode).toBe(0o700);
  });

  it.each([
    ['takes', 0, 'taken'],
    ['refuses', 1, 'failed'],
  ])('%s a picture %d bytes over the file size cap', async (_name, over, expected) => {
    const result = await capture('simulator', taking((file) => {
      writeFileSync(file, png);
      truncateSync(file, assetLimits.fileBytes + over);
    }));
    expect('refused' in result ? result.refused : result.png.length === assetLimits.fileBytes && 'taken').toBe(expected);
  });

  it.each([
    ['nothing', () => undefined],
    ['a folder', (file: string) => { mkdirSync(file); }],
    // Windows lets only some users make a link to a file.
    ...(process.platform === 'win32' ? [] : [['a link to a picture', (file: string) => {
      const real = join(dirname(file), 'real.png');
      writeFileSync(real, png);
      symlinkSync(real, file);
    }] as const]),
  ] as [string, (file: string) => void][])('refuses when the tool leaves %s in the place of the picture', async (_name, take) => {
    expect(await capture('simulator', taking(take))).toEqual({ refused: 'failed' });
  });

  it('removes the folder when a run cannot be started', async () => {
    const system = taking(() => {
      throw new Error('spawn EMFILE');
    });
    await expect(capture('simulator', system)).rejects.toThrow('EMFILE');
  });

  it('removes the folder when the app quits during a capture', async () => {
    const before = process.listeners('exit');
    let quitting: string[] = [];
    await capture('simulator', taking((file) => {
      writeFileSync(file, png);
      for (const listener of process.listeners('exit')) if (!before.includes(listener)) listener.call(process, 0);
      quitting = readdirSync(temp);
    }));
    expect(quitting).toEqual([]);
    expect(process.listeners('exit')).toEqual(before);
  });

  it('runs nothing on a system without a Simulator', async () => {
    const { system, calls } = fakeSystem([], { platform: 'linux' });
    expect(await capture('simulator', system)).toEqual({ refused: 'no-tool' });
    expect(calls).toEqual([]);
  });
});

describe('capture from an Android device', () => {
  it('runs the tool that was found with fixed arguments and only the home and temporary folders of the environment', async () => {
    const { system, calls } = fakeSystem([worked(png)], { platform: 'linux' });
    expect(await capture('android', system)).toEqual({ png });
    expect(calls).toEqual([{ path: '/sdk/platform-tools/adb', args: ['exec-out', 'screencap', '-p'], env: { HOME: '/home/pat', TMPDIR: '/tmp/pat' }, limitMs: 10_000 }]);
  });

  it('runs nothing when the tool is not found', async () => {
    const { system, calls } = fakeSystem([], { findAdb: () => Promise.resolve(null) });
    expect(await capture('android', system)).toEqual({ refused: 'no-tool' });
    expect(calls).toEqual([]);
  });

  it.each([
    ['no device is connected', failed('adb: no devices/emulators found'), 'no-device'],
    ['the device is offline', failed('error: device offline'), 'no-device'],
    ['the device still connects', failed('error: device still connecting'), 'no-device'],
    ['several devices are connected', failed('error: more than one device/emulator'), 'several-devices'],
    ['the device has not allowed this computer', failed("error: device unauthorized.\nThis adb server's $ADB_VENDOR_KEYS is not set"), 'not-allowed'],
    ['the device still asks its user', failed('* daemon started successfully\nerror: device still authorizing'), 'not-allowed'],
    ['the tool vanished after it was found', { ...failed(''), end: 'missing' }, 'no-tool'],
    ['the device does not answer', { ...failed(''), end: 'late' }, 'too-slow'],
    ['the tool fails for another reason', failed('error: closed'), 'failed'],
    ['the output is no PNG', worked(text('screencap: not found')), 'failed'],
  ] satisfies [string, ToolRun, string][])('refuses when %s', async (_name, result, refused) => {
    expect(await capture('android', fakeSystem([result]).system)).toEqual({ refused });
  });

  it('refuses a picture over the file size cap', async () => {
    const large = new Uint8Array(assetLimits.fileBytes + 1);
    large.set(png);
    const result = await capture('android', fakeSystem([worked(large)]).system);
    expect('refused' in result && result.refused).toBe('failed');
  });

  describe('from a device that prints a warning before the picture', () => {
    const signatureBytes = 8;
    const after = (before: number): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.concat([Buffer.alloc(before, 'w'), png]));

    it.each([
      ['a warning', text('[Warning] Multiple displays were found, but no display id was specified!\n').length],
      ['a warning that leaves the signature last in the first 4096 bytes', 4096 - signatureBytes],
    ])('drops %s', async (_name, before) => {
      const result = await capture('android', fakeSystem([worked(after(before))]).system);
      expect(result).toEqual({ png });
      // The page gets the whole memory behind the bytes.
      expect('png' in result && result.png.buffer.byteLength).toBe(png.length);
    });

    it.each([
      ['a warning and no picture', text('[Warning] Multiple displays were found')],
      ['a picture that starts past the first 4096 bytes', after(4096)],
      ['a picture whose signature ends past the first 4096 bytes', after(4096 - signatureBytes + 1)],
      ['a warning and half a signature', new Uint8Array(Buffer.concat([Buffer.from('warning'), png.subarray(0, 4)]))],
    ])('refuses %s', async (_name, output) => {
      expect(await capture('android', fakeSystem([worked(output)]).system)).toEqual({ refused: 'failed' });
    });

    it('counts the warning towards the file size cap', async () => {
      const large = new Uint8Array(assetLimits.fileBytes + 1);
      large.set(after(20));
      const result = await capture('android', fakeSystem([worked(large)]).system);
      expect('refused' in result && result.refused).toBe('failed');
    });
  });

  it('runs the tool also where the system has no HOME and no TMPDIR', async () => {
    const { system } = fakeSystem([], {
      env: {},
      run: (_path, _args, env, limitMs) => run(process.execPath, ['-e', `process.stdout.write(${JSON.stringify(Buffer.from(png).toString('latin1'))}, 'latin1')`], env, limitMs),
    });
    expect(await capture('android', system)).toEqual({ png });
  });

  it('gives a second request while one runs the picture of the first, and runs the tool again afterwards', async () => {
    const { system, calls } = fakeSystem([worked(png), worked(png)]);
    expect(await Promise.all([capture('android', system), capture('android', system)])).toEqual([{ png }, { png }]);
    expect(calls).toHaveLength(1);
    await capture('android', system);
    expect(calls).toHaveLength(2);
  });
});

describe('run', () => {
  const node = (script: string, more: string[] = [], limitMs = 10_000) => run(process.execPath, ['-e', script, ...more], {}, limitMs);

  it('gives the bytes of the output as they are', async () => {
    const { end, output } = await node('process.stdout.write(Buffer.from([0, 255, 13, 10, 128]))');
    expect(end).toBe('done');
    expect(output).toEqual(new Uint8Array([0, 255, 13, 10, 128]));
    // A view into a shared pool would hand the page its neighbours.
    expect(output.buffer.byteLength).toBe(5);
  });

  it('gives each argument to the tool as it is, with no shell between', async () => {
    const odd = ['$HOME', '; echo no', '`id`', '%PATH%', '*'];
    const { output } = await node('process.stdout.write(JSON.stringify(process.argv.slice(1)))', odd);
    expect(JSON.parse(Buffer.from(output).toString())).toEqual(odd);
  });

  it('gives the tool nothing of the environment of the app', async () => {
    vi.stubEnv('FRAMEQUILT_TEST_SECRET', 'secret');
    const { output } = await node('process.stdout.write(JSON.stringify(Object.keys(process.env)))');
    vi.unstubAllEnvs();
    expect(JSON.parse(Buffer.from(output).toString())).not.toContain('FRAMEQUILT_TEST_SECRET');
  });

  it('gives the error text of a tool that fails', async () => {
    expect(await node('process.stderr.write("no devices"); process.exitCode = 1')).toMatchObject({ end: 'failed', errors: 'no devices' });
  });

  it('says that a program is missing', async () => {
    expect(await run(join(tmpdir(), 'framequilt-no-such-tool'), [], {}, 10_000)).toMatchObject({ end: 'missing' });
  });

  it('ends a tool that hangs at the time limit, also one that ignores a request to end', async () => {
    expect(await node('process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)', [], 300)).toMatchObject({ end: 'late' });
  });

  it('takes an output of the file size cap, and ends a tool that prints one byte more', async () => {
    const print = (bytes: number) => node(`process.stdout.write(Buffer.alloc(${String(bytes)}))`);
    const whole = await print(assetLimits.fileBytes);
    expect([whole.end, whole.output.length]).toEqual(['done', assetLimits.fileBytes]);
    expect(await print(assetLimits.fileBytes + 1)).toMatchObject({ end: 'failed' });
  });

  it('starts the tool in the folder it is given', async () => {
    const folder = realpathSync(tmpdir());
    const { output } = await run(process.execPath, ['-e', 'process.stdout.write(process.cwd())'], {}, 10_000, folder);
    expect(realpathSync(Buffer.from(output).toString())).toBe(folder);
  });
});

describe('findAdb', () => {
  let folder = '';
  beforeEach(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'framequilt-adb-test-')));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  const name = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const file = (...parts: string[]): string => {
    const path = join(folder, ...parts);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '', { mode: 0o755 });
    return path;
  };
  // Folders outside the test's own are looked for in `root`, so what this computer has installed changes nothing.
  const find = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, home = folder) =>
    findAdb(env, platform, home, (path) => isProgram(path.startsWith(folder) ? path : join(folder, 'root', path)));
  const defaults = process.platform === 'win32' ? ['Android', 'Sdk'] : process.platform === 'darwin' ? ['Library', 'Android', 'sdk'] : ['Android', 'Sdk'];

  it('looks in ANDROID_HOME, ANDROID_SDK_ROOT, the default folder and then PATH, in that order', async () => {
    const env = { ANDROID_HOME: join(folder, 'home'), ANDROID_SDK_ROOT: join(folder, 'sdk-root'), LOCALAPPDATA: folder, PATH: [join(folder, 'one'), join(folder, 'two')].join(delimiter) };
    const places = [file('home', 'platform-tools', name), file('sdk-root', 'platform-tools', name), file(...defaults, 'platform-tools', name), file('one', name), file('two', name)];
    for (const place of places) {
      expect(await find(env)).toBe(place);
      rmSync(place);
    }
    expect(await find(env)).toBeNull();
  });

  it.each([
    ['darwin', ['Library', 'Android', 'sdk'], 'adb'],
    ['linux', ['Android', 'Sdk'], 'adb'],
    ['win32', ['Local', 'Android', 'Sdk'], 'adb.exe'],
  ] as const)('knows the default folder on %s', async (platform, sdk, program) => {
    const place = file(...sdk, 'platform-tools', program);
    expect(await find({ LOCALAPPDATA: join(folder, 'Local') }, platform)).toBe(place);
  });

  it('looks in the two Homebrew folders on macOS, after the SDK and before PATH, and skips a folder there', async () => {
    const env = { ANDROID_HOME: join(folder, 'home'), PATH: join(folder, 'bin') };
    const inPath = file('bin', 'adb');
    const silicon = file('root', 'opt', 'homebrew', 'bin', 'adb');
    const intel = file('root', 'usr', 'local', 'bin', 'adb');
    const sdk = file('Library', 'Android', 'sdk', 'platform-tools', 'adb');
    expect(await find(env, 'darwin')).toBe(sdk);
    rmSync(sdk);
    expect(await find(env, 'darwin')).toBe(join('/opt/homebrew/bin', 'adb'));
    expect(await find(env, 'linux')).toBe(inPath);
    rmSync(silicon);
    mkdirSync(silicon);
    expect(await find(env, 'darwin')).toBe(join('/usr/local/bin', 'adb'));
    rmSync(intel);
    mkdirSync(intel);
    expect(await find(env, 'darwin')).toBe(inPath);
  });

  it('skips a folder of that name and a link to a folder, and follows a link to a file', async () => {
    mkdirSync(join(folder, 'home', 'platform-tools', name), { recursive: true });
    mkdirSync(join(folder, 'sdk-root', 'platform-tools'), { recursive: true });
    symlinkSync(join(folder, 'home'), join(folder, 'sdk-root', 'platform-tools', name), 'junction');
    const env = { ANDROID_HOME: join(folder, 'home'), ANDROID_SDK_ROOT: join(folder, 'sdk-root'), PATH: join(folder, 'bin') };
    expect(await find(env)).toBeNull();
    const real = file('cellar', name);
    // Windows lets only some users make a link to a file.
    if (process.platform === 'win32') return;
    mkdirSync(join(folder, 'bin'));
    symlinkSync(real, join(folder, 'bin', name));
    expect(await find(env)).toBe(join(folder, 'bin', name));
  });

  it('goes on after a file that may not be run, and finds nothing when there is no other', async () => {
    // Windows has no such mode.
    if (process.platform === 'win32') return;
    const env = { ANDROID_HOME: join(folder, 'home'), PATH: join(folder, 'bin') };
    chmodSync(file('home', 'platform-tools', name), 0o644);
    const next = file('bin', name);
    expect(await find(env)).toBe(next);
    chmodSync(next, 0o644);
    expect(await find(env)).toBeNull();
  });

  it('takes no place that is not absolute, as it would depend on where the app was started', async () => {
    file('platform-tools', name);
    const sdk = relative(process.cwd(), folder);
    // Windows has no relative path to another drive.
    if (isAbsolute(sdk)) return;
    expect(await find({ ANDROID_HOME: sdk, ANDROID_SDK_ROOT: '', PATH: ['', join(sdk, 'platform-tools')].join(delimiter) }, process.platform, join(folder, 'nobody'))).toBeNull();
  });
});
