import en from './locales/en.json' with { type: 'json' };

/**
 * "app" items sit in the macOS app menu and at the end of File elsewhere; "history" items open the Edit menu; the next Edit groups
 * follow in the order of this type. "arrange" and "nudge" are submenus of Edit.
 */
export type MenuName = 'app' | 'file' | 'history' | 'clipboard' | 'select' | 'edit' | 'group' | 'arrange' | 'nudge' | 'layer' | 'view' | 'export' | 'help';

/** A second key for an action; `on` limits it to one platform. */
type Alias = { accelerator: string; on?: 'mac' | 'other' };

type MenuAction = { id: string; labelKey: string; accelerator: string; menu: MenuName; aliases?: readonly Alias[] };

/** The one table of shortcuts: it builds the menu, decides which keys the page handles, and fills the shortcuts dialog. */
export const menuActions = [
  { id: 'project.new', labelKey: 'action.project.new', accelerator: 'CmdOrCtrl+N', menu: 'file' },
  { id: 'project.open', labelKey: 'action.project.open', accelerator: 'CmdOrCtrl+O', menu: 'file' },
  { id: 'project.save', labelKey: 'action.project.save', accelerator: 'CmdOrCtrl+S', menu: 'file' },
  { id: 'project.saveAs', labelKey: 'action.project.saveAs', accelerator: 'CmdOrCtrl+Shift+S', menu: 'file' },
  { id: 'export', labelKey: 'action.export', accelerator: 'CmdOrCtrl+E', menu: 'export' },
  { id: 'edit.undo', labelKey: 'action.edit.undo', accelerator: 'CmdOrCtrl+Z', menu: 'history' },
  { id: 'edit.redo', labelKey: 'action.edit.redo', accelerator: 'Shift+CmdOrCtrl+Z', menu: 'history', aliases: [{ accelerator: 'Ctrl+Y', on: 'other' }] },
  { id: 'edit.cut', labelKey: 'action.edit.cut', accelerator: 'CmdOrCtrl+X', menu: 'clipboard' },
  { id: 'edit.copy', labelKey: 'action.edit.copy', accelerator: 'CmdOrCtrl+C', menu: 'clipboard' },
  { id: 'edit.paste', labelKey: 'action.edit.paste', accelerator: 'CmdOrCtrl+V', menu: 'clipboard' },
  { id: 'edit.selectAll', labelKey: 'action.edit.selectAll', accelerator: 'CmdOrCtrl+A', menu: 'select' },
  { id: 'edit.deselect', labelKey: 'action.edit.deselect', accelerator: 'Escape', menu: 'select' },
  { id: 'edit.duplicate', labelKey: 'action.edit.duplicate', accelerator: 'CmdOrCtrl+D', menu: 'edit' },
  { id: 'edit.delete', labelKey: 'action.edit.delete', accelerator: 'Delete', menu: 'edit', aliases: [{ accelerator: 'Backspace' }] },
  { id: 'edit.group', labelKey: 'action.edit.group', accelerator: 'CmdOrCtrl+G', menu: 'group' },
  { id: 'edit.ungroup', labelKey: 'action.edit.ungroup', accelerator: 'CmdOrCtrl+Shift+G', menu: 'group' },
  { id: 'layer.forward', labelKey: 'action.layer.forward', accelerator: ']', menu: 'arrange' },
  { id: 'layer.backward', labelKey: 'action.layer.backward', accelerator: '[', menu: 'arrange' },
  { id: 'layer.front', labelKey: 'action.layer.front', accelerator: 'CmdOrCtrl+]', menu: 'arrange' },
  { id: 'layer.back', labelKey: 'action.layer.back', accelerator: 'CmdOrCtrl+[', menu: 'arrange' },
  { id: 'nudge.left', labelKey: 'action.nudge.left', accelerator: 'Left', menu: 'nudge', aliases: [{ accelerator: 'Shift+Left' }] },
  { id: 'nudge.right', labelKey: 'action.nudge.right', accelerator: 'Right', menu: 'nudge', aliases: [{ accelerator: 'Shift+Right' }] },
  { id: 'nudge.up', labelKey: 'action.nudge.up', accelerator: 'Up', menu: 'nudge', aliases: [{ accelerator: 'Shift+Up' }] },
  { id: 'nudge.down', labelKey: 'action.nudge.down', accelerator: 'Down', menu: 'nudge', aliases: [{ accelerator: 'Shift+Down' }] },
  { id: 'layer.toggleHidden', labelKey: 'action.layer.toggleHidden', accelerator: 'CmdOrCtrl+Shift+H', menu: 'layer' },
  { id: 'layer.toggleLocked', labelKey: 'action.layer.toggleLocked', accelerator: 'CmdOrCtrl+Shift+L', menu: 'layer' },
  { id: 'view.zoomIn', labelKey: 'action.view.zoomIn', accelerator: 'CmdOrCtrl+Plus', menu: 'view' },
  { id: 'view.zoomOut', labelKey: 'action.view.zoomOut', accelerator: 'CmdOrCtrl+-', menu: 'view' },
  { id: 'view.zoomFit', labelKey: 'action.view.zoomFit', accelerator: 'CmdOrCtrl+0', menu: 'view' },
  { id: 'view.toggleGuides', labelKey: 'action.view.toggleGuides', accelerator: 'CmdOrCtrl+;', menu: 'view' },
  { id: 'view.toggleSnap', labelKey: 'action.view.toggleSnap', accelerator: 'CmdOrCtrl+Shift+;', menu: 'view' },
  { id: 'settings.open', labelKey: 'action.settings.open', accelerator: 'CmdOrCtrl+,', menu: 'app' },
  { id: 'help.shortcuts', labelKey: 'action.help.shortcuts', accelerator: '?', menu: 'help' },
] as const satisfies readonly MenuAction[];

export type MenuActionId = (typeof menuActions)[number]['id'];

/** Actions whose menu label the page may replace, such as "Undo Move". */
export const labelledMenuActions = ['edit.undo', 'edit.redo'] as const satisfies readonly MenuActionId[];

export type ShortcutInput = { key: string; control: boolean; meta: boolean; alt: boolean; shift: boolean };

/** Every accelerator of an action on one platform, its own first. */
export const shortcutKeys = (action: MenuAction, isMac: boolean): string[] => [
  action.accelerator,
  ...(action.aliases ?? []).filter((alias) => alias.on === undefined || alias.on === (isMac ? 'mac' : 'other')).map((alias) => alias.accelerator),
];

const keyNames: Partial<Record<string, string>> = { left: 'arrowleft', right: 'arrowright', up: 'arrowup', down: 'arrowdown', plus: '+', esc: 'escape' };

const matches = (accelerator: string, input: ShortcutInput, isMac: boolean): boolean => {
  const parts = accelerator.toLowerCase().split(/\+(?!$)/);
  const name = parts.pop() ?? '';
  const has = (modifier: string): boolean => parts.includes(modifier);
  const command = has('cmdorctrl');
  const control = has('ctrl') || (command && !isMac);
  const meta = command && isMac;
  // A punctuation key such as "?" already says whether Shift is down.
  const shiftFree = name.length === 1 && !/[a-z0-9]/.test(name);
  return (
    input.key.toLowerCase() === (keyNames[name] ?? name) &&
    input.control === control &&
    input.meta === meta &&
    input.alt === has('alt') &&
    (shiftFree || input.shift === has('shift'))
  );
};

// File, View, Export and Settings keys stay with the menu; the page handles the editing keys, so it can leave text fields alone.
const menuOnly = new Set<MenuName>(['app', 'file', 'view', 'export']);

/** The action of a key the page handles itself, so main tells the menu to ignore it. In a text field the clipboard keys go to the menu,
 * and Paste always does: only a native paste gives the page the paste event that carries a copied picture. */
export const pageShortcut = (input: ShortcutInput, isMac: boolean, textFocus = false): MenuActionId | null =>
  menuActions.find(
    (action: MenuAction) =>
      !menuOnly.has(action.menu) &&
      action.id !== 'edit.paste' &&
      !(textFocus && action.menu === 'clipboard') &&
      shortcutKeys(action, isMac).some((accelerator) => matches(accelerator, input, isMac)),
  )?.id ?? null;

export type KeyName = Extract<keyof typeof en, `key.${string}`>;

const macGlyphs: Partial<Record<string, string>> = { delete: '⌦', backspace: '⌫', escape: '⎋', esc: '⎋' };
const otherNames: Partial<Record<string, KeyName>> = { delete: 'key.delete', escape: 'key.escape', esc: 'key.escape', backspace: 'key.backspace' };
const arrows: Partial<Record<string, string>> = { left: '←', right: '→', up: '↑', down: '↓' };

/** An accelerator as the platform writes it: "⇧⌘Z" on macOS, "Ctrl+Shift+Z" elsewhere, with the words on the keys from `keyText`. */
export const formatAccelerator = (accelerator: string, isMac: boolean, keyText: (key: KeyName) => string = (key) => en[key]): string => {
  const parts = accelerator.split(/\+(?!$)/);
  const name = parts.pop() ?? '';
  const lower = name.toLowerCase();
  const has = (modifier: string): boolean => parts.some((part) => part.toLowerCase() === modifier);
  const word = otherNames[lower];
  const keyName = arrows[lower] ?? (isMac ? macGlyphs[lower] : word && keyText(word)) ?? (lower === 'plus' ? '+' : name.length === 1 ? name.toUpperCase() : name);
  if (isMac) return `${has('ctrl') ? '⌃' : ''}${has('alt') ? '⌥' : ''}${has('shift') ? '⇧' : ''}${has('cmdorctrl') ? '⌘' : ''}${keyName}`;
  const modifiers = [has('ctrl') || has('cmdorctrl') ? keyText('key.control') : '', has('alt') ? keyText('key.alt') : '', has('shift') ? keyText('key.shift') : ''].filter(Boolean);
  return [...modifiers, keyName].join('+');
};
