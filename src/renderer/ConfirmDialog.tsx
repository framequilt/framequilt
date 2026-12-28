import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

type Props = { title: string; confirm: string; onConfirm: () => void; onCancel: () => void; children: ReactNode };

/** Asks before something is deleted. Mounted only while the question is open. */
export const ConfirmDialog = ({ title, confirm, onConfirm, onCancel, children }: Props) => {
  const { t } = useTranslation();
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

  return (
    <dialog
      ref={dialog}
      className="settings-dialog confirm-dialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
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
      <h2 id="confirm-title" className="confirm-title">
        {title}
      </h2>
      <div id="confirm-body" className="confirm-body">
        {children}
      </div>
      <div className="dialog-actions">
        <button ref={cancel} type="button" className="action-button" onClick={onCancel}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="action-button danger-button" onClick={onConfirm}>
          {confirm}
        </button>
      </div>
    </dialog>
  );
};
