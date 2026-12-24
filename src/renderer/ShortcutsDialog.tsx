import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { formatAccelerator, menuActions, shortcutKeys, type MenuActionId, type MenuName } from '../shared/menu';

/** `available` holds the actions whose feature exists; the others are listed with a note. */
type Props = { open: boolean; isMac: boolean; available: ReadonlySet<MenuActionId>; onClose: () => void };

// Dialog sections in reading order, each gathering menu groups of the shared table.
const sections: { id: 'edit' | 'arrange' | 'view' | 'file'; menus: MenuName[] }[] = [
  { id: 'edit', menus: ['history', 'clipboard', 'select', 'edit', 'group', 'layer'] },
  { id: 'arrange', menus: ['arrange', 'nudge'] },
  { id: 'view', menus: ['view'] },
  { id: 'file', menus: ['file', 'export', 'app', 'help'] },
];

export const ShortcutsDialog = ({ open, isMac, available, onClose }: Props) => {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  // Escape fires cancel at once but close a task later, so an action arriving between them would be undone by the late close.
  return (
    <dialog ref={dialog} className="settings-dialog shortcuts-dialog" aria-labelledby="shortcuts-title" onCancel={onClose} onClose={onClose}>
      <header className="dialog-header">
        <h2 id="shortcuts-title">{t('shortcuts.title')}</h2>
        <button type="button" className="icon-button" aria-label={t('shortcuts.close')} onClick={onClose}>
          <X size={16} strokeWidth={2} />
        </button>
      </header>
      <div className="shortcuts-body">
        {sections.map((section) => (
          <section key={section.id} className="shortcuts-section" aria-labelledby={`shortcuts-${section.id}`}>
            <h3 id={`shortcuts-${section.id}`} className="section-label">
              {t(`shortcuts.section.${section.id}`)}
            </h3>
            <dl className="shortcuts-list">
              {menuActions
                .filter((action) => section.menus.includes(action.menu))
                .map((action) => (
                  <div key={action.id} className="shortcut-row" data-action={action.id} data-available={available.has(action.id)}>
                    <dt>
                      {t(action.labelKey)}
                      {!available.has(action.id) && <span className="shortcut-note">{t('shortcuts.notYet')}</span>}
                    </dt>
                    <dd>
                      {shortcutKeys(action, isMac).map((accelerator) => (
                        <kbd key={accelerator}>{formatAccelerator(accelerator, isMac)}</kbd>
                      ))}
                    </dd>
                  </div>
                ))}
            </dl>
            {section.id === 'arrange' && <p className="section-hint">{t('shortcuts.nudgeHint')}</p>}
          </section>
        ))}
      </div>
    </dialog>
  );
};
