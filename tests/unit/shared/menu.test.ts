import { describe, expect, it } from 'vitest';
import { pageShortcut, type ShortcutInput } from '../../../src/shared/menu';

const key = (input: Partial<ShortcutInput> & { key: string }): ShortcutInput => ({ control: false, meta: false, alt: false, shift: false, ...input });

describe('pageShortcut', () => {
  it.each([
    ['Cmd+Z on macOS', key({ key: 'z', meta: true }), true, 'undo'],
    ['Cmd+Shift+Z on macOS', key({ key: 'Z', meta: true, shift: true }), true, 'redo'],
    ['Ctrl+Z on Windows and Linux', key({ key: 'z', control: true }), false, 'undo'],
    ['Ctrl+Shift+Z on Windows and Linux', key({ key: 'Z', control: true, shift: true }), false, 'redo'],
    ['Ctrl+Y on Windows and Linux', key({ key: 'y', control: true }), false, 'redo'],
    ['Ctrl+Z on macOS', key({ key: 'z', control: true }), true, null],
    ['Cmd+Y on macOS', key({ key: 'y', meta: true }), true, null],
    ['Ctrl+Shift+Y on Windows and Linux', key({ key: 'Y', control: true, shift: true }), false, null],
    ['Meta+Z on Windows and Linux', key({ key: 'z', meta: true }), false, null],
    ['Cmd+Alt+Z on macOS', key({ key: 'z', meta: true, alt: true }), true, null],
    ['Cmd+Ctrl+Z on macOS', key({ key: 'z', meta: true, control: true }), true, null],
    ['plain Z', key({ key: 'z' }), false, null],
    ['Ctrl+S', key({ key: 's', control: true }), false, null],
    ['Cmd+A on macOS', key({ key: 'a', meta: true }), true, 'selectAll'],
    ['Ctrl+A on Windows and Linux', key({ key: 'A', control: true }), false, 'selectAll'],
    ['Cmd+Shift+A on macOS', key({ key: 'A', meta: true, shift: true }), true, null],
    ['plain A', key({ key: 'a' }), true, null],
    ['Delete', key({ key: 'Delete' }), false, 'delete'],
    ['Backspace on macOS', key({ key: 'Backspace' }), true, 'delete'],
    ['Cmd+Backspace on macOS', key({ key: 'Backspace', meta: true }), true, null],
    ['Shift+Delete', key({ key: 'Delete', shift: true }), false, null],
  ])('maps %s', (_name, input, isMac, expected) => {
    expect(pageShortcut(input, isMac)).toBe(expected);
  });
});
