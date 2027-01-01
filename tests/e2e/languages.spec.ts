import { expect, test, type Page } from '@playwright/test';
import type { i18n } from 'i18next';
import en from '../../src/shared/locales/en.json' with { type: 'json' };
import { type Bridge, close, launch, type Launched } from './launch';
import { fieldParts, interfaceFonts, setInterfaceFont, settle } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const smallestWindow = async ({ app, page }: Launched): Promise<void> => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(1100);
};

// Every text about 40 % longer, with its placeholders whole. The added part is made of short words, as a real translation breaks between words.
const longer = (text: string): string => {
  const extra = Math.ceil(text.replace(/\{\{.*?\}\}/g, '').length * 0.4);
  return extra < 3 ? text + 'n'.repeat(extra) : `${text} ${'lorem ipsum '.repeat(Math.ceil(extra / 12)).slice(0, extra - 1).trim()}`;
};

// The texts of the running page are replaced through the translation library, which its first component holds.
const setCatalog = (page: Page, catalog: Record<string, string>): Promise<void> =>
  page.evaluate(async (translation) => {
    type Hook = { memoizedState?: unknown; next?: Hook | null };
    type Fiber = { memoizedState?: Hook | null; child: Fiber | null; sibling: Fiber | null };
    const root = document.getElementById('root') as unknown as Record<string, unknown>;
    const key = Object.keys(root).find((candidate) => candidate.startsWith('__reactContainer$')) ?? '';
    const waiting = [root[key] as Fiber | null];
    for (let fiber = waiting.pop(); fiber !== undefined; fiber = waiting.pop()) {
      if (!fiber) continue;
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const library = (hook.memoizedState as { i18n?: i18n } | null | undefined)?.i18n;
        if (!library) continue;
        library.addResourceBundle('en-XA', 'translation', translation);
        await library.changeLanguage('en-XA');
        return;
      }
      waiting.push(fiber.sibling, fiber.child);
    }
    throw new Error('no translation library');
  }, catalog);

// What is wider than its box, reaches out of its panel, or lies over another control. Names cut with an ellipsis and hidden texts are meant to be.
const faults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found = new Set<string>();
    const say = (kind: string, node: Element) => `${kind}: ${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''} "${(node.getAttribute('aria-label') ?? node.textContent).slice(0, 40)}"`;
    const open = document.querySelector('dialog:modal, [popover]:popover-open:not(.drop-overlay), .context-menu');
    for (const area of open ? [open] : document.querySelectorAll('.top-bar, .section-tabs, .section-body, .inspector')) {
      const edge = area.getBoundingClientRect();
      if (edge.width === 0) continue;
      if (edge.left < -0.5 || edge.right > window.innerWidth + 0.5) found.add(say('off the window', area));
      const shown = [...area.querySelectorAll<HTMLElement>('*')].filter((node) => node.getClientRects().length > 0 && !node.closest('.visually-hidden, svg, option') && !node.matches('input[type="range"], input[type="radio"], input[type="checkbox"]'));
      for (const node of shown) {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        if (box.left < edge.left - 0.5 || box.right > edge.right + 0.5) found.add(say('outside', node));
        if (node.matches('input') && node.scrollWidth > node.clientWidth + 1) found.add(say('value cut', node));
        const ownText = [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim());
        if (ownText && style.display !== 'inline' && style.textOverflow !== 'ellipsis' && (node.scrollWidth > node.clientWidth + 1 || (style.overflowY === 'hidden' && node.scrollHeight > node.clientHeight + 1))) found.add(say('cut', node));
      }
      const controls = shown.filter((node) => node.matches('button, input, select, textarea, [role="tab"]') && !node.closest('.asset-actions, .device-scope'));
      controls.forEach((first, at) => {
        const a = first.getBoundingClientRect();
        for (const second of controls.slice(at + 1)) {
          const b = second.getBoundingClientRect();
          if (first.contains(second) || second.contains(first) || first.closest('label') === second.closest('label') && first.closest('label')) continue;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) found.add(`${say('overlap', first)} / ${say('', second)}`);
        }
      });
    }
    return [...found];
  });

// Opens each section with something in it, then the dialogs, a menu and the pickers, and collects the faults of each.
const visit = async (page: Page): Promise<Record<string, string[]>> => {
  const all: Record<string, string[]> = {};
  const look = async (name: string): Promise<void> => {
    await settle(page);
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
    const list = await faults(page);
    if (list.length > 0) all[name] = list;
    await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  };
  const tabs = page.locator('.section-tab');
  const section = page.locator('.section-body');
  for (let at = 0; at < (await tabs.count()); at += 1) {
    await tabs.nth(at).click();
    await look(`section-${String(at)}`);
  }
  await tabs.nth(1).click();
  await section.locator('.action-button').first().click();
  await look('text-chosen');
  await tabs.nth(2).click();
  const styles = section.locator('input[name="background-style"]');
  for (let at = 0; at < (await styles.count()); at += 1) {
    await styles.nth(at).click({ force: true });
    await look(`background-${String(at)}`);
  }
  await tabs.nth(3).click();
  await section.locator('.model-picker button').first().click();
  await look('device-chosen');
  await tabs.nth(4).click();
  const kinds = section.locator('.elements-tabs [role="tab"]');
  for (let at = 0; at < (await kinds.count()); at += 1) {
    await kinds.nth(at).click();
    await look(`elements-${String(at)}`);
    const tile = section.locator('.shape-grid button, .badge-grid button, .object-groups button').first();
    if ((await tile.count()) > 0) await tile.click();
    await look(`elements-${String(at)}-chosen`);
  }
  await tabs.nth(1).click();
  await section.locator('[role="treeitem"]').first().click();
  for (const [name, trigger] of [['font', '.font-trigger'], ['colour', '.colour-trigger']] as const) {
    await section.locator(trigger).first().click();
    await look(`popover-${name}`);
    await page.keyboard.press('Escape');
  }
  await page.locator('.size-group-button').click();
  await look('menu');
  await page.keyboard.press('Escape');
  const dialogs = page.locator('.top-bar-actions [aria-haspopup="dialog"]');
  for (let at = 0; at < 2; at += 1) {
    await dialogs.nth(at).click();
    await look(`dialog-${String(at)}`);
    await page.keyboard.press('Escape');
  }
  return all;
};

test('fits every section, dialog and picker in the smallest window when texts are 40 % longer', async () => {
  test.slow();
  launched = await launch();
  await smallestWindow(launched);
  await setCatalog(launched.page, Object.fromEntries(Object.entries(en).map(([key, text]) => [key, longer(text)])));
  await expect(launched.page.locator('.section-tab').first()).toHaveText(longer('Themes'));
  expect(await visit(launched.page)).toEqual({});
});

test('starts a right-to-left page in the saved language and fits it in the smallest window', async () => {
  test.slow();
  const first = await launch();
  await first.page.evaluate(() => (window as unknown as Bridge).framequilt.setSettings({ language: 'ar' }));
  await first.app.close();
  launched = await launch([], first.userData);
  await expect(launched.page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(launched.page.locator('html')).toHaveAttribute('lang', 'ar');
  await smallestWindow(launched);
  expect(await visit(launched.page)).toEqual({});
  await expect(launched.page.locator('.colour-value').first()).toHaveCSS('direction', 'ltr');
  await expect(launched.page.locator('.number-input').first()).toHaveCSS('direction', 'ltr');
  // The texts here are the English ones, so every label is whole.
  const cut = await launched.page.locator('.number-label').evaluateAll((labels) => labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent));
  expect(cut).toEqual([]);
});

for (const [width, height] of [[1100, 700], [1440, 900]] as const) {
  for (const { font, suffix } of interfaceFonts) {
    test(`shows every label and value of the inspector whole at ${String(width)} x ${String(height)}, and moves nothing while a value is typed${suffix}`, async () => {
      launched = await launch();
      const { app, page } = launched;
      await setInterfaceFont(page, font);
      await app.evaluate(({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0]?.setSize(...size);
      }, [width, height] as [number, number]);
      await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(width);
      await page.getByRole('tab', { name: 'Elements' }).click();
      await page.getByRole('button', { name: 'Rectangle' }).click();
      const inspector = page.getByRole('complementary', { name: 'Inspector' });
      const field = (name: string) => inspector.getByRole('spinbutton', { name, exact: true });
      const parts = () => fieldParts(inspector.locator('.number-box'), font !== undefined);
      const still = (places: unknown[], now: unknown[]) => places.map((place, at) => now[at] && place);
      const check = async (state: string) => {
        const found = await parts();
        expect(found.length, state).toBeGreaterThanOrEqual(6);
        expect(found.filter(({ cut }) => cut.length > 0), state).toEqual([]);
        return found.map(({ places }) => places);
      };
      const plain = await check('plain values');
      expect(plain, 'ordinary values fit beside their labels').not.toContain(null);
      const drafts = [['X position', '1234.56789'], ['X position', '100000 px'], ['Y position', '-100000.123456789012'], ['Rotation', '-179.91234']] as const;
      // A draft scrolls in its input only once the label has given all its room but the least width of 24 px.
      const draftFit = (name: string) =>
        field(name).evaluate((input) => {
          const box = input.closest('.number-box');
          const label = box?.querySelector('label')?.getBoundingClientRect().width ?? 0;
          return {
            outside: box && box.scrollWidth - box.clientWidth,
            unitAt: box?.querySelector('.number-unit')?.getBoundingClientRect().left,
            cutBeforeLabel: input.scrollWidth > input.clientWidth && label > 25,
          };
        });
      for (const [name, draft] of drafts) {
        const before = await draftFit(name);
        await field(name).fill(draft);
        expect.soft(await draftFit(name), `${name}, draft ${draft}`).toEqual({ ...before, outside: 0, cutBeforeLabel: false });
        await field(name).press('Escape');
      }
      const longest = { 'X position': '-100000', 'Y position': '-100000', Width: '100000', Height: '100000', Rotation: '-179.9', Opacity: '100' };
      for (const [name, value] of Object.entries(longest)) {
        await field(name).fill(value);
        const typed = await check(`${name} typed`);
        expect(typed).toEqual(still(plain, typed));
        await field(name).press('Enter');
        await expect(field(name)).toHaveValue(value);
      }
      const filled = await check('longest values');
      expect(filled).toEqual(still(plain, filled));

      await page.getByRole('button', { name: 'Ellipse' }).click();
      await field('Opacity').fill('40');
      await field('Opacity').press('Enter');
      await field('Opacity').blur();
      await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+a`);
      for (const name of Object.keys(longest)) await expect(field(name)).toHaveAttribute('placeholder', 'Mixed');
      const mixed = await check('mixed values');
      expect(mixed).toEqual(still(plain, mixed));
    });
  }
}

test('numbers the slides and the rulers in the digits of the saved language', async () => {
  launched = await launch();
  const { page } = launched;
  await page.evaluate(() => (window as unknown as Bridge).framequilt.setSettings({ language: 'ar-EG' }));
  await page.reload();
  await expect(page.locator('.slide-number').first()).toHaveText('١');
  const shown = await page.locator('.ruler-label, .slide-number').allInnerTexts();
  expect(shown.filter((text) => /\d/.test(text))).toEqual([]);
});
