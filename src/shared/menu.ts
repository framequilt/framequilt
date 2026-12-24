// "app" items sit in the macOS app menu and at the end of File elsewhere; "history" items open the Edit menu.
export type MenuName = 'app' | 'file' | 'history' | 'edit' | 'view' | 'export' | 'help';

export const menuActions = [
  { id: 'project.new', labelKey: 'action.project.new', accelerator: 'CmdOrCtrl+N', menu: 'file' },
  { id: 'project.open', labelKey: 'action.project.open', accelerator: 'CmdOrCtrl+O', menu: 'file' },
  { id: 'project.save', labelKey: 'action.project.save', accelerator: 'CmdOrCtrl+S', menu: 'file' },
  { id: 'project.saveAs', labelKey: 'action.project.saveAs', accelerator: 'CmdOrCtrl+Shift+S', menu: 'file' },
  { id: 'export', labelKey: 'action.export', accelerator: 'CmdOrCtrl+E', menu: 'export' },
  { id: 'edit.undo', labelKey: 'action.edit.undo', accelerator: 'CmdOrCtrl+Z', menu: 'history' },
  { id: 'edit.redo', labelKey: 'action.edit.redo', accelerator: 'Shift+CmdOrCtrl+Z', menu: 'history' },
  { id: 'edit.duplicate', labelKey: 'action.edit.duplicate', accelerator: 'CmdOrCtrl+D', menu: 'edit' },
  { id: 'edit.delete', labelKey: 'action.edit.delete', accelerator: 'Delete', menu: 'edit' },
  { id: 'edit.group', labelKey: 'action.edit.group', accelerator: 'CmdOrCtrl+G', menu: 'edit' },
  { id: 'view.zoomIn', labelKey: 'action.view.zoomIn', accelerator: 'CmdOrCtrl+Plus', menu: 'view' },
  { id: 'view.zoomOut', labelKey: 'action.view.zoomOut', accelerator: 'CmdOrCtrl+-', menu: 'view' },
  { id: 'view.zoomFit', labelKey: 'action.view.zoomFit', accelerator: 'CmdOrCtrl+0', menu: 'view' },
  { id: 'view.toggleGuides', labelKey: 'action.view.toggleGuides', accelerator: 'CmdOrCtrl+;', menu: 'view' },
  { id: 'settings.open', labelKey: 'action.settings.open', accelerator: 'CmdOrCtrl+,', menu: 'app' },
  { id: 'help.shortcuts', labelKey: 'action.help.shortcuts', accelerator: '?', menu: 'help' },
] as const satisfies readonly { id: string; labelKey: string; accelerator: string; menu: MenuName }[];

export type MenuActionId = (typeof menuActions)[number]['id'];

/** Actions whose menu label the page may replace, such as "Undo Move". */
export const labelledMenuActions = ['edit.undo', 'edit.redo'] as const satisfies readonly MenuActionId[];

export type ShortcutInput = { key: string; control: boolean; meta: boolean; alt: boolean; shift: boolean };

/**
 * Undo and redo keys the page handles itself, so main tells the menu to ignore them and a press acts once.
 * macOS uses Cmd+Z and Cmd+Shift+Z; elsewhere Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y.
 */
export const pageShortcut = (input: ShortcutInput, isMac: boolean): 'undo' | 'redo' | null => {
  const command = isMac ? input.meta && !input.control : input.control && !input.meta;
  if (!command || input.alt) return null;
  const key = input.key.toLowerCase();
  if (key === 'z') return input.shift ? 'redo' : 'undo';
  return key === 'y' && !isMac && !input.shift ? 'redo' : null;
};
