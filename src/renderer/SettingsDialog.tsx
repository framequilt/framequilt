import { X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Appearance, Settings, SettingsPatch } from '../shared/ipc';
import { languages } from '../shared/locales/catalogs';

const appearances = ['system', 'dark', 'light'] as const satisfies readonly Appearance[];

type Props = {
  open: boolean;
  settings: Settings | null;
  error: string | null;
  onChange: (patch: SettingsPatch) => void;
  onClose: () => void;
};

export const SettingsDialog = ({ open, settings, error, onChange, onClose }: Props) => {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);

  // A layout effect shows or closes the element in the same commit as `open`, which the close check below relies on.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  return (
    // close arrives a frame after the dialog closes and may follow a reopen, so it counts only while the dialog should be open.
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby="settings-title"
      onCancel={onClose}
      onClose={() => {
        if (open && !dialog.current?.open) onClose();
      }}
    >
      <header className="dialog-header">
        <h2 id="settings-title">{t('settings.title')}</h2>
        <button type="button" className="icon-button" aria-label={t('settings.close')} onClick={onClose}>
          <X size={16} strokeWidth={2} />
        </button>
      </header>
      <fieldset className="field">
        <legend className="section-label">{t('settings.appearance')}</legend>
        <div className="segmented">
          {appearances.map((value) => (
            <label key={value} className="segment">
              <input
                type="radio"
                name="appearance"
                value={value}
                checked={settings?.appearance === value}
                onChange={() => {
                  onChange({ appearance: value });
                }}
              />
              <span>{t(`settings.appearance.${value}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label className="section-label" htmlFor="settings-language">
          {t('settings.language')}
        </label>
        <select
          id="settings-language"
          className="select"
          value={settings?.language ?? 'en'}
          onChange={(event) => {
            onChange({ language: event.target.value });
          }}
        >
          {languages.map((language) => (
            <option key={language} value={language}>
              {new Intl.DisplayNames([language], { type: 'language' }).of(language)}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </dialog>
  );
};
