import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, test, type ElectronApplication, type JSHandle, type Page, type TestInfo } from '@playwright/test';
import type { AssetStore } from '../../src/renderer/asset-store';
import type { EditorStore } from '../../src/renderer/state/store';
import type { FramequiltApi } from '../../src/shared/ipc';
import type { FilesWindow } from './images';

export const root = join(import.meta.dirname, '../..');

export type Launched = { app: ElectronApplication; page: Page; userData: string };

// The page sees the preload API as a global; tests cast to this inside page.evaluate.
export type Bridge = { framequilt: FramequiltApi };

/**
 * `preload` is a main-process module loaded before the app's main script; `env` is added to the inherited environment.
 * `systemClipboard` leaves the clipboard keys and the Edit menu on the real system clipboard instead of the stand-in below.
 */
export type LaunchOptions = { preload?: string; env?: Record<string, string>; systemClipboard?: boolean };

type ClipboardCommand = 'copy' | 'cut' | 'paste';

// Runs in the page, so it must not use anything from this module. Text copied in a field is kept here; the paste key and
// the Edit menu's Paste send the focused element a paste event that carries only that text, and no picture.
const clipboardStandIn = (): void => {
  const page = window as unknown as { testClipboard?: Record<ClipboardCommand, () => void> };
  if (page.testClipboard) return;
  const textTypes = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);
  const field = (): HTMLElement | null => {
    const node = document.activeElement;
    if (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && textTypes.has(node.type))) return node;
    return node instanceof HTMLElement && node.isContentEditable ? node : null;
  };
  const selected = (node: HTMLElement): string =>
    node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
      ? node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0)
      : (document.getSelection()?.toString() ?? '');
  let text = '';
  const copy = (): void => {
    const node = field();
    if (node) text = selected(node);
  };
  const cut = (): void => {
    const node = field();
    if (!node) return;
    text = selected(node);
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    document.execCommand('delete');
  };
  const paste = (): void => {
    const data = new DataTransfer();
    if (text) data.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
    const untouched = (document.activeElement ?? document.body).dispatchEvent(event);
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    if (untouched && text && field()) document.execCommand('insertText', false, text);
  };
  page.testClipboard = { copy, cut, paste };
  const mac = navigator.userAgent.includes('Macintosh');
  // Capture phase, ahead of the app's own key handler; a key marked handled never reaches the native clipboard commands.
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(mac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const command = key === 'v' ? paste : !field() ? undefined : key === 'c' ? copy : key === 'x' ? cut : undefined;
      if (!command) return;
      event.preventDefault();
      command();
    },
    true,
  );
};

const profilePrefix = 'framequilt-e2e-';

// Waits for the first view and puts the clipboard stand-in into it.
const openPage = async (app: ElectronApplication, systemClipboard: boolean): Promise<Page> => {
  const page = await app.firstWindow();
  // A test starts once the first view is drawn, so what it measures never includes the app's own first render.
  await page.locator('#root > *').first().waitFor();
  // The canvas takes its size in a frame, and a loaded virtual display can hold the first frames back for seconds.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (!systemClipboard) {
    await page.addInitScript(clipboardStandIn);
    await page.evaluate(clipboardStandIn);
    await app.evaluate(({ BrowserWindow }) => {
      for (const { webContents } of BrowserWindow.getAllWindows()) {
        for (const command of ['copy', 'cut', 'paste'] as const) {
          webContents[command] = () => {
            void webContents.executeJavaScript(`window.testClipboard?.${command}()`);
          };
        }
      }
    });
  }
  return page;
};

/**
 * Pass userData to relaunch against the same profile. A start that fails leaves no process, and no profile unless it was passed in;
 * its error carries the state of the app, or what the app printed when it failed before Playwright could connect.
 */
export const launch = async (extraArgs: string[] = [], userData?: string, options: LaunchOptions = {}): Promise<Launched> => {
  // realpath because the macOS temp dir sits behind the /var -> /private/var symlink.
  const dir = userData ?? (await realpath(await mkdtemp(join(tmpdir(), profilePrefix))));
  // Electron reads -r before the app path, like Node's --require.
  const preload = ['-r', join(import.meta.dirname, 'quit-recorder.js'), ...(options.preload === undefined ? [] : ['-r', options.preload])];
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  const start = (): Promise<ElectronApplication> =>
    electron.launch({
      args: [...preload, root, `--user-data-dir=${dir}`, ...extraArgs],
      chromiumSandbox: true,
      // Playwright documents this as its default but waits 180 s, past the limit of a test, which then fails without the app's output.
      timeout: 30_000,
      ...(options.env === undefined ? {} : { env: { ...(process.env as Record<string, string>), ...options.env } }),
    });
  // Under load the virtual display on Linux refuses a connection now and then, and the app exits before it has a window.
  const refused = (error: unknown): boolean => process.platform === 'linux' && error instanceof Error && error.message.includes('Process failed to launch');
  let app: ElectronApplication | undefined;
  try {
    app = await start().catch((error: unknown) => {
      if (!refused(error)) throw error;
      return start().catch((again: unknown) => {
        if (!refused(again)) throw again;
        return start();
      });
    });
    record(app);
    return { app, page: await openPage(app, options.systemClipboard === true), userData: dir };
  } catch (error) {
    const report = app && (await stopFailed(app, dir));
    // A profile that cannot be removed must not replace the reason of the failure.
    if (userData === undefined) await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    throw report === undefined ? error : new Error(`${String(error)}\n${report}`, { cause: error });
  }
};

// When the app was started, and each line its main process printed with the time it arrived.
const outputs = new WeakMap<object, { launched: number; lines: { at: number; line: string }[] }>();

const record = (app: ElectronApplication): void => {
  const lines: { at: number; line: string }[] = [];
  outputs.set(app, { launched: Date.now(), lines });
  const child = app.process();
  // Playwright's own call throws once the app has ended, which would hide why it ended.
  app.process = () => child;
  for (const [name, stream] of [['out', child.stdout], ['err', child.stderr]] as const) {
    stream?.on('data', (chunk: Buffer) => {
      const at = Date.now();
      for (const line of chunk.toString().split('\n')) if (line.trim()) lines.push({ at, line: `[${name}] ${line}` });
    });
  }
  child.once('exit', (code, signal) => {
    lines.push({ at: Date.now(), line: `[exit] code ${String(code)}, signal ${String(signal)}` });
  });
};

const within = <T>(promise: Promise<T>, ms: number): Promise<T | 'late'> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(resolve, ms, 'late');
  });
  return Promise.race([promise, late]).finally(() => {
    clearTimeout(timer);
  });
};

type Row = { pid: number; ppid: number; pgid: number; uid: number; state: string; age: string; cpu: string; args: string; text: string };

const psLimitMs = 5000;
const psNote = `not listed, as ps failed or took over ${String(psLimitMs)} ms`;

// Empty when ps fails or hangs: a missing list must not replace the test's own result.
const ps = (columns: string): Promise<string> =>
  promisify(execFile)('ps', ['-A', '-ww', '-o', columns], { timeout: psLimitMs, killSignal: 'SIGKILL' }).then(
    ({ stdout }) => stdout,
    () => '',
  );

const processRows = async (): Promise<Row[]> => {
  if (process.platform === 'win32') return [];
  const stdout = await ps('pid=,ppid=,pgid=,uid=,stat=,etime=,time=,args=');
  return stdout.split('\n').flatMap((line) => {
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line.trim());
    if (!match) return [];
    const [, pid, ppid, pgid, uid, state = '', age = '', cpu = '', args = ''] = match;
    return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), uid: Number(uid), state, age, cpu, args, text: line.trim() }];
  });
};


// Chromium can start Linux helpers through /proc/self/exe; on macOS they sit in the same dist folder as the main binary.
const electronDir = join(dirname(createRequire(import.meta.url).resolve('electron')), 'dist');
const isElectron = (row: Row): boolean => row.uid === process.getuid?.() && (row.args.startsWith(electronDir) || row.args.startsWith('/proc/self/exe'));

const profileOf = (row: Row): string | undefined => row.args.split(/\s+/).find((word) => word.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);

// Only the app's own binary with the profile as one whitespace-separated word, as the app passes it to its helpers; ps joins all arguments into one line.
const onProfile = (row: Row, userData: string): boolean => isElectron(row) && row.args.split(/\s+/).includes(`--user-data-dir=${userData}`);

// The main process with its descendants and its process group (orphans keep the group), and any Electron process started on this profile.
const appProcesses = (rows: Row[], pid: number, ownsGroup: boolean, userData: string): Row[] => {
  const found = new Set(ownsGroup ? [pid] : []);
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const row of rows) if (found.has(row.ppid) || (ownsGroup && row.pgid === pid) || onProfile(row, userData)) found.add(row.pid);
  }
  return rows.filter((row) => found.has(row.pid));
};


const busiestCount = 10;

/**
 * The processes of the whole machine that use the most processor time, one line each under a heading with the load average; empty on Windows.
 * Safe for a public log: it prints the system's short command name, never a path or an argument.
 */
export const busiest = async (rows?: Row[]): Promise<string[]> => {
  if (process.platform === 'win32') return [];
  const [known, stdout] = await Promise.all([rows ?? processRows(), ps('pcpu=,pid=,ppid=,etime=,time=,ucomm=')]);
  const electronKinds = new Map(known.filter(isElectron).map((row) => [row.pid, /\s--type=([a-z-]+)/.exec(row.args)?.[1] ?? 'main']));
  const lines = stdout
    .split('\n')
    .flatMap((line) => {
      const match = /^([\d.,]+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line.trim());
      if (!match) return [];
      const [, percent = '', pid = '', ppid = '', age = '', cpu = '', name = ''] = match;
      // Some locales print a decimal comma.
      const share = percent.replace(',', '.');
      const kind = electronKinds.get(Number(pid));
      // On Linux a process can name itself, also after a path.
      const shown = name.replace(/\/.*/, '');
      return [{ share: Number(share), text: `  ${share} ${pid} ${ppid} ${age} ${cpu} ${shown}${kind === undefined ? '' : ` (${kind})`}` }];
    })
    .sort((a, b) => b.share - a.share)
    .slice(0, busiestCount)
    .map(({ text }) => text);
  // ps on Linux divides by the whole life of the process, so an old process that became busy shows a low share there.
  const span = process.platform === 'darwin' ? 'over the last minute at most' : 'since its start';
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  const heading = `busiest processes of the machine, load average ${load}`;
  return lines.length === 0 ? [`${heading}: ${psNote}`] : [`${heading} (processor % ${span}, pid, parent, elapsed, cpu time, command):`, ...lines];
};

const settingsFiles = async (userData: string, now: number): Promise<string[]> => {
  const names = (await readdir(userData).catch(() => [])).filter((name) => name.startsWith('settings.json'));
  return Promise.all(
    names.map((name) =>
      stat(join(userData, name)).then(
        ({ size, mtimeMs }) => `${name}: ${String(size)} bytes, written ${String(Math.round(now - mtimeMs))} ms before this report`,
        () => `${name}: gone`,
      ),
    ),
  );
};

const columns = '(pid, parent, group, user, state, elapsed, cpu time, command)';

// Reads only; `stop` signals the processes listed as this app's and, while the main process lives, its process group.
export const inspect = async (app: { process: () => Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'> }, userData: string, heading: string) => {
  const now = Date.now();
  const child = app.process();
  const pid = child.pid ?? 0;
  const exited = child.exitCode !== null || child.signalCode !== null;
  const rows = await processRows();
  // No new process gets the number while a group of that number lives, so the group is the app's unless a process holds the number again.
  const ownsGroup = pid > 0 && !(exited && rows.some((row) => row.pid === pid));
  const own = appProcesses(rows, pid, ownsGroup, userData);
  const unlisted = process.platform === 'win32' ? ['  not listed on Windows'] : rows.length === 0 ? [`  ${psNote}`] : undefined;
  const suiteProfiles = join(await realpath(tmpdir()), profilePrefix);
  // Other apps' command lines stay out of the report; the kind of profile is enough to tell a leftover test app.
  const shortLine = (row: Row): string => {
    const profile = profileOf(row);
    const kind = profile === undefined ? 'no-profile' : profile.startsWith(suiteProfiles) ? 'suite-profile' : 'other-profile';
    return `  ${String(row.pid)} ${String(row.ppid)} ${String(row.pgid)} ${row.state} ${row.age} ${row.cpu} ${kind}`;
  };
  const { launched, lines } = outputs.get(app) ?? { launched: now, lines: [] };
  const report = [
    `${heading} (${String(now - launched)} ms after launch)`,
    `main process ${String(pid)}: ${exited ? `exited with code ${String(child.exitCode)}, signal ${String(child.signalCode)}` : 'alive'}`,
    `processes of this app ${columns}:`,
    ...(unlisted ?? own.map(({ text }) => `  ${text}`)),
    'other Electron processes of this user, also from earlier tests (pid, parent, group, state, elapsed, cpu time, profile):',
    ...(unlisted ?? rows.filter((row) => isElectron(row) && !own.includes(row)).map(shortLine)),
    ...(await busiest(rows)),
    'main process output, ms after launch:',
    ...lines.map(({ at, line }) => `  ${String(at - launched)} ${line}`),
    'settings files in the profile:',
    ...(await settingsFiles(userData, now)).map((line) => `  ${line}`),
  ].join('\n');
  const stop = async (): Promise<string> => {
    if (process.platform === 'win32') {
      // Helpers left alive hold the output pipes and profile files; the number is used only while the main process lives, as it may be reused.
      const tree = exited || pid === 0 ? Promise.reject(new Error('main process exited')) : promisify(execFile)('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10_000 });
      return tree.then(
        () => 'by taskkill',
        (error: unknown) => {
          child.kill();
          return `by child.kill(), as taskkill failed: ${String(error)}`;
        },
      );
    }
    // The group signal also reaches helpers started after the listing; once the main process is gone, only listed processes are signalled.
    for (const target of [...(exited || pid === 0 ? [] : [-pid]), ...own.map((row) => row.pid)]) {
      try {
        process.kill(target, 'SIGKILL');
      } catch {
        // Gone already.
      }
    }
    return 'by signals';
  };
  // An uncaught error shares the prefix but is no quit step.
  const last = lines.filter(({ line }) => /^\[out\] \[quit\] (?!uncaught )/.test(line)).at(-1)?.line.slice('[out] [quit] '.length) ?? 'none';
  return { report, stop, summary: `main process ${exited ? 'exited' : 'alive'}, ${String(own.length)} app processes, last quit step: ${last}` };
};

// An app whose page process ended still shows its error box and then ends by itself; a stop at once could come before the box.
const ownEndLimitMs = 5000;

const stopFailed = async (app: ElectronApplication, userData: string): Promise<string> => {
  const child = app.process();
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const running = (): boolean => child.exitCode === null && child.signalCode === null;
  if (running()) await within(exited, ownEndLimitMs);
  const { report, stop } = await inspect(app, userData, 'The app did not start');
  await stop();
  // The profile can go only once the app has ended.
  if (running()) await within(exited, 10_000);
  return report;
};

// The list reporter prints only the first lines of an attachment, so on CI the whole report also goes to the job log.
const attach = async (info: TestInfo, name: string, body: string): Promise<void> => {
  await info.attach(name, { body, contentType: 'text/plain' });
  if (process.env['CI']) console.log(`${name}:\n${body}`);
};

const pageLimitMs = 3000;

// Narrows down a stalled await in the page. The test pictures are kept only once all are encoded, and emptied once added.
// The browser encodes a PNG in idle time, or after 1 s without any: an encode that takes that long means that the page gets no idle time.
// A blocked main process silences the page too; the output lines above then hold its uncaught error, if there was one.
const pageState = async (page: Page): Promise<string> => {
  if (page.isClosed()) return 'page: gone';
  const ask = (work: () => string | Promise<string>, late: string): Promise<string> =>
    within(page.evaluate(work).catch((error: unknown) => `failed: ${String(error)}`), pageLimitMs).then((answer) => (answer === 'late' ? late : answer));
  const limit = `within ${String(pageLimitMs)} ms`;
  const state = await ask(() => {
    const pictures = (window as unknown as Partial<FilesWindow>).testFiles?.length ?? 'none';
    return `runs script, ${document.visibilityState}, ${String(Math.round(performance.now()))} ms since its start, test pictures kept: ${String(pictures)}`;
  }, `did not answer ${limit}`);
  if (!state.startsWith('runs script')) return `page: ${state}`;
  const encode = await ask(async () => {
    const canvas = new OffscreenCanvas(64, 64);
    canvas.getContext('2d', { willReadFrequently: true });
    const started = performance.now();
    const { size } = await canvas.convertToBlob({ type: 'image/png' });
    return `settled after ${String(Math.round(performance.now() - started))} ms, ${String(size)} bytes`;
  }, `did not settle ${limit}`);
  return `page: ${state}\nnew PNG encode: ${encode}`;
};

// Well under the test timeout, so a hung close fails with its own report instead of the bare test timeout.
export const closeLimitMs = 20_000;

/**
 * Closes the app and removes its profile. After a failed or timed-out test it first attaches the state of the app and its page.
 * A close that outlasts closeLimitMs attaches a report, stops the app's processes and throws.
 */
export const close = async ({ app, page, userData }: Launched): Promise<void> => {
  const info = test.info();
  let removing = false;
  try {
    if (info.status === 'failed' || info.status === 'timedOut') {
      const { report } = await inspect(app, userData, `The test ended as ${info.status}; the app before its close`);
      await attach(info, 'app at failure', `${report}\n${await pageState(page)}`);
    }
    const started = Date.now();
    const closing = app.close();
    if ((await within(closing, closeLimitMs)) !== 'late') return;
    const { report, stop, summary } = await inspect(app, userData, `The app did not close within ${String(closeLimitMs)} ms`);
    const reported = Date.now();
    const how = await stop();
    const stopped = Date.now();
    const closed = (await within(closing, 10_000)) !== 'late';
    const waited = Date.now();
    removing = true;
    const removal = await rm(userData, { recursive: true, force: true, maxRetries: 5 }).then(
      () => 'removed',
      (error: unknown) => `not removed: ${String(error)}`,
    );
    const steps =
      `report taken after ${String(reported - started)} ms, stop took ${String(stopped - reported)} ms, ` +
      `wait for the close took ${String(waited - stopped)} ms, removal took ${String(Date.now() - waited)} ms (${removal}); stopped ${how}`;
    await attach(info, 'close hang', `${report}\nsteps: ${steps}`);
    throw new Error(
      `The app did not close within ${String(closeLimitMs)} ms: ${summary}; ${closed ? 'closed after the stop' : 'still not closed 10 s after the stop'}; ${steps}. See the "close hang" attachment.`,
    );
  } finally {
    if (!removing) await rm(userData, { recursive: true, force: true, maxRetries: 5 });
  }
};

type EditorProps = { store: EditorStore; assets: AssetStore<ImageBitmap> };

// Test-only: the stores are props of the provider above the app; this reads them through React's internal fiber.
const providerProp = async <K extends keyof EditorProps>(page: Page, name: K): Promise<JSHandle<EditorProps[K]>> => {
  await page.locator('#root > *').first().waitFor();
  const handle = await page.evaluateHandle((prop) => {
    const node = document.getElementById('root')?.firstElementChild as (Element & Record<string, unknown>) | null;
    const key = Object.keys(node ?? {}).find((candidate) => candidate.startsWith('__reactFiber$')) ?? '';
    type Fiber = { memoizedProps?: Partial<Record<string, unknown>>; return: Fiber | null };
    let fiber = (node?.[key] ?? null) as Fiber | null;
    while (fiber && fiber.memoizedProps?.[prop] === undefined) fiber = fiber.return;
    const value = fiber?.memoizedProps?.[prop];
    if (value === undefined) throw new Error(`no ${prop}`);
    return value;
  }, name);
  return handle as JSHandle<EditorProps[K]>;
};

export const editorStore = (page: Page): Promise<JSHandle<EditorStore>> => providerProp(page, 'store');

export const assetStore = (page: Page): Promise<JSHandle<AssetStore<ImageBitmap>>> => providerProp(page, 'assets');
