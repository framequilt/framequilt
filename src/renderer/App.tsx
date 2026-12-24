import { LayoutGrid, MousePointer2, PanelRightClose, PanelRightOpen, Settings as SettingsIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IpcErrorCode, Result, Settings, SettingsPatch } from '../shared/ipc';
import type { MenuActionId } from '../shared/menu';
import { textDirection } from './direction';
import { EmptyState } from './EmptyState';
import { SectionPanel } from './SectionPanel';
import { SettingsDialog } from './SettingsDialog';

// Only actions whose feature exists are enabled; main forgets this on reload, so it is sent on every load.
const supportedActions: MenuActionId[] = ['settings.open'];

const errorKeys = { 'invalid-payload': 'error.invalidPayload', internal: 'error.internal' } as const satisfies Record<IpcErrorCode, string>;

export const App = () => {
  const { t, i18n } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  const applySettings = useCallback(
    (result: Result<Settings>): void => {
      if (!result.ok) {
        setSettingsError(t(errorKeys[result.error.code]));
        return;
      }
      setSettingsError(null);
      setSettings(result.value);
    },
    [t],
  );

  useEffect(() => {
    void window.framequilt.getVersion().then((result) => {
      if (result.ok) setVersion(result.value);
    });
    void window.framequilt.getSettings().then(applySettings);
  }, [applySettings]);

  useEffect(() => {
    void window.framequilt.setMenuState({ enabled: supportedActions });
    return window.framequilt.onMenuAction((id) => {
      if (id === 'settings.open') setSettingsOpen(true);
    });
  }, []);

  const language = settings?.language ?? 'en';
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = textDirection(language);
    void i18n.changeLanguage(language);
  }, [i18n, language]);

  // Shown at once so controls do not snap back while main saves; a failed save reloads what main holds.
  const changeSettings = (patch: SettingsPatch): void => {
    setSettings((current) => current && { ...current, ...patch });
    void window.framequilt.setSettings(patch).then((result) => {
      applySettings(result);
      if (result.ok) return;
      void window.framequilt.getSettings().then((saved) => {
        if (saved.ok) setSettings(saved.value);
      });
    });
  };

  const InspectorToggleIcon = inspectorOpen ? PanelRightClose : PanelRightOpen;

  return (
    <div className="shell" data-inspector={inspectorOpen ? 'open' : 'closed'}>
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <h1>{t('app.name')}</h1>
          {version && (
            <p className="brand-version" data-testid="app-version">
              {t('app.version', { version })}
            </p>
          )}
        </div>
        <div className="top-bar-actions">
          <button
            type="button"
            className="icon-button"
            aria-label={t(inspectorOpen ? 'shell.hideInspector' : 'shell.showInspector')}
            aria-expanded={inspectorOpen}
            aria-controls="inspector"
            onClick={() => {
              setInspectorOpen((open) => !open);
            }}
          >
            <InspectorToggleIcon size={20} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('shell.settings')}
            aria-haspopup="dialog"
            onClick={() => {
              setSettingsOpen(true);
            }}
          >
            <SettingsIcon size={20} strokeWidth={1.75} />
          </button>
        </div>
      </header>
      <SectionPanel />
      <main className="canvas" aria-label={t('canvas.label')}>
        <div className="canvas-empty">
          <div className="stitch-strip" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <EmptyState icon={LayoutGrid} title={t('canvas.emptyTitle')} body={t('canvas.emptyBody')} />
        </div>
      </main>
      <aside id="inspector" className="inspector" aria-labelledby="inspector-title" hidden={!inspectorOpen}>
        <h2 id="inspector-title" className="section-label">
          {t('inspector.title')}
        </h2>
        <EmptyState icon={MousePointer2} title={t('inspector.emptyTitle')} body={t('inspector.emptyBody')} />
      </aside>
      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        error={settingsError}
        onChange={changeSettings}
        onClose={() => {
          setSettingsOpen(false);
        }}
      />
    </div>
  );
};
