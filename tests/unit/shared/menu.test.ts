import { describe, expect, it } from 'vitest';
import { formatAccelerator, menuActions, pageShortcut, shortcutKeys, type ShortcutInput } from '../../../src/shared/menu';

const key = (input: Partial<ShortcutInput> & { key: string }): ShortcutInput => ({ control: false, meta: false, alt: false, shift: false, ...input });

describe('pageShortcut', () => {
  it.each([
    ['Cmd+Z on macOS', key({ key: 'z', meta: true }), true, 'edit.undo'],
    ['Cmd+Shift+Z on macOS', key({ key: 'Z', meta: true, shift: true }), true, 'edit.redo'],
    ['Ctrl+Z on Windows and Linux', key({ key: 'z', control: true }), false, 'edit.undo'],
    ['Ctrl+Shift+Z on Windows and Linux', key({ key: 'Z', control: true, shift: true }), false, 'edit.redo'],
    ['Ctrl+Y on Windows and Linux', key({ key: 'y', control: true }), false, 'edit.redo'],
    ['Ctrl+Z on macOS', key({ key: 'z', control: true }), true, null],
    ['Cmd+Y on macOS', key({ key: 'y', meta: true }), true, null],
    ['Ctrl+Shift+Y on Windows and Linux', key({ key: 'Y', control: true, shift: true }), false, null],
    ['Meta+Z on Windows and Linux', key({ key: 'z', meta: true }), false, null],
    ['Cmd+Alt+Z on macOS', key({ key: 'z', meta: true, alt: true }), true, null],
    ['Cmd+Ctrl+Z on macOS', key({ key: 'z', meta: true, control: true }), true, null],
    ['plain Z', key({ key: 'z' }), false, null],
    ['Ctrl+S', key({ key: 's', control: true }), false, null],
    ['Cmd+A on macOS', key({ key: 'a', meta: true }), true, 'edit.selectAll'],
    ['Ctrl+A on Windows and Linux', key({ key: 'A', control: true }), false, 'edit.selectAll'],
    ['Cmd+Shift+A on macOS', key({ key: 'A', meta: true, shift: true }), true, null],
    ['plain A', key({ key: 'a' }), true, null],
    ['Delete', key({ key: 'Delete' }), false, 'edit.delete'],
    ['Backspace on macOS', key({ key: 'Backspace' }), true, 'edit.delete'],
    ['Cmd+Backspace on macOS', key({ key: 'Backspace', meta: true }), true, null],
    ['Shift+Delete', key({ key: 'Delete', shift: true }), false, null],
    ['Cmd+C on macOS', key({ key: 'c', meta: true }), true, 'edit.copy'],
    ['Ctrl+X on Windows and Linux', key({ key: 'x', control: true }), false, 'edit.cut'],
    ['Ctrl+V on Windows and Linux, which the menu handles', key({ key: 'v', control: true }), false, null],
    ['Cmd+D on macOS', key({ key: 'd', meta: true }), true, 'edit.duplicate'],
    ['Ctrl+G on Windows and Linux', key({ key: 'g', control: true }), false, 'edit.group'],
    ['Cmd+Shift+G on macOS', key({ key: 'G', meta: true, shift: true }), true, 'edit.ungroup'],
    ['Escape', key({ key: 'Escape' }), false, 'edit.deselect'],
    [']', key({ key: ']' }), false, 'layer.forward'],
    ['[', key({ key: '[' }), true, 'layer.backward'],
    ['Cmd+] on macOS', key({ key: ']', meta: true }), true, 'layer.front'],
    ['Ctrl+[ on Windows and Linux', key({ key: '[', control: true }), false, 'layer.back'],
    ['Ctrl+Shift+H on Windows and Linux', key({ key: 'H', control: true, shift: true }), false, 'layer.toggleHidden'],
    ['Cmd+Shift+L on macOS', key({ key: 'L', meta: true, shift: true }), true, 'layer.toggleLocked'],
    ['Left arrow', key({ key: 'ArrowLeft' }), false, 'nudge.left'],
    ['Shift+Down arrow', key({ key: 'ArrowDown', shift: true }), true, 'nudge.down'],
    ['Alt+Up arrow', key({ key: 'ArrowUp', alt: true }), true, null],
    ['? (typed with Shift)', key({ key: '?', shift: true }), false, 'help.shortcuts'],
    ['Cmd+0, which the menu handles', key({ key: '0', meta: true }), true, null],
    ['Cmd+, which the menu handles', key({ key: ',', meta: true }), true, null],
  ])('maps %s', (_name, input, isMac, expected) => {
    expect(pageShortcut(input, isMac)).toBe(expected);
  });

  it.each([
    [key({ key: 'c', meta: true }), true],
    [key({ key: 'x', control: true }), false],
    [key({ key: 'v', control: true }), false],
  ])('leaves the clipboard keys to the menu while a text field has focus (%o)', (input, isMac) => {
    expect(pageShortcut(input, isMac, true)).toBeNull();
  });

  it.each([
    [key({ key: 'v', meta: true }), true, false],
    [key({ key: 'v', meta: true }), true, true],
    [key({ key: 'v', control: true }), false, false],
    [key({ key: 'v', control: true }), false, true],
  ])('leaves paste to the menu, with or without a text field focused (%o, macOS: %s, text field: %s)', (input, isMac, textFocus) => {
    expect(pageShortcut(input, isMac, textFocus)).toBeNull();
  });

  it('still takes undo while a text field has focus', () => {
    expect(pageShortcut(key({ key: 'z', meta: true }), true, true)).toBe('edit.undo');
  });
});

describe('shortcut table', () => {
  it.each([true, false])('gives each key press at most one action (macOS: %s)', (isMac) => {
    const keys = menuActions.flatMap((action) => shortcutKeys(action, isMac).map((accelerator) => formatAccelerator(accelerator, isMac)));
    expect(keys.length).toBeGreaterThan(menuActions.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each([true, false])('finds every listed key back as its own action, or leaves it to the menu (macOS: %s)', (isMac) => {
    const menuOnly = new Set(['app', 'file', 'view', 'export']);
    for (const action of menuActions) {
      for (const accelerator of shortcutKeys(action, isMac)) {
        const parts = accelerator.split('+');
        const name = parts.at(-1) ?? '';
        const keyName = ({ Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown', Plus: '+' } as Record<string, string>)[name] ?? name;
        const has = (modifier: string) => parts.includes(modifier);
        const input = key({
          key: keyName,
          shift: has('Shift') || keyName === '?',
          alt: has('Alt'),
          meta: isMac && has('CmdOrCtrl'),
          control: (!isMac && has('CmdOrCtrl')) || has('Ctrl'),
        });
        expect(pageShortcut(input, isMac), accelerator).toBe(menuOnly.has(action.menu) || action.id === 'edit.paste' ? null : action.id);
      }
    }
  });
});

describe('formatAccelerator', () => {
  it.each([
    ['Shift+CmdOrCtrl+Z', true, '⇧⌘Z'],
    ['Shift+CmdOrCtrl+Z', false, 'Ctrl+Shift+Z'],
    ['CmdOrCtrl+Shift+;', true, '⇧⌘;'],
    ['CmdOrCtrl+Plus', false, 'Ctrl++'],
    ['CmdOrCtrl+Plus', true, '⌘+'],
    ['Delete', true, '⌦'],
    ['Delete', false, 'Del'],
    ['Backspace', true, '⌫'],
    ['Escape', false, 'Esc'],
    ['Escape', true, '⎋'],
    ['Shift+Left', true, '⇧←'],
    ['Shift+Left', false, 'Shift+←'],
    ['Ctrl+Y', false, 'Ctrl+Y'],
    ['?', true, '?'],
    ['CmdOrCtrl+]', true, '⌘]'],
  ])('shows %s on macOS %s as %s', (accelerator, isMac, expected) => {
    expect(formatAccelerator(accelerator, isMac)).toBe(expected);
  });

  it('writes the words on the keys in the language of the caller', () => {
    const german = { 'key.control': 'Strg', 'key.alt': 'Alt', 'key.shift': 'Umschalt', 'key.delete': 'Entf', 'key.escape': 'Esc', 'key.backspace': 'Rücktaste' };
    expect(formatAccelerator('CmdOrCtrl+Shift+Delete', false, (key) => german[key])).toBe('Strg+Umschalt+Entf');
  });
});
