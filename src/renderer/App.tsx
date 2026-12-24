import { MousePointer2, PanelRightClose, PanelRightOpen, Settings as SettingsIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IpcErrorCode, Result, Settings, SettingsPatch } from '../shared/ipc';
import { pageShortcut, type MenuActionId } from '../shared/menu';
import { Canvas, type CanvasHandle } from './canvas/Canvas';
import { textDirection } from './direction';
import { useEditorState, useEditorStore } from './editor';
import { EmptyState } from './EmptyState';
import { HistoryControls } from './HistoryControls';
import { useHistoryNames } from './history-names';
import { ProjectTitle } from './ProjectTitle';
import { SectionPanel } from './SectionPanel';
import { SettingsDialog } from './SettingsDialog';

// Only actions whose feature exists are enabled; main forgets this on reload, so it is sent on every load.
const supportedActions: MenuActionId[] = ['settings.open', 'view.zoomIn', 'view.zoomOut', 'view.zoomFit', 'view.toggleGuides'];

const isTextField = (element: Element | null): boolean => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;

const isMac = navigator.userAgent.includes('Macintosh');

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

  const store = useEditorStore();
  useEditorState();
  const canvas = useRef<CanvasHandle>(null);
  const historyNames = useHistoryNames();
  const canUndo = store.canUndo();
  const canRedo = store.canRedo();
  const [typing, setTyping] = useState(() => isTextField(document.activeElement));

  useEffect(() => {
    const onFocus = (): void => {
      setTyping(isTextField(document.activeElement));
    };
    // focusout fires before the next element takes focus, so wait for it.
    const onBlur = (): void => {
      queueMicrotask(onFocus);
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
    };
  }, []);

  // A text field keeps its own undo, so the items stay enabled and plain while one has focus.
  useEffect(() => {
    const enabled = [...supportedActions, ...(canUndo || typing ? ['edit.undo' as const] : []), ...(canRedo || typing ? ['edit.redo' as const] : [])];
    const labels = typing ? {} : { 'edit.undo': historyNames.undo, 'edit.redo': historyNames.redo };
    void window.framequilt.setMenuState({ enabled, labels });
  }, [canUndo, canRedo, typing, historyNames.undo, historyNames.redo]);

  useEffect(() => {
    const run = (command: 'undo' | 'redo'): void => {
      if (isTextField(document.activeElement)) {
        // Typing has its own undo; the platform offers no other way to ask a field for it.
        // eslint-disable-next-line @typescript-eslint/no-deprecated
        document.execCommand(command);
        return;
      }
      if (command === 'undo') store.undo();
      else store.redo();
    };
    // Main tells the menu to ignore these keys, so this handler is the one path for them.
    const onKeyDown = (event: KeyboardEvent): void => {
      const command = pageShortcut({ key: event.key, control: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey }, isMac);
      if (!command) return;
      event.preventDefault();
      run(command);
    };
    window.addEventListener('keydown', onKeyDown);
    const stopMenu = window.framequilt.onMenuAction((id) => {
      if (id === 'settings.open') setSettingsOpen(true);
      if (id === 'edit.undo') run('undo');
      if (id === 'edit.redo') run('redo');
      if (id === 'view.zoomIn') canvas.current?.zoomIn();
      if (id === 'view.zoomOut') canvas.current?.zoomOut();
      if (id === 'view.zoomFit') canvas.current?.zoomFit();
      if (id === 'view.toggleGuides') canvas.current?.toggleGuides();
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopMenu();
    };
  }, [store]);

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
        <ProjectTitle />
        <HistoryControls />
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
      <Canvas ref={canvas} />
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
