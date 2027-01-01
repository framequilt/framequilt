import { loadavg } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bundledFonts } from '../../src/renderer/assets/fonts/fonts';
import { addPictures, chooseDrawnFiles, drawFiles } from './images';
import { lowestSample, perfLimit } from './limits';
import { assetStore, busiest, close, editorStore, launch, type Launched, root } from './launch';
import { settle } from './settle';
import { files, type FileWindow, keepFile, opensWindow, type Outcome } from './svg-files';

// The configuration runs this file on its own, after every other test, so no other app shares the CPU while it measures.
let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const printBusiest = async (when: string): Promise<void> => {
  const list = await busiest();
  if (list.length > 0) console.log([`${when}, main process of the tested app ${String(launched?.app.process().pid)}:`, ...list].join('\n'));
};

// Called right after a reading, while what made it slow may still run.
const explainSlow = async (what: string, reading: number, limit: number): Promise<void> => {
  if (reading >= limit) await printBusiest(`${what}, ${reading.toFixed(1)} ms is over the limit of ${limit.toFixed(1)} ms`);
};

const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const trigger = (page: Page, name: string) => inspector(page).getByRole('button', { name: new RegExp(`^${name}: `) });
const popover = (page: Page, name: string) => page.getByRole('dialog', { name });
const search = (page: Page) => popover(page, 'Font').getByRole('combobox', { name: 'Search fonts' });

const addText = async (page: Page) => {
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
};

const addRectangle = async (page: Page) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
};

test('opens the colour popover within the time limit', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const open = (): Promise<number> =>
    trigger(page, 'Fill').evaluate(async (button) => {
      const start = performance.now();
      if (button instanceof HTMLElement) button.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!document.querySelector('[role="dialog"]')) throw new Error('no popover');
      return performance.now() - start;
    });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Fill')).toBeHidden();
  };
  const times: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    times.push(
      await lowestSample(await open(), perfLimit(100, 'time'), async () => {
        await close();
        return open();
      }),
    );
    await close();
  }
  console.log(`colour popover open ms ${times.map((time) => time.toFixed(1)).join(', ')}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
  for (const time of times) expect(time).toBeLessThan(perfLimit(100, 'time'));
});

test('opens the font popover and filters on each key within the time limits, and reports memory with every row seen', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addText(page);
  const megabytes = () => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024);
  const closedMemory = await megabytes();
  const open = async (run: number, sample: number): Promise<number> => {
    const time = await trigger(page, 'Font').evaluate(async (button) => {
      const start = performance.now();
      if (button instanceof HTMLElement) button.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!document.querySelector('[role="combobox"]')) throw new Error('no popover');
      return performance.now() - start;
    });
    console.log(`font popover open ${String(run + 1)} sample ${String(sample)} ms ${time.toFixed(1)}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
    return time;
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Font')).toBeHidden();
  };
  const opens: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    if (run > 0) await close();
    let sample = 1;
    opens.push(
      await lowestSample(await open(run, sample), perfLimit(100, 'time'), async () => {
        await close();
        return open(run, (sample += 1));
      }),
    );
  }
  // Each key: the input event, React's render of the filtered list, and the layout that follows.
  const keys = await search(page).evaluate(async (node) => {
    if (!(node instanceof HTMLInputElement)) throw new Error('no search field');
    const times: number[] = [];
    const counts: number[] = [];
    for (const text of ['m', 'mo', 'mon', 'mo', 'm', '', 's', 'sa', 's', '']) {
      const start = performance.now();
      // The prototype setter, so React sees a changed value as it does for typing.
      Reflect.set(HTMLInputElement.prototype, 'value', text, node);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      void node.closest('[role="dialog"]')?.getBoundingClientRect();
      times.push(performance.now() - start);
      counts.push(node.closest('[role="dialog"]')?.querySelectorAll('[role="option"]').length ?? 0);
    }
    return { times, counts };
  });
  await popover(page, 'Font').getByRole('listbox').evaluate(async (list) => {
    for (let top = 0; top <= list.scrollHeight; top += list.clientHeight / 2) {
      // Set inside the frame callback, so this frame lays out and observes the position; set after it, the next one would replace it unseen.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      list.scrollTop = top;
    }
  });
  const loaded = () => page.evaluate(() => [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replaceAll('"', '')));
  // Names the families still missing, so a failure says which row was never seen.
  await expect.poll(async () => {
    const families = await loaded();
    return bundledFonts.map((font) => font.id).filter((id) => !families.includes(id));
  }).toEqual([]);
  const openMemory = await megabytes();
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  console.log(`font popover open ms ${opens.map((time) => time.toFixed(1)).join(', ')}; load average ${load}`);
  console.log(`font search ms per key max ${Math.max(...keys.times).toFixed(2)}, all ${keys.times.map((time) => time.toFixed(2)).join(', ')}; load average ${load}`);
  console.log(`memory MB closed ${closedMemory.toFixed(0)}, open with every row seen ${openMemory.toFixed(0)}; load average ${load}`);
  for (const time of opens) expect(time).toBeLessThan(perfLimit(100, 'time'));
  // The list had already changed when each time was taken: three families contain "mon".
  expect(keys.counts[2]).toBe(3);
  for (const time of keys.times) expect(time).toBeLessThan(perfLimit(16, 'time'));
});

test('imports ten 4K screenshots within the time limit and keeps answering clicks while it reads them', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Uploads' }).click();
  // The tab is there for the whole import; the search box comes only with the first image, which can be at the end.
  const target = page.getByRole('tab', { name: 'Uploads' });
  // From the moment a real click reaches the page to the frame after its handler ran: the wait a person feels.
  await page.evaluate(() => {
    const delays: number[] = [];
    Object.assign(window, { clickDelays: delays });
    document.addEventListener(
      'click',
      (event) => {
        requestAnimationFrame(() => delays.push(performance.now() - event.timeStamp));
      },
      { capture: true },
    );
  });
  const imports: number[] = [];
  const clicks: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    await drawFiles(
      page,
      Array.from({ length: 10 }, (_, index) => ({ name: `run ${String(run)} screen ${String(index + 1)}.png`, width: 2160, height: 3840, colour: `hsl(${String(run * 120 + index * 11)}, 70%, 50%)`, detail: 400 })),
    );
    await page.evaluate(() => {
      (window as unknown as { clickDelays: number[] }).clickDelays.length = 0;
    });
    const started = Date.now();
    await chooseDrawnFiles(page, 'import-screenshots');
    const reading = page.getByRole('progressbar', { name: 'Adding images' });
    await expect(reading).toBeVisible();
    // The first click follows the sight of the bar at once: on a slow runner the import can end before a second look at the bar.
    do await target.click();
    while (await reading.isVisible());
    await expect(page.getByTestId('announcement')).toHaveText('10 screenshots placed on the slides');
    imports.push(Date.now() - started);
    // The last click records its delay on the next frame, so the read waits for one frame.
    clicks.push(...(await page.evaluate(() => new Promise<number[]>((resolve) => requestAnimationFrame(() => { resolve((window as unknown as { clickDelays: number[] }).clickDelays); })))));
    await page.getByRole('button', { name: 'Undo Import screenshots' }).click();
    await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(1);
  }
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  console.log(`ten 4K screenshots import ms ${imports.join(', ')}; click to next frame during import ms ${clicks.map((time) => time.toFixed(1)).join(', ')}; load average ${load}`);
  expect(clicks.length).toBeGreaterThan(0);
  for (const time of imports) expect(time).toBeLessThan(perfLimit(5000, 'time'));
  for (const time of clicks) expect(time).toBeLessThan(perfLimit(100, 'time'));
});

type Measured = { blockMs: number; risenMb: number };
type Totals = { app: number; editor: number };
type SvgMemory = { base: Totals; peak: Totals; totals: () => Totals };

test('keeps the editor answering and its memory low while any file is added, whatever it holds', async () => {
  test.setTimeout(240_000);
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND', '--js-flags=--expose-gc'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page } = launched;
  const assets = await assetStore(page);
  // Memory of the whole app, and of the editor window's own process alone. An SVG is drawn in a process of its own with the help of the
  // main and GPU processes, which the whole app counts; what the editor itself takes on is the second number.
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const editor = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId();
    const totals = () => {
      const metrics = electronApp.getAppMetrics();
      const sum = (list: typeof metrics): number => list.reduce((total, metric) => total + metric.memory.workingSetSize, 0) / 1024;
      return { app: sum(metrics), editor: sum(metrics.filter((metric) => metric.pid === editor)) };
    };
    const memory = { base: totals(), peak: totals(), totals };
    Object.assign(globalThis, { svgMemory: memory });
    setInterval(() => {
      const now = totals();
      memory.peak = { app: Math.max(memory.peak.app, now.app), editor: Math.max(memory.peak.editor, now.editor) };
    }, 10);
  });
  // A refused file stores nothing that makes a repeat cheaper; a repeat of a drawn file gets a trailing comment, so it is drawn again.
  // Garbage is collected first, so a repeat cannot reuse memory an earlier add left behind and read lower than the first.
  const measure = async (name: string, sample: number, expected: Outcome): Promise<Measured> => {
    const drawn = opensWindow(expected);
    if (drawn && sample > 1) {
      await page.evaluate((count) => {
        const holder = window as unknown as FileWindow;
        const tail = new TextEncoder().encode(`<!-- ${String(count)} -->`);
        const next = new Uint8Array(holder.file.length + tail.length);
        next.set(holder.file);
        next.set(tail, holder.file.length);
        holder.file = next;
      }, sample);
    }
    await page.evaluate(() => {
      (globalThis as unknown as { gc: () => void }).gc();
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.evaluate(() => {
      const memory = (globalThis as unknown as { svgMemory: SvgMemory }).svgMemory;
      memory.base = memory.totals();
      memory.peak = memory.base;
    });
    const added = await assets.evaluate(async (store) => {
      // The longest gap between ticks of a 2 ms timer is the longest time the page could not answer.
      let last = performance.now();
      let blockMs = 0;
      const timer = setInterval(() => {
        const now = performance.now();
        blockMs = Math.max(blockMs, now - last);
        last = now;
      }, 2);
      const started = performance.now();
      const result = await store.add((window as unknown as FileWindow).file);
      const addMs = performance.now() - started;
      await new Promise((resolve) => setTimeout(resolve, 20));
      clearInterval(timer);
      const pictureMb = result.ok ? ((result.asset.width ?? 0) * (result.asset.height ?? 0) * 4) / 1024 / 1024 : 0;
      return { outcome: result.ok ? 'ok' : result.error, addMs, blockMs, pictureMb };
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    const risen = await app.evaluate(() => {
      const { base, peak } = (globalThis as unknown as { svgMemory: SvgMemory }).svgMemory;
      return { app: peak.app - base.app, editor: peak.editor - base.editor };
    });
    // A file that goes to be drawn is held to what the editor takes on beyond decoding the picture it gets back, which costs the same as
    // adding a PNG of that size and is bounded by the raster size; any other file is held to the whole app's rise.
    const risenMb = drawn ? risen.editor - added.pictureMb : risen.app;
    const load = loadavg().map((value) => value.toFixed(2)).join(' ');
    console.log(`file ${name} sample ${String(sample)}: ${added.outcome} in ${added.addMs.toFixed(0)} ms, block ${added.blockMs.toFixed(1)} ms, memory rise ${risen.app.toFixed(0)} MB in the app, ${risen.editor.toFixed(0)} MB in the editor with a picture of ${added.pictureMb.toFixed(0)} MB; load average ${load}`);
    // A drawing refused by mistake would cost less than the same drawing drawn.
    expect([expected].flat(), name).toContain(added.outcome);
    return { blockMs: added.blockMs, risenMb };
  };
  const results: Measured[] = [];
  for (const [name, file, expected] of files) {
    await keepFile(page, file);
    const first = await measure(name, 1, expected);
    let sample = 1;
    const blockMs = await lowestSample(first.blockMs, perfLimit(20, 'time'), async () => (await measure(name, (sample += 1), expected)).blockMs);
    const risenMb = await lowestSample(first.risenMb, perfLimit(20, 'memory'), async () => (await measure(name, (sample += 1), expected)).risenMb);
    results.push({ blockMs, risenMb });
  }
  for (const [index, { blockMs, risenMb }] of results.entries()) {
    expect(blockMs, files[index]?.[0]).toBeLessThan(perfLimit(20, 'time'));
    expect(risenMb, files[index]?.[0]).toBeLessThan(perfLimit(20, 'memory'));
  }
});

type WorkLog = { decodes: { at: number; ms: number }[]; tasks: number[] };

// Every thumbnail the store decodes goes through `createImageBitmap` of the page. During a scroll this only adds to two lists; all sums come after it.
const logWork = async (page: Page): Promise<() => Promise<WorkLog>> => {
  const log = await page.evaluateHandle(() => {
    const work: WorkLog = { decodes: [], tasks: [] };
    const decode = window.createImageBitmap.bind(window) as (...args: unknown[]) => Promise<ImageBitmap>;
    const logged = (...args: unknown[]) => {
      const entry = { at: performance.now(), ms: NaN };
      work.decodes.push(entry);
      const bitmap = decode(...args);
      const settled = (): void => { entry.ms = performance.now() - entry.at; };
      bitmap.then(settled, settled);
      return bitmap;
    };
    Object.assign(window, { createImageBitmap: logged });
    new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) work.tasks.push(duration); }).observe({ type: 'longtask' });
    return work;
  });
  // Gives what was logged since the last call. The wait lets the last decodes settle and the observer report the last tasks.
  return () =>
    log.evaluate(async (work) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { decodes: work.decodes.splice(0), tasks: work.tasks.splice(0) };
    });
};

const gaps = (times: number[]): number[] => times.slice(1).map((at, index) => at - (times[index] ?? at));

// `times` are the starts of the frames. A decode counts for the frame in which it was asked for, and its time runs until the picture is there.
const workLine = (times: number[], { decodes, tasks }: WorkLog): string => {
  const during = decodes.filter(({ at }) => at >= (times[0] ?? 0) && at < (times.at(-1) ?? 0));
  const waits = during.map(({ ms }) => ms).filter((ms) => !Number.isNaN(ms));
  const withDecode: number[] = [];
  const without: number[] = [];
  for (const [index, frame] of gaps(times).entries()) {
    const start = times[index] ?? 0;
    (during.some(({ at }) => at >= start && at < start + frame) ? withDecode : without).push(frame);
  }
  const group = (frames: number[]): string => (frames.length === 0 ? '0' : `${String(frames.length)} (median ${percentile(frames, 0.5).toFixed(1)} ms)`);
  return (
    `decodes ${String(during.length)}, ms in decodes ${waits.reduce((sum, ms) => sum + ms, 0).toFixed(0)}, longest ${Math.max(0, ...waits).toFixed(1)}; ` +
    `long tasks ${String(tasks.length)}, longest ${Math.max(0, ...tasks).toFixed(0)} ms; frames with a decode ${group(withDecode)}, without ${group(without)}`
  );
};

// Moves the library to where a second scroll meets tiles that are not decoded, as the first did, and waits for 5 s without work: no task over
// 50 ms, no change in the section, and every tile in view drawn, so no decode is pending. Work outside the page's main thread is not seen.
// After 20 s it stops waiting and says so.
const restLibrary = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const section = document.querySelector('.uploads');
    const body = section?.closest('.section-body');
    if (!section || !body) throw new Error('no section body');
    const started = performance.now();
    let lastWork = started;
    const worked = (): void => { lastWork = performance.now(); };
    const tasks = new PerformanceObserver(worked);
    tasks.observe({ type: 'longtask' });
    const changes = new MutationObserver(worked);
    changes.observe(section, { subtree: true, childList: true, attributes: true });
    // The store keeps about a quarter of these tiles decoded. A scroll past the first third has pushed its own first tiles out again, so the
    // top is fresh; a shorter one has not, but it leaves the lower half unseen.
    body.scrollTop = body.scrollTop < body.scrollHeight / 3 ? body.scrollHeight / 2 : 0;
    while (performance.now() - lastWork < 5000 && performance.now() - started < 20_000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if ([...section.querySelectorAll<HTMLCanvasElement>('.asset-thumb')].some((canvas) => canvas.width === 0)) worked();
    }
    tasks.disconnect();
    changes.disconnect();
    const now = performance.now();
    return `${now - lastWork < 5000 ? 'never 5 s without work' : 'after 5 s without work'}, ${String(Math.round(now - started))} ms after the first scroll`;
  });

test('scrolls a library of 1000 images within the frame budget', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Layers' }).click();
  await (await editorStore(page)).evaluate((store) => {
    const unsubscribe = store.subscribe(() => {
      if (store.getState().project.assets.length === 0) return;
      performance.mark('first picture added');
      unsubscribe();
    });
  });
  // Each colour differs, so the store keeps all 1000 rather than one copy of equal bytes.
  await addPictures(page, Array.from({ length: 1000 }, (_, index) => ({ width: 64, height: 64 + (index % 3) * 32, colour: `rgb(${String(index % 256)}, ${String(Math.floor(index / 256) * 60)}, 128)`, detail: 0 })));
  await page.getByRole('tab', { name: 'Uploads' }).click();
  await expect(page.getByRole('listbox', { name: 'Images in this project' }).getByRole('option')).toHaveCount(1000);
  const importMs = await page.evaluate(() => performance.now() - (performance.getEntriesByName('first picture added')[0]?.startTime ?? NaN));
  console.log(`library of 1000 images, import ms from the first picture added to the last tile listed: ${importMs.toFixed(0)}`);
  // Scrolls the section a fixed step each frame for 2.5 s and records the time between frames.
  const scroll = () => page.evaluate(
    () =>
      new Promise<number[]>((resolve, reject) => {
        const body = document.querySelector('.uploads')?.closest('.section-body');
        if (!(body instanceof HTMLElement)) {
          reject(new Error('no section body'));
          return;
        }
        const times: number[] = [];
        const step = (time: number): void => {
          times.push(time);
          body.scrollTop += 90;
          if (time - (times[0] ?? time) < 2500) requestAnimationFrame(step);
          else resolve(times);
        };
        requestAnimationFrame(step);
      }),
  );
  const work = await logWork(page);
  await printBusiest('before the scroll of the library');
  const times = await scroll();
  const frames = gaps(times);
  const firstWork = workLine(times, await work());
  const sorted = [...frames].sort((a, b) => a - b);
  const share = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
  console.log(`library of 1000 images, scroll frame ms over ${String(frames.length)} frames: median ${share(0.5).toFixed(1)}, 95th percentile ${share(0.95).toFixed(1)}, worst ${share(1).toFixed(1)}; ${firstWork}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
  await printBusiest('after the scroll of the library');
  // Taken before the assertions, so a failed run has it too. Only printed: as many decodes for each frame, but long after the import. A faster
  // second scroll points to work left from the import, but is no proof: the first one also warms up the graphics process.
  const rest = await restLibrary(page);
  await work();
  const again = await scroll();
  console.log(`${frameLine('library of 1000 images, second scroll', gaps(again))}; ${workLine(again, await work())}; ${rest}`);
  expect(frames.length).toBeGreaterThan(perfLimit(60, 'frames'));
  expect(share(0.95)).toBeLessThan(perfLimit(16.7, 'time'));
});

// Ten slides under one panorama, so each change of the shared fill redraws every slide in view.
const panoramaStrip = async (page: Page, grain: number): Promise<void> => {
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 9; i += 1) await addSlide.click();
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(10);
  await (await editorStore(page)).evaluate((store, amount) => {
    const slideIds = store.getState().project.slides.map((slide) => slide.id);
    store.dispatch({ type: 'createPanorama', slideIds, background: { type: 'mesh', base: '#1B2440', ...(amount > 0 ? { grain: amount } : {}), glows: [{ colour: '#5B7CFA', x: 0.2, y: 0.3, radius: 0.6, opacity: 0.9 }, { colour: '#F2709C', x: 0.8, y: 0.7, radius: 0.5, opacity: 0.8 }] } });
  }, grain);
  await page.getByRole('tab', { name: 'Background' }).click();
  await settle(page);
};

// Moves the slider one step each frame for 1.5 s, as a pointer drag does, and records the time between frames.
const dragSlider = (page: Page, name: string): Promise<number[]> =>
  page.getByRole('slider', { name: `${name} slider` }).evaluate(
    (node) =>
      new Promise<number[]>((resolve) => {
        const input = node as HTMLInputElement;
        // React reads the value through the prototype's setter, so the input's own value property is passed over.
        const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
        const min = Number(input.min);
        const span = Number(input.max) - min;
        const times: number[] = [];
        const step = (time: number): void => {
          times.push(time);
          valueProperty?.set?.call(input, String(min + ((times.length * span) / 90) % span));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          if (time - (times[0] ?? time) < 1500) requestAnimationFrame(step);
          else {
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
            resolve(times.slice(1).map((at, index) => at - (times[index] ?? at)));
          }
        };
        requestAnimationFrame(step);
      }),
  );

const percentile = (frames: number[], part: number): number => {
  const sorted = [...frames].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
};

// Two frames of a 60 Hz display, not one as for a layer drag: every slide in view draws a new fill on each frame of a control drag.
const controlFrameLimit = perfLimit(33.4, 'time');

for (const gpu of ['on', 'off'] as const) {
  test(`drags background controls at frame rate and switches slides fast with a panorama across ten slides, GPU ${gpu}`, async () => {
    launched = await launch(gpu === 'off' ? ['--disable-gpu'] : []);
    const { page } = launched;
    await panoramaStrip(page, 0);
    const load = () => loadavg().map((value) => value.toFixed(2)).join(' ');
    const panel = page.getByRole('tabpanel', { name: 'Background' });
    const runs: [string, () => Promise<void>][] = [
      ['Glow size', async () => panel.getByRole('button', { name: /^Glow 1,/ }).click()],
      ['Angle', async () => panel.getByRole('radio', { name: 'Gradient' }).check()],
    ];
    for (const [name, prepare] of runs) {
      await prepare();
      await settle(page);
      const frames = await dragSlider(page, name);
      console.log(`GPU ${gpu}, ${name} drag over a ten-slide panorama, frame ms over ${String(frames.length)} frames: median ${percentile(frames, 0.5).toFixed(1)}, 95th percentile ${percentile(frames, 0.95).toFixed(1)}, worst ${percentile(frames, 1).toFixed(1)}; load average ${load()}`);
      expect(frames.length).toBeGreaterThan(perfLimit(40, 'frames'));
      expect(percentile(frames, 0.95)).toBeLessThan(controlFrameLimit);
    }
    // The preset grid scrolled a fixed step each frame, with every preset picture drawn.
    const scroll = await panel.evaluate(
      (node) =>
        new Promise<number[]>((resolve) => {
          const body = node.closest('.section-body') ?? node;
          const times: number[] = [];
          const step = (time: number): void => {
            times.push(time);
            body.scrollTop = (times.length * 40) % Math.max(1, body.scrollHeight - body.clientHeight);
            if (time - (times[0] ?? time) < 1500) requestAnimationFrame(step);
            else resolve(times.slice(1).map((at, index) => at - (times[index] ?? at)));
          };
          requestAnimationFrame(step);
        }),
    );
    console.log(`GPU ${gpu}, background section scroll frame ms: median ${percentile(scroll, 0.5).toFixed(1)}, 95th percentile ${percentile(scroll, 0.95).toFixed(1)}; load average ${load()}`);
    expect(percentile(scroll, 0.95)).toBeLessThan(perfLimit(16.7, 'time'));

    const switchTimes = await page.evaluate(async () => {
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      const times: number[] = [];
      for (const index of [0, 5, 9, 3, 7, 1, 8, 2, 6, 4]) {
        const option = options[index];
        if (!option) throw new Error('missing option');
        const start = performance.now();
        option.click();
        await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        times.push(performance.now() - start);
      }
      return times;
    });
    console.log(`GPU ${gpu}, slide switch ms with the Background section open: ${switchTimes.map((time) => time.toFixed(1)).join(', ')}; load average ${load()}`);
    expect(Math.max(...switchTimes)).toBeLessThan(perfLimit(100, 'time'));
  });
}

test('drags background controls over a grained panorama across ten slides with a typical frame of 30 per second or better', async () => {
  launched = await launch();
  const { page } = launched;
  await panoramaStrip(page, 0.08);
  await page.getByRole('tabpanel', { name: 'Background' }).getByRole('button', { name: /^Glow 1,/ }).click();
  for (const name of ['Glow size', 'Grain']) {
    await settle(page);
    const frames = await dragSlider(page, name);
    console.log(`grained panorama, ${name} drag frame ms over ${String(frames.length)} frames: median ${percentile(frames, 0.5).toFixed(1)}, 95th percentile ${percentile(frames, 0.95).toFixed(1)}, worst ${percentile(frames, 1).toFixed(1)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
    await explainSlow(`${name} drag, median`, percentile(frames, 0.5), controlFrameLimit);
    await explainSlow(`${name} drag, 95th percentile`, percentile(frames, 0.95), perfLimit(50.1, 'time'));
    expect(frames.length).toBeGreaterThan(perfLimit(20, 'frames'));
    // Grain is computed for every device pixel on each frame, so the slowest frames sit right at two display frames of 60 Hz:
    // the typical frame holds that limit, and the slow tail may take one frame more.
    expect(percentile(frames, 0.5)).toBeLessThan(controlFrameLimit);
    expect(percentile(frames, 0.95)).toBeLessThan(perfLimit(50.1, 'time'));
  }
});

// Drags the selected layer with the pointer for two seconds and records the time between frames.
const dragLayer = async (page: Page): Promise<{ frames: number[]; moves: number }> => {
  const frame = page.getByTestId('selection-frame');
  await expect(frame).toBeVisible();
  await settle(page);
  const box = await frame.boundingBox();
  if (!box) throw new Error('no selection frame');
  await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; recording: boolean };
    record.frameTimes = [];
    record.recording = true;
    const loop = (time: number): void => {
      record.frameTimes.push(time);
      if (record.recording) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const started = Date.now();
  let moves = 0;
  // One pointer move per display frame, as a real drag sends.
  while (Date.now() - started < 2000) {
    moves += 1;
    await page.mouse.move(from.x + Math.sin(moves / 10) * 80, from.y + Math.cos(moves / 13) * 60);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => { resolve(); })));
  }
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; recording: boolean };
    record.recording = false;
    return record.frameTimes.slice(1).map((time, index) => time - (record.frameTimes[index] ?? time));
  });
  return { frames, moves };
};

for (const grain of [0, 0.08]) {
  test(`drags a layer at frame rate over a mesh panorama across ten slides, ${grain > 0 ? 'with' : 'without'} grain`, async () => {
    launched = await launch();
    const { page } = launched;
    await panoramaStrip(page, grain);
    await addRectangle(page);
    const { frames, moves } = await dragLayer(page);
    console.log(`layer drag over a ten-slide mesh panorama, grain ${String(grain)}: frame ms over ${String(frames.length)} frames: median ${percentile(frames, 0.5).toFixed(1)}, 95th percentile ${percentile(frames, 0.95).toFixed(1)}, worst ${percentile(frames, 1).toFixed(1)}; pointer moves ${String(moves)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
    expect(percentile(frames, 0.95)).toBeLessThan(perfLimit(16.7, 'time'));
  });
}

/** Types 90 characters into the focused wording field, one per frame, and returns the main-thread work of each: the input handling plus
 * the slide draw, which ends when the slide canvas counts a new render. */
const typingWork = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const field = document.getElementById('text-wording');
    const canvas = document.querySelector('[role="option"][aria-current="true"] canvas');
    if (document.activeElement !== field || !(canvas instanceof HTMLCanvasElement)) throw new Error('the wording field has no focus');
    const renders = (): number => Number(canvas.dataset['renders'] ?? 0);
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const rendered = (count: number) =>
      new Promise<void>((resolve) => {
        if (renders() > count) {
          resolve();
          return;
        }
        const observer = new MutationObserver(() => {
          if (renders() <= count) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(canvas, { attributes: true, attributeFilter: ['data-renders'] });
      });
    const words = 'Plan *every* week in one _calm_ glance ';
    const work: number[] = [];
    for (let index = 0; index < 90; index += 1) {
      await nextFrame();
      const count = renders();
      const typed = performance.now();
      // Inserts as typing does, with the input event and the field's own undo entry.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      document.execCommand('insertText', false, words[index % words.length] ?? ' ');
      const handled = performance.now() - typed;
      const frame = await nextFrame();
      await rendered(count);
      work.push(handled + performance.now() - frame);
    }
    return work;
  });

// A turned device with a screenshot on each of ten slides, two of them on the first one, with the Device section open.
const deviceStrip = async (page: Page, deviceId: string): Promise<void> => {
  const { assets } = await addPictures(page, [{ width: 1320, height: 2868, colour: '#3D5AFE', detail: 40 }]);
  await (await editorStore(page)).evaluate(
    (store, [asset, model]) => {
      for (let index = 0; index < 9; index += 1) store.dispatch({ type: 'addSlide', name: `Slide ${String(index + 2)}` });
      for (const { id } of store.getState().project.slides) {
        store.dispatch({ type: 'setCurrentSlide', slideId: id });
        store.dispatch({
          type: 'addLayer',
          layer: { id, name: 'Device', type: 'device', x: 170, y: 400, w: 980, h: 2034, rotation: 0, opacity: 1, locked: false, hidden: false, deviceId: model, finishId: '', style: '3d', tilt: { x: 8, y: -22 }, screenshotAsset: asset, screenshotFit: 'cover', screenshotOffset: { x: 0, y: 0 }, screenshotScale: 1, frameShadow: true, glare: true },
        });
      }
      store.dispatch({ type: 'setCurrentSlide', slideId: store.getState().project.slides[0]?.id ?? '' });
    },
    [assets[0]?.sha256 ?? '', deviceId] as const,
  );
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(10);
  await page.getByRole('tab', { name: 'Device' }).click();
  await settle(page);
};

const frameLine = (what: string, frames: number[]): string =>
  `${what}, frame ms over ${String(frames.length)} frames: median ${percentile(frames, 0.5).toFixed(1)}, 95th percentile ${percentile(frames, 0.95).toFixed(1)}, worst ${percentile(frames, 1).toFixed(1)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`;

// One device, one far larger than the slide, and two that change together.
const deviceCases: [string, (page: Page) => Promise<void>][] = [
  ['one device', async () => Promise.resolve()],
  [
    'one device at 250 %',
    async (page) => {
      const size = page.getByRole('spinbutton', { name: 'Size', exact: true });
      await size.fill('250');
      await size.press('Enter');
    },
  ],
  ['two devices', async (page) => page.getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Angled pair' }).click()],
];
const withStatusBar: (typeof deviceCases)[number] = ['one device with a status bar', async (page) => page.getByRole('button', { name: 'Status bar', exact: true }).click()];
for (const [deviceId, cases] of [['phone-6-9-island', [...deviceCases, withStatusBar]], ['watch', deviceCases]] as const)
  for (const [subject, prepare] of cases) {
    test(`drags every Device control within two frames on a strip of ten slides with a device each, ${deviceId}, ${subject}`, async () => {
      launched = await launch();
      const { page } = launched;
      await deviceStrip(page, deviceId);
      await prepare(page);
      await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'clearSelection' }); });
      const slow: string[] = [];
      for (const name of ['Size', 'Centre X', 'Centre Y', 'Rotation', 'Tilt X', 'Tilt Y', 'Zoom', 'Pan X', 'Pan Y', 'Glare strength', ...(prepare === withStatusBar[1] ? ['Battery'] : [])]) {
        await settle(page);
        const frames = await dragSlider(page, name);
        console.log(frameLine(`${deviceId}, ${subject}, ${name} drag`, frames));
        await explainSlow(`${name} drag`, percentile(frames, 0.95), controlFrameLimit);
        expect(frames.length).toBeGreaterThan(perfLimit(40, 'frames'));
        if (percentile(frames, 0.95) >= controlFrameLimit) slow.push(`${name}: ${percentile(frames, 0.95).toFixed(1)}`);
        // Each drag starts from the same device, not from where the last one left it.
        await page.getByRole('button', { name: /^Undo/ }).click();
      }
      expect(slow).toEqual([]);
    });
  }

test('drags a device at frame rate on a strip of ten slides with a device each', async () => {
  launched = await launch();
  const { page } = launched;
  await deviceStrip(page, 'phone-6-9-island');
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'select', layerIds: [store.getState().project.slides[0]?.layers[0]?.id ?? ''] }); });
  const { frames, moves } = await dragLayer(page);
  console.log(`${frameLine('device layer drag', frames)}; pointer moves ${String(moves)}`);
  expect(percentile(frames, 0.95)).toBeLessThan(perfLimit(16.7, 'time'));
});

test('types into a text on a slide with a device and five texts within the frame budget', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Uploads' }).click();
  await drawFiles(page, [{ width: 1290, height: 2796, colour: '#3D5AFE', detail: 40, name: 'Home.png' }]);
  await chooseDrawnFiles(page, 'import-screenshots');
  await expect.poll(async () => page.locator('[role="option"][aria-current="true"] canvas').getAttribute('data-renders')).not.toBeNull();
  for (let count = 0; count < 5; count += 1) await addText(page);
  await expect(page.getByRole('tabpanel', { name: 'Text' }).getByRole('tree').getByRole('treeitem')).toHaveCount(5);
  await expect(page.locator('#text-wording')).toBeFocused();
  const work = await typingWork(page);
  const sorted = [...work].sort((a, b) => a - b);
  const share = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
  console.log(`typing with a device and five texts, work ms per typed character over ${String(work.length)}: median ${share(0.5).toFixed(1)}, 95th percentile ${share(0.95).toFixed(1)}, worst ${share(1).toFixed(1)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
  await explainSlow('typing', share(0.95), perfLimit(16.7, 'time'));
  expect(share(0.95)).toBeLessThan(perfLimit(16.7, 'time'));
});

test('makes an imported 2 MB font usable within the time limit', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await page.getByRole('tabpanel', { name: 'Text' }).getByRole('button', { name: /^Font: / }).click();
  // A bundled WOFF2 grown to 2 MB with a private data block, which loaders skip; the header fields are at the offsets the WOFF2 format sets.
  const font = await readFile(join(root, 'src/renderer/assets/fonts/caveat/caveat-latin-wght-normal.woff2'));
  const start = Math.ceil(font.length / 4) * 4;
  const grown = Buffer.alloc(2 * 1024 * 1024);
  font.copy(grown);
  grown.writeUInt32BE(grown.length, 8);
  // The decoder refuses a file larger than the font it declares, so the declared size grows with it.
  grown.writeUInt32BE(grown.length * 2, 16);
  grown.writeUInt32BE(start, 40);
  grown.writeUInt32BE(grown.length - start, 44);
  const ms = await page.evaluate(async (encoded) => {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const input = document.querySelector('[data-testid="import-font"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('no font input');
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'Large.woff2', { type: 'font/woff2' }));
    const started = performance.now();
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (;;) {
      const option = [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === 'Large');
      if (option && [...document.fonts].some((face) => face.family.startsWith('user-') && face.status === 'loaded')) return performance.now() - started;
      if (performance.now() - started > 10_000) throw new Error('the font never became usable');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }, grown.toString('base64'));
  console.log(`2 MB font import usable ms ${ms.toFixed(1)}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
  expect(ms).toBeLessThan(perfLimit(1000, 'time'));
});

test.describe('a pattern fill on a strip of ten slides', () => {
  type Strip = 'panorama' | 'separate';
  type Fill = { type: 'pattern'; patternId: string; scale: number; opacity: number; colours: string[] };
  const fillOf = (patternId: string, scale: number): Fill => ({ type: 'pattern', patternId, scale, opacity: 0.35, colours: ['#F4F1FF', '#7C6CF0'] });
  const stats = (values: number[]) => `median ${percentile(values, 0.5).toFixed(1)}, 95th percentile ${percentile(values, 0.95).toFixed(1)}, worst ${percentile(values, 1).toFixed(1)}`;
  const load = () => loadavg().map((value) => value.toFixed(2)).join(' ');
  const renders = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas')].reduce((sum, canvas) => sum + Number(canvas.dataset['renders'] ?? 0), 0));

  type FillSetter = (strip: Strip, fill: Fill, gestureId?: string) => void;

  const installFillSetter = async (page: Page) => {
    const store = await editorStore(page);
    await store.evaluate((editor) => {
      const setPatternFill: FillSetter = (strip, fill, gestureId) => {
        const { panoramas, slides } = editor.getState().project;
        const slideIds = slides.map((slide) => slide.id);
        const gesture = gestureId === undefined ? {} : { gestureId };
        const [panorama] = panoramas;
        if (strip === 'separate') for (const slideId of slideIds) editor.dispatch({ type: 'setSlideBackground', slideId, background: fill, ...gesture });
        else if (panorama) editor.dispatch({ type: 'setPanoramaBackground', panoramaId: panorama.id, background: fill, ...gesture });
        else editor.dispatch({ type: 'createPanorama', slideIds, background: fill, ...gesture });
      };
      Object.assign(window, { setPatternFill });
    });
  };

  const showFill = async (page: Page, strip: Strip, fill: Fill) => {
    await page.evaluate(({ kind, background }) => { (window as unknown as { setPatternFill: FillSetter }).setPatternFill(kind, background); }, { kind: strip, background: fill });
    const { panoramas, slides } = await (await editorStore(page)).evaluate((editor) => editor.getState().project);
    expect(panoramas.map((panorama) => panorama.background)).toEqual(strip === 'panorama' ? [fill] : []);
    expect(slides.map((slide) => slide.background)).toEqual(slides.map(() => (strip === 'panorama' ? { type: 'panorama', panoramaId: panoramas[0]?.id } : fill)));
  };

  const tenSlides = async (page: Page) => {
    const store = await editorStore(page);
    await store.evaluate((editor) => {
      for (let i = 0; i < 9; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 2)}` });
    });
    await expect(page.getByRole('option')).toHaveCount(10);
    // The measurements count on at least three slides in view, each drawn again for every change.
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas')].filter((canvas) => canvas.width > 0).length)).toBeGreaterThanOrEqual(3);
  };

  // Waits until no slide has drawn for a while, so a measurement starts with no draw left over from the setup.
  const settled = async (page: Page) => {
    let before = -1;
    for (let now = await renders(page); now !== before; now = await renders(page)) {
      before = now;
      await page.waitForTimeout(400);
    }
  };

  // Runs `change` in every frame for a second, then waits one frame more so the last draw is counted; returns the frame intervals.
  const framesWhile = (page: Page, change: string): Promise<number[]> =>
    page.evaluate(
      (name) =>
        new Promise<number[]>((resolve) => {
          const run = (window as unknown as Record<string, (frame: number) => void>)[name];
          const times: number[] = [];
          const step = (time: number): void => {
            times.push(time);
            run?.(times.length);
            if (time - (times[0] ?? time) < 1000) requestAnimationFrame(step);
            else requestAnimationFrame((last) => { resolve([...times, last].slice(1).map((at, index) => at - (times[index] ?? at))); });
          };
          requestAnimationFrame(step);
        }),
      change,
    );

  for (const strip of ['panorama', 'separate'] as const) {
    test(`keeps a drag that changes the fill on every frame within the time limit, as ${strip === 'panorama' ? 'one panorama' : 'ten separate fills'}`, async () => {
      test.setTimeout(240_000);
      launched = await launch();
      const { page } = launched;
      await tenSlides(page);
      await installFillSetter(page);
      const results: { label: string; p95: number }[] = [];
      for (const patternId of ['dots', 'stripes', 'grid']) {
        for (const scale of [0.1, 0.2, 1, 2.6, 10]) {
          await showFill(page, strip, fillOf(patternId, scale));
          await settled(page);
          const before = await renders(page);
          // Each frame sets a new strength, as dragging a strength control does, in one undo step.
          await page.evaluate(({ kind, fill, gestureId }) => {
            const { setPatternFill } = window as unknown as { setPatternFill: FillSetter };
            Object.assign(window, { patternDrag: (frame: number) => { setPatternFill(kind, { ...fill, opacity: 0.2 + (frame % 60) / 100 }, gestureId); } });
          }, { kind: strip, fill: fillOf(patternId, scale), gestureId: `drag-${patternId}-${String(scale)}` });
          const frames = await framesWhile(page, 'patternDrag');
          const drawn = (await renders(page)) - before;
          const label = `${strip}, ${patternId} at ${String(scale * 100)} %`;
          console.log(`pattern fill drag, ${label}: frame ms over ${String(frames.length)} frames: ${stats(frames)}; slide renders ${String(drawn)}; load average ${load()}`);
          await explainSlow(label, percentile(frames, 0.95), perfLimit(33.4, 'time'));
          results.push({ label, p95: percentile(frames, 0.95) });
          expect.soft(drawn, `slides drawn during the drag, ${label}`).toBeGreaterThan(0);
        }
      }
      for (const { label, p95 } of results) expect.soft(p95, `95th percentile frame ms, ${label}`).toBeLessThan(perfLimit(33.4, 'time'));
    });
  }

  test('keeps a layer drag over a fine pattern panorama within the frame budget', async () => {
    test.setTimeout(120_000);
    launched = await launch();
    const { page } = launched;
    await tenSlides(page);
    await installFillSetter(page);
    await addRectangle(page);
    const store = await editorStore(page);
    const layerId = await store.evaluate((editor) => editor.getState().selection[0] ?? '');
    expect(layerId).not.toBe('');
    for (const patternId of ['dots', 'stripes', 'grid']) {
      await showFill(page, 'panorama', fillOf(patternId, 0.1));
      await settled(page);
      const before = await renders(page);
      await store.evaluate((editor, { id, gestureId }) => {
        Object.assign(window, {
          layerDrag: (frame: number) => {
            editor.dispatch({ type: 'moveLayers', moves: [{ id, dx: Math.sin(frame / 10) * 8, dy: Math.cos(frame / 13) * 6 }], gestureId });
          },
        });
      }, { id: layerId, gestureId: `layer-drag-${patternId}` });
      const frames = await framesWhile(page, 'layerDrag');
      const drawn = (await renders(page)) - before;
      console.log(`layer drag over a ${patternId} panorama at 10 %: frame ms over ${String(frames.length)} frames: ${stats(frames)}; slide renders ${String(drawn)}; load average ${load()}`);
      expect(drawn).toBeGreaterThanOrEqual(frames.length * perfLimit(0.8, 'ratio'));
      expect.soft(percentile(frames, 0.95), `95th percentile frame ms, ${patternId}`).toBeLessThan(perfLimit(16.7, 'time'));
    }
  });
});

test('opens the Objects tab and filters it on each key within the time limits, and reports memory with every tile seen', async () => {
  launched = await launch();
  const { app, page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await settle(page);
  const megabytes = () => app.evaluate(({ app: electronApp }) => Object.fromEntries(electronApp.getAppMetrics().map((metric) => [metric.type, metric.memory.workingSetSize / 1024])));
  const closedMemory = await megabytes();
  const open = (): Promise<number> =>
    page.getByRole('tab', { name: 'Objects' }).evaluate(async (tab) => {
      const start = performance.now();
      if (tab instanceof HTMLElement) tab.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (document.querySelectorAll('.object-tile').length !== 96) throw new Error('no objects');
      return performance.now() - start;
    });
  const opens: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    await page.getByRole('tab', { name: 'Shapes' }).click();
    opens.push(
      await lowestSample(await open(), perfLimit(100, 'time'), async () => {
        await page.getByRole('tab', { name: 'Shapes' }).click();
        return open();
      }),
    );
  }
  const keys = await page.getByRole('searchbox', { name: 'Search objects' }).evaluate(async (node) => {
    const times: number[] = [];
    const counts: number[] = [];
    for (const text of ['s', 'st', 'sta', 'star', 'st', '', 'a', 'ar', 'a', '']) {
      const start = performance.now();
      // The prototype setter, so React sees a changed value as it does for typing.
      Reflect.set(HTMLInputElement.prototype, 'value', text, node);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      void document.querySelector('.elements-panel')?.getBoundingClientRect();
      times.push(performance.now() - start);
      counts.push(document.querySelectorAll('.object-tile').length);
    }
    return { times, counts };
  });
  const tiles = page.locator('.object-tile');
  const drawn = (index: number) => tiles.nth(index).locator('canvas').evaluate((node) => (node as HTMLCanvasElement).width === 144);
  for (let index = 0; index < 96; index += 4) {
    await tiles.nth(index).scrollIntoViewIfNeeded();
    await expect.poll(() => drawn(index)).toBe(true);
  }
  const openMemory = await megabytes();
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  const line = (memory: Record<string, number>) => Object.entries(memory).map(([process, size]) => `${process} ${size.toFixed(0)}`).join(', ');
  console.log(`Objects tab open ms ${opens.map((time) => time.toFixed(1)).join(', ')}; load average ${load}`);
  console.log(`object search ms per key max ${Math.max(...keys.times).toFixed(2)}, all ${keys.times.map((time) => time.toFixed(2)).join(', ')}; load average ${load}`);
  console.log(`memory MB with Shapes open: ${line(closedMemory)}; with Objects open and every tile seen: ${line(openMemory)}; load average ${load}`);
  for (const time of opens) expect(time).toBeLessThan(perfLimit(100, 'time'));
  // The grid had already changed when each time was taken.
  expect(keys.counts[3]).toBeLessThan(keys.counts[0] ?? 0);
  expect(keys.counts[5]).toBe(96);
  for (const time of keys.times) expect(time).toBeLessThan(perfLimit(16, 'time'));
});

test('drags the tint of twelve objects within two frames', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('tab', { name: 'Objects' }).click();
  for (const name of ['Trophy', 'Heart', 'Rocket', 'Spring', 'Podium', 'Leaf', 'Gift box', 'Pencil', 'Stopwatch', 'Picture', 'Hot-air balloon', 'Star'])
    await page.locator('.object-tile').and(page.getByRole('button', { name, exact: true })).click();
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'selectAll' }); });
  await page.getByRole('button', { name: 'Tint', exact: true }).click();
  const drag = async (name: string): Promise<void> => {
    await settle(page);
    const frames = await dragSlider(page, name);
    console.log(frameLine(`tint drag of twelve objects, ${name}`, frames));
    await explainSlow(`${name} drag`, percentile(frames, 0.95), controlFrameLimit);
    expect(frames.length).toBeGreaterThan(perfLimit(40, 'frames'));
    expect(percentile(frames, 0.95)).toBeLessThan(controlFrameLimit);
  };
  await drag('Tint strength');
  await page.getByRole('button', { name: /^Tint colour: / }).click();
  await drag('Red');
});
