import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { AssetUse } from './state/assets';

type Props = { name: string; uses: AssetUse[]; onConfirm: () => void; onCancel: () => void };

/** Asks before deleting an image that slides use, naming what each slide loses. Mounted only while the question is open. */
export const DeleteAssetDialog = ({ name, uses, onConfirm, onCancel }: Props) => {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  // A modal dialog keeps focus inside itself and turns Escape into cancel; the safe answer has focus first.
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    cancel.current?.focus();
    return () => {
      node.close();
    };
  }, []);

  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const losses = (use: AssetUse): string =>
    list.format([
      ...(use.layers > 0 ? [t('uploads.delete.layers', { count: use.layers })] : []),
      ...(use.screenshots > 0 ? [t('uploads.delete.screenshots', { count: use.screenshots })] : []),
      ...(use.background ? [t('uploads.delete.background')] : []),
    ]);

  return (
    <dialog
      ref={dialog}
      className="settings-dialog delete-asset-dialog"
      aria-labelledby="delete-asset-title"
      aria-describedby="delete-asset-body"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={(event) => {
        // A modal dialog alone may let Tab leave it for the window; this keeps the two answers in a loop.
        if (event.key !== 'Tab') return;
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
        if (document.activeElement !== edge) return;
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
      }}
    >
      <h2 id="delete-asset-title" className="delete-asset-title">
        {t('uploads.delete.title', { name })}
      </h2>
      <div id="delete-asset-body" className="delete-asset-body">
        <p>{t('uploads.delete.usedOn', { count: uses.length })}</p>
        <ul className="delete-asset-uses">
          {uses.map((use) => (
            <li key={use.slideId}>
              <span className="delete-asset-slide">{use.slideName}</span>
              <span className="delete-asset-loss">{losses(use)}</span>
            </li>
          ))}
        </ul>
        <p className="delete-asset-undo">{t('uploads.delete.undo')}</p>
      </div>
      <div className="dialog-actions">
        <button ref={cancel} type="button" className="action-button" onClick={onCancel}>
          {t('uploads.delete.cancel')}
        </button>
        <button type="button" className="action-button danger-button" onClick={onConfirm}>
          {t('uploads.delete.confirm')}
        </button>
      </div>
    </dialog>
  );
};
