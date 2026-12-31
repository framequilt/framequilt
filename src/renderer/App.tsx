import { Keyboard, PanelRightClose, PanelRightOpen, Settings as SettingsIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { IpcErrorCode, Result, Settings, SettingsPatch } from '../shared/ipc';
import type { Layer } from '../shared/model/types';
import { pageShortcut, type MenuActionId } from '../shared/menu';
import { LiveRegion } from './announce';
import { canAct, type LayerAction } from './canvas/actions';
import { Canvas, type CanvasHandle } from './canvas/Canvas';
import { textDirection } from './direction';
import { useEditorState, useEditorStore } from './editor';
import { clipOf, pasteCommand } from './clipboard';
import { endCanvasHold, followFocus } from './focus-after-removal';
import { HistoryControls } from './HistoryControls';
import { InspectorPanel } from './InspectorPanel';
import { useHistoryNames } from './history-names';
import { ProjectTitle } from './ProjectTitle';
import { pushRecent, recentColourLimit, recentFontLimit, RecentsContext, type Recents } from './recents';
import { SectionPanel } from './SectionPanel';
import { SettingsDialog } from './SettingsDialog';
import { ShortcutsDialog } from './ShortcutsDialog';
import { SizeGroupSwitcher } from './SizeGroupSwitcher';
import { SlidePickProvider } from './slide-pick';
import { UploadsProvider } from './uploads';
import { isTextField, ownsArrows } from './text-field';

// Only actions whose feature exists are enabled; main forgets this on reload, so it is sent on every load.
const supportedActions: MenuActionId[] = ['settings.open', 'view.zoomIn', 'view.zoomOut', 'view.zoomFit', 'view.toggleGuides', 'view.toggleSnap', 'edit.selectAll', 'help.shortcuts'];

const layerActions: Partial<Record<MenuActionId, LayerAction>> = {
  'edit.duplicate': 'duplicate',
  'edit.delete': 'delete',
  'edit.group': 'group',
  'edit.ungroup': 'ungroup',
  'layer.forward': 'forward',
  'layer.backward': 'backward',
  'layer.front': 'front',
  'layer.back': 'back',
  'layer.toggleHidden': 'hide',
  'layer.toggleLocked': 'lock',
};

const nudges = { 'nudge.left': 'left', 'nudge.right': 'right', 'nudge.up': 'up', 'nudge.down': 'down' } as const;

// Every action whose feature exists; the menu enables these when they apply, and the shortcuts dialog marks the rest.
const availableActions: ReadonlySet<MenuActionId> = new Set<MenuActionId>([
  ...supportedActions,
  ...(Object.keys(layerActions) as MenuActionId[]),
  ...(Object.keys(nudges) as MenuActionId[]),
  'edit.undo',
  'edit.redo',
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.deselect',
]);

// Undo, redo and select all reach a text field as its own commands.
const textCommands: Partial<Record<MenuActionId, 'undo' | 'redo' | 'selectAll'>> = { 'edit.undo': 'undo', 'edit.redo': 'redo', 'edit.selectAll': 'selectAll' };

const isMac = navigator.userAgent.includes('Macintosh');

// While a modal dialog is open the editor behind it takes no shortcuts.
const modalOpen = (): boolean => document.querySelector('dialog:modal') !== null;

const errorKeys = { 'invalid-payload': 'error.invalidPayload', internal: 'error.internal' } as const satisfies Record<IpcErrorCode, string>;

export const App = () => {
  const { t, i18n } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [clip, setClip] = useState<Layer[]>([]);
  const clipRef = useRef(clip);
  clipRef.current = clip;
  const savesWaiting = useRef(0);

  // An answer holds all settings, without the changes main has yet to save; the answer to the last of those has them all.
  const showSaved = useCallback((saved: Settings): void => {
    if (savesWaiting.current === 0) setSettings(saved);
  }, []);
  const applySettings = useCallback(
    (result: Result<Settings>): void => {
      if (!result.ok) {
        setSettingsError(t(errorKeys[result.error.code]));
        return;
      }
      setSettingsError(null);
      showSaved(result.value);
    },
    [t, showSaved],
  );

  useEffect(() => {
    void window.framequilt.getVersion().then((result) => {
      if (result.ok) setVersion(result.value);
    });
    void window.framequilt.getSettings().then(applySettings);
  }, [applySettings]);

  const store = useEditorStore();
  const state = useEditorState();
  const { selection } = state;
  const canvas = useRef<CanvasHandle>(null);
  const follow = useRef<(() => void) | null>(null);
  // Any command can take away or disable the focused control. The store reports a change before it is drawn.
  useEffect(() => store.subscribe(() => { follow.current = followFocus(); }), [store]);
  const stepping = useRef(false);
  // The ids, because every edit writes the array again; undo and redo bring back a selection that nobody chose just now.
  const selectionKey = selection.join();
  useEffect(
    () => () => {
      if (!stepping.current) endCanvasHold();
    },
    [selectionKey],
  );
  // An effect, so a popover that closed has given the focus back first. React runs the effects of a store change with its draw, before the next key.
  useEffect(() => {
    follow.current?.();
    follow.current = null;
  }, [state]);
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
  const enabledLayerActions = (Object.entries(layerActions) as [MenuActionId, LayerAction][])
    .filter(([, action]) => canAct(state, action))
    .map(([id]) => id)
    .join(' ');
  useEffect(() => {
    const has = selection.length > 0;
    const enabled: MenuActionId[] = [
      ...supportedActions,
      ...(enabledLayerActions === '' ? [] : (enabledLayerActions.split(' ') as MenuActionId[])),
      ...(canUndo || typing ? ['edit.undo' as const] : []),
      ...(canRedo || typing ? ['edit.redo' as const] : []),
      ...(has || typing ? ['edit.cut' as const, 'edit.copy' as const] : []),
      // A copied picture can always be pasted, and only the page's paste event can tell whether the clipboard holds one.
      'edit.paste',
      ...(has ? ['edit.deselect' as const, ...(Object.keys(nudges) as (keyof typeof nudges)[])] : []),
    ];
    const labels = typing ? {} : { 'edit.undo': historyNames.undo, 'edit.redo': historyNames.redo };
    void window.framequilt.setMenuState({ enabled: enabled.filter((id) => availableActions.has(id)), labels, textFocus: typing });
  }, [canUndo, canRedo, typing, historyNames.undo, historyNames.redo, selection.length, enabledLayerActions]);

  const paste = useCallback(() => {
    if (clipRef.current.length > 0) store.dispatch(pasteCommand(store.getState(), clipRef.current));
  }, [store]);

  useEffect(() => {
    const copy = (): boolean => {
      const copied = clipOf(store.getState());
      if (copied.length > 0) setClip(copied);
      return copied.length > 0;
    };
    const stepHistory = (step: () => void): void => {
      const slide = document.activeElement?.closest('.strip-slide');
      stepping.current = true;
      flushSync(step);
      stepping.current = false;
      if (slide?.isConnected === false) canvas.current?.focusCurrentSlide();
    };
    // Every editing action, from a key or the menu, takes this path; `large` is a Shift nudge.
    const run = (id: MenuActionId, large: boolean): void => {
      const textCommand = textCommands[id];
      if (isTextField(document.activeElement)) {
        // Typing has its own undo; the platform offers no other way to ask a field for it.
        // eslint-disable-next-line @typescript-eslint/no-deprecated
        if (textCommand) document.execCommand(textCommand);
        return;
      }
      if (id === 'settings.open') setSettingsOpen(true);
      if (modalOpen()) return;
      const layerAction = layerActions[id];
      if (layerAction) canvas.current?.act(layerAction);
      if (id in nudges) canvas.current?.nudge(nudges[id as keyof typeof nudges], large);
      switch (id) {
        case 'edit.undo':
          stepHistory(store.undo);
          break;
        case 'edit.redo':
          stepHistory(store.redo);
          break;
        case 'edit.selectAll':
          store.dispatch({ type: 'selectAll' });
          // A choice also when every layer was selected already, which changes no id.
          endCanvasHold();
          break;
        case 'edit.deselect':
          store.dispatch({ type: 'clearSelection' });
          break;
        case 'edit.copy':
          copy();
          break;
        case 'edit.cut':
          if (copy()) store.dispatch({ type: 'deleteLayers', layerIds: store.getState().selection, label: 'history.cut' });
          break;
        case 'help.shortcuts':
          setShortcutsOpen(true);
          break;
        case 'view.toggleSnap':
          canvas.current?.toggleSnap();
          break;
        case 'view.zoomIn':
          canvas.current?.zoomIn();
          break;
        case 'view.zoomOut':
          canvas.current?.zoomOut();
          break;
        case 'view.zoomFit':
          canvas.current?.zoomFit();
          break;
        case 'view.toggleGuides':
          canvas.current?.toggleGuides();
          break;
        default:
          break;
      }
    };
    // Main tells the menu to ignore the keys the page handles, so this handler is the one path for them; a focused part of
    // the page that used the key already (the strip, the layer tree, a menu) has marked it handled.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const id = pageShortcut({ key: event.key, control: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey }, isMac);
      if (!id) return;
      // The target, because a field may give up focus on its own key (Escape) before the key gets here.
      const target = event.target instanceof Element ? event.target : null;
      const typing = isTextField(target) || isTextField(document.activeElement);
      if (typing ? textCommands[id] === undefined : modalOpen()) return;
      if (id in nudges && ownsArrows(target)) return;
      event.preventDefault();
      run(id, event.shiftKey);
    };
    window.addEventListener('keydown', onKeyDown);
    const stopMenu = window.framequilt.onMenuAction((id) => {
      run(id, false);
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
    savesWaiting.current += 1;
    void window.framequilt.setSettings(patch).then((result) => {
      savesWaiting.current -= 1;
      applySettings(result);
      if (result.ok) return;
      void window.framequilt.getSettings().then((saved) => {
        if (saved.ok) showSaved(saved.value);
      });
    });
  };

  const recentColours = settings?.recentColours ?? [];
  const recentFonts = settings?.recentFonts ?? [];
  const recents: Recents = {
    colours: recentColours,
    fonts: recentFonts,
    // Before the saved lists are here, a new one would replace them with the pick alone.
    addColour: (colour) => {
      if (settings) changeSettings({ recentColours: pushRecent(recentColours, colour, recentColourLimit) });
    },
    addFont: (fontId) => {
      if (settings) changeSettings({ recentFonts: pushRecent(recentFonts, fontId, recentFontLimit) });
    },
  };

  const InspectorToggleIcon = inspectorOpen ? PanelRightClose : PanelRightOpen;

  return (
    <UploadsProvider onPasteLayers={paste}>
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
          <SizeGroupSwitcher />
          <div className="top-bar-actions">
            <button
              type="button"
              className="icon-button"
              aria-label={t('shortcuts.open')}
              title={t('shortcuts.open')}
              aria-haspopup="dialog"
              onClick={() => {
                setShortcutsOpen(true);
              }}
            >
              <Keyboard size={20} strokeWidth={1.75} />
            </button>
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
        <SlidePickProvider>
          <RecentsContext value={recents}>
            <SectionPanel />
          </RecentsContext>
          <Canvas ref={canvas} canPaste={clip.length > 0} onPaste={paste} />
        </SlidePickProvider>
        <aside id="inspector" className="inspector" aria-labelledby="inspector-title" hidden={!inspectorOpen} tabIndex={-1}>
          <h2 id="inspector-title" className="section-label">
            {t('inspector.title')}
          </h2>
          <RecentsContext value={recents}>
            <InspectorPanel />
          </RecentsContext>
        </aside>
        <ShortcutsDialog
          open={shortcutsOpen}
          isMac={isMac}
          available={availableActions}
          onClose={() => {
            setShortcutsOpen(false);
          }}
        />
        <LiveRegion />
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
    </UploadsProvider>
  );
};
