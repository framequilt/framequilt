import { expect, test } from '@playwright/test';
import { drawFiles, type FilesWindow } from './images';
import { close, launch, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

test('draws the test pictures at once while the page has no idle time', async () => {
  launched = await launch();
  const { page } = launched;
  // Each frame outlasts its time slot, so the browser never runs an idle task, as when frames stop coming on a loaded machine.
  await page.evaluate(() => {
    const frame = (): void => {
      const started = performance.now();
      document.body.style.opacity = document.body.style.opacity === '1' ? '0.99' : '1';
      while (performance.now() - started < 40);
      requestAnimationFrame(frame);
    };
    frame();
  });
  const started = performance.now();
  await drawFiles(page, Array.from({ length: 10 }, () => ({ width: 64, height: 64, colour: '#2F6FED', detail: 0 })));
  // An encode that waits for idle time starts after 1 s, so ten of them take 10 s at least on any machine.
  expect(performance.now() - started).toBeLessThan(5000);
  const sizes = await page.evaluate(() =>
    Promise.all(
      (window as unknown as FilesWindow).testFiles.map(async (file) => {
        const { width, height } = await createImageBitmap(file);
        return `${file.name} ${file.type} ${String(width)}x${String(height)}`;
      }),
    ),
  );
  expect(sizes).toEqual(Array.from({ length: 10 }, (_, index) => `picture-${String(index + 1)}.png image/png 64x64`));
});
