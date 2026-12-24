// "app" items sit in the macOS app menu and at the end of File elsewhere.
export type MenuName = 'app' | 'file' | 'edit' | 'view' | 'export' | 'help';

export const menuActions = [
  { id: 'project.new', labelKey: 'action.project.new', accelerator: 'CmdOrCtrl+N', menu: 'file' },
  { id: 'project.open', labelKey: 'action.project.open', accelerator: 'CmdOrCtrl+O', menu: 'file' },
  { id: 'project.save', labelKey: 'action.project.save', accelerator: 'CmdOrCtrl+S', menu: 'file' },
  { id: 'project.saveAs', labelKey: 'action.project.saveAs', accelerator: 'CmdOrCtrl+Shift+S', menu: 'file' },
  { id: 'export', labelKey: 'action.export', accelerator: 'CmdOrCtrl+E', menu: 'export' },
  { id: 'edit.duplicate', labelKey: 'action.edit.duplicate', accelerator: 'CmdOrCtrl+D', menu: 'edit' },
  { id: 'edit.delete', labelKey: 'action.edit.delete', accelerator: 'Delete', menu: 'edit' },
  { id: 'edit.group', labelKey: 'action.edit.group', accelerator: 'CmdOrCtrl+G', menu: 'edit' },
  { id: 'view.zoomIn', labelKey: 'action.view.zoomIn', accelerator: 'CmdOrCtrl+Plus', menu: 'view' },
  { id: 'view.zoomOut', labelKey: 'action.view.zoomOut', accelerator: 'CmdOrCtrl+-', menu: 'view' },
  { id: 'view.zoomFit', labelKey: 'action.view.zoomFit', accelerator: 'CmdOrCtrl+0', menu: 'view' },
  { id: 'settings.open', labelKey: 'action.settings.open', accelerator: 'CmdOrCtrl+,', menu: 'app' },
  { id: 'help.shortcuts', labelKey: 'action.help.shortcuts', accelerator: '?', menu: 'help' },
] as const satisfies readonly { id: string; labelKey: string; accelerator: string; menu: MenuName }[];

export type MenuActionId = (typeof menuActions)[number]['id'];
