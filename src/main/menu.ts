import type { MenuItemConstructorOptions } from 'electron';
import { menuActions, type MenuActionId, type MenuName } from '../shared/menu';
import { t } from './i18n';

type MenuOptions = { isMac: boolean; isDev: boolean; appName: string; onAction: (id: MenuActionId) => void };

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

export const buildMenuTemplate = ({ isMac, isDev, appName, onAction }: MenuOptions): MenuItemConstructorOptions[] => {
  const items = (menu: MenuName) => actionItems(menu, onAction);
  const appMenu: MenuItemConstructorOptions = {
    label: appName,
    submenu: [
      { role: 'about' },
      separator,
      ...items('app'),
      separator,
      { role: 'services' },
      separator,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      separator,
      { role: 'quit' },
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
        ...(isMac ? [{ role: 'close' } as const] : [...items('app'), separator, { role: 'quit' } as const]),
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
    { label: t('menu.view'), submenu: [...items('view'), separator, { role: 'togglefullscreen' }, ...devItems] },
    { label: t('menu.export'), submenu: items('export') },
    { label: t('menu.help'), submenu: [...items('help'), ...(isMac ? [] : [separator, { role: 'about' } as const])] },
  ];
};
