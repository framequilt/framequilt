import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';
import { buildMenuTemplate } from '../../../src/main/menu';
import { menuActions } from '../../../src/shared/menu';

const build = (isMac: boolean, isDev: boolean) => buildMenuTemplate({ isMac, isDev, appName: 'Framequilt', onAction: () => undefined });

const flatten = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])]);

describe('buildMenuTemplate', () => {
  it.each([
    [false, ['File', 'Edit', 'View', 'Export', 'Help']],
    [true, ['Framequilt', 'File', 'Edit', 'View', 'Export', 'Help']],
  ])('has the app menus in order (macOS: %s)', (isMac, labels) => {
    expect(build(isMac, false).map((menu) => menu.label)).toEqual(labels);
  });

  it.each([false, true])('lists every app action disabled with its accelerator (macOS: %s)', (isMac) => {
    const items = flatten(build(isMac, false));
    for (const action of menuActions) {
      const item = items.find((candidate) => candidate.id === action.id);
      expect(item, action.id).toMatchObject({ enabled: false, accelerator: action.accelerator });
    }
  });

  it.each([
    ['edit.undo', 'CmdOrCtrl+Z', 'Edit'],
    ['edit.redo', 'Shift+CmdOrCtrl+Z', 'Edit'],
    ['view.toggleGuides', 'CmdOrCtrl+;', 'View'],
    ['view.toggleSnap', 'CmdOrCtrl+Shift+;', 'View'],
    ['edit.selectAll', 'CmdOrCtrl+A', 'Edit'],
    ['edit.copy', 'CmdOrCtrl+C', 'Edit'],
    ['edit.ungroup', 'CmdOrCtrl+Shift+G', 'Edit'],
    ['layer.forward', ']', 'Edit'],
    ['nudge.left', 'Left', 'Edit'],
    ['layer.toggleLocked', 'CmdOrCtrl+Shift+L', 'Edit'],
    ['help.shortcuts', '?', 'Help'],
  ])('puts %s with %s in the %s menu', (id, accelerator, menuLabel) => {
    const menu = build(false, false).find((candidate) => candidate.label === menuLabel);
    const items = Array.isArray(menu?.submenu) ? flatten(menu.submenu) : [];
    expect(items.find((item) => item.id === id)).toMatchObject({ accelerator });
  });

  it('uses the open settings accelerator', () => {
    expect(menuActions.find((action) => action.id === 'settings.open')?.accelerator).toBe('CmdOrCtrl+,');
  });

  it('sends the action id when an app action is clicked', () => {
    const sent: string[] = [];
    const items = flatten(buildMenuTemplate({ isMac: false, isDev: false, appName: 'Framequilt', onAction: (id) => sent.push(id) }));
    const click = items.find((item) => item.id === 'project.save')?.click;
    expect(click).toBeTypeOf('function');
    Reflect.apply(click as (...args: unknown[]) => void, undefined, []);
    expect(sent).toEqual(['project.save']);
  });

  it.each([false, true])('uses roles for fullscreen and quit, and app actions for editing (macOS: %s)', (isMac) => {
    const roles = flatten(build(isMac, false)).map((item) => item.role);
    expect(roles).toEqual(expect.arrayContaining(['togglefullscreen', 'quit', 'about']));
    // Editing actions also reach the layers, so the plain roles would steal their shortcut; main runs a text field's own clipboard.
    for (const role of ['undo', 'redo', 'selectAll', 'cut', 'copy', 'paste']) expect(roles).not.toContain(role);
  });

  it.each([
    ['macOS', { isMac: true }, ['About Framequilt', 'Services', 'Hide Framequilt', 'Hide Others', 'Show All', 'Quit Framequilt', 'Close Window', 'Toggle Full Screen']],
    ['Windows', { isMac: false, isWindows: true }, ['Exit', 'Toggle Full Screen', 'About Framequilt']],
    ['Linux', { isMac: false }, ['Quit', 'Toggle Full Screen', 'About']],
  ])('labels the items of the system itself on %s', (_system, platform, labels) => {
    const items = flatten(buildMenuTemplate({ ...platform, isDev: false, appName: 'Framequilt', onAction: () => undefined }));
    expect(items.filter((item) => item.role !== undefined).map((item) => item.label)).toEqual(labels);
  });

  it('puts the layer order and nudge actions in Edit submenus', () => {
    const edit = build(false, false).find((candidate) => candidate.label === 'Edit');
    const submenus = (Array.isArray(edit?.submenu) ? edit.submenu : []).filter((item) => Array.isArray(item.submenu));
    expect(submenus.map((item) => [item.label, (item.submenu as MenuItemConstructorOptions[]).map((child) => child.id)])).toEqual([
      ['Arrange', ['layer.forward', 'layer.backward', 'layer.front', 'layer.back']],
      ['Nudge', ['nudge.left', 'nudge.right', 'nudge.up', 'nudge.down']],
    ]);
  });

  it.each([false, true])('shows reload and developer tools only in development (macOS: %s)', (isMac) => {
    const devRoles = ['reload', 'forceReload', 'toggleDevTools'];
    expect(flatten(build(isMac, false)).filter((item) => devRoles.includes(item.role ?? ''))).toEqual([]);
    expect(flatten(build(isMac, true)).map((item) => item.role)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']));
  });
});
