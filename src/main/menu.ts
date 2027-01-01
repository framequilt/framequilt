import type { MenuItemConstructorOptions } from 'electron';
import { menuActions, type MenuActionId, type MenuName } from '../shared/menu';
import { t } from './i18n';

type MenuOptions = { isMac: boolean; isWindows?: boolean; isDev: boolean; appName: string; onAction: (id: MenuActionId) => void };

const separator: MenuItemConstructorOptions = { type: 'separator' };

// App actions start disabled; the renderer enables the ones it can handle through menu:setState.
const actionItems = (menu: MenuName, onAction: (id: MenuActionId) => void): MenuItemConstructorOptions[] =>
  menuActions
    .filter((action) => action.menu === menu)
    .map((action) => ({
      id: action.id,
      label: t(action.labelKey),
      accelerator: action.accelerator,
      enabled: false,
      click: () => {
        onAction(action.id);
      },
    }));

export const buildMenuTemplate = ({ isMac, isWindows = false, isDev, appName, onAction }: MenuOptions): MenuItemConstructorOptions[] => {
  const items = (menu: MenuName) => actionItems(menu, onAction);
  // Electron names these items in English whatever the language, so each one gets its own label.
  const about: MenuItemConstructorOptions = { role: 'about', label: isMac || isWindows ? t('menu.role.about', { app: appName }) : t('menu.role.aboutPlain') };
  const quit: MenuItemConstructorOptions = { role: 'quit', label: isMac ? t('menu.role.quitApp', { app: appName }) : t(isWindows ? 'menu.role.exit' : 'menu.role.quit') };
  const appMenu: MenuItemConstructorOptions = {
    label: appName,
    submenu: [
      about,
      separator,
      ...items('app'),
      separator,
      { role: 'services', label: t('menu.role.services') },
      separator,
      { role: 'hide', label: t('menu.role.hide', { app: appName }) },
      { role: 'hideOthers', label: t('menu.role.hideOthers') },
      { role: 'unhide', label: t('menu.role.showAll') },
      separator,
      quit,
    ],
  };
  const devItems: MenuItemConstructorOptions[] = isDev
    ? [separator, { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }]
    : [];
  return [
    ...(isMac ? [appMenu] : []),
    {
      label: t('menu.file'),
      submenu: [
        ...items('file'),
        separator,
        ...(isMac ? [{ role: 'close', label: t('menu.role.closeWindow') } as const] : [...items('app'), separator, quit]),
      ],
    },
    {
      label: t('menu.edit'),
      submenu: [
        ...items('history'),
        separator,
        ...items('clipboard'),
        ...items('select'),
        separator,
        ...items('edit'),
        separator,
        ...items('group'),
        separator,
        { label: t('menu.arrange'), submenu: items('arrange') },
        { label: t('menu.nudge'), submenu: items('nudge') },
        separator,
        ...items('layer'),
      ],
    },
    { label: t('menu.view'), submenu: [...items('view'), separator, { role: 'togglefullscreen', label: t('menu.role.fullScreen') }, ...devItems] },
    { label: t('menu.export'), submenu: items('export') },
    { label: t('menu.help'), submenu: [...items('help'), ...(isMac ? [] : [separator, about])] },
  ];
};
