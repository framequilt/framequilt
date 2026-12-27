import { ArrowDown, ArrowUp, Plus, TextAlignCenter, TextAlignEnd, TextAlignStart, TriangleAlert, Type, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { formatAccelerator, pageShortcut } from '../shared/menu';
import type { Colour, Id, Layer, Shadow, TextLayer } from '../shared/model/types';
import { getSize } from '../shared/model/sizes';
import { ranges } from '../shared/ranges';
import { announce } from './announce';
import { bundledFonts } from './assets/fonts/fonts';
import { useSlideWarnings } from './canvas/slide-warnings';
import { ColourControl } from './ColourControl';
import { useEditorState, useEditorStore } from './editor';
import { EmptyState } from './EmptyState';
import { safeAreaFor } from './engine/mapping';
import { fontWeights, nearestWeight } from './font-picker';
import { FontPicker, fontName, isolateName } from './FontPicker';
import type { TreeRow } from './layer-tree';
import { newTextLayer } from './layers';
import { LayerRow } from './LayersPanel';
import { toggleMark, unclosedMarks, type Mark } from './markup-edit';
import { NumberField } from './NumberField';
import { sharedValue, type NumberRange } from './number-field';
import { followPointer } from './pointer';
import type { LayerPatch } from './state/commands';
import { overflowIds, textLabel, textOrderAfterMove, textRows } from './text-list';
import { isUserFontId } from './user-fonts';

type TextPatch = Extract<LayerPatch, { type: 'text' }>;
type RowDrag = { move: (event: globalThis.PointerEvent) => void; end: (event: globalThis.PointerEvent, commit: boolean) => void };

const isMac = navigator.userAgent.includes('Macintosh');
const markKeys: Record<Mark, string> = { '*': 'CmdOrCtrl+B', _: 'CmdOrCtrl+I' };
// CSS px the pointer must travel before a press on a row becomes a drag.
const dragSlop = 4;
const contentLimit = 20_000;

const toRange = (key: 'textSize' | 'lineHeight' | 'letterSpacing', precision: number): NumberRange => ({ min: ranges[key].min, max: ranges[key].max, step: ranges[key].step, precision });
const sizeRange = toRange('textSize', 0);
const lineHeightRange = toRange('lineHeight', 2);
const spacingRange = toRange('letterSpacing', 2);
const linesRange: NumberRange = { min: 0, max: 100, step: 1, precision: 0 };
const strokeRange: NumberRange = { min: ranges.strokeWidth.min, max: ranges.strokeWidth.max, step: 1, precision: 0 };
const blurRange: NumberRange = { min: ranges.shadowBlur.min, max: ranges.shadowBlur.max, step: 1, precision: 0 };
const offsetRange: NumberRange = { min: ranges.shadowOffset.min, max: ranges.shadowOffset.max, step: 1, precision: 0 };
const defaultShadow: Shadow = { colour: '#00000059', blur: 40, offsetX: 0, offsetY: 16 };
const defaultOutlineColour = '#000000';

const aligns: { value: TextLayer['align']; Icon: LucideIcon }[] = [
  { value: 'start', Icon: TextAlignStart },
  { value: 'center', Icon: TextAlignCenter },
  { value: 'end', Icon: TextAlignEnd },
];

const weightKeys: Partial<Record<number, `weight.${'100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900'}`>> = {
  100: 'weight.100',
  200: 'weight.200',
  300: 'weight.300',
  400: 'weight.400',
  500: 'weight.500',
  600: 'weight.600',
  700: 'weight.700',
  800: 'weight.800',
  900: 'weight.900',
};

const isText = (layer: Layer): layer is TextLayer => layer.type === 'text';
const noop = (): void => undefined;

// Null when the values differ.
const shared = <T,>(values: readonly T[]): T | null => {
  const [first] = values;
  return first !== undefined && values.every((value) => value === first) ? first : null;
};

// True, false, or 'mixed' when the layers differ.
const pressed = (values: readonly boolean[]): boolean | 'mixed' => shared(values) ?? 'mixed';

type ToggleProps = { label: string; on: boolean | 'mixed'; disabled: boolean; onPress: () => void };

const Toggle = ({ label, on, disabled, onPress }: ToggleProps) => (
  <button type="button" className="text-toggle" aria-pressed={on} disabled={disabled} onClick={onPress}>
    {label}
  </button>
);

type EditorProps = { layer: TextLayer; code: string; focusNow: boolean; onFocused: () => void };

const TextEditor = ({ layer, code, focusNow, onFocused }: EditorProps) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const field = useRef<HTMLTextAreaElement>(null);
  const burst = useRef<string | null>(null);
  const nextSelection = useRef<{ start: number; end: number } | null>(null);
  const text = layer.content[code] ?? '';
  const unclosed = useMemo(() => unclosedMarks(text), [text]);
  const [first] = unclosed;

  useEffect(() => {
    if (!focusNow) return;
    field.current?.focus();
    field.current?.select();
    onFocused();
  }, [focusNow, onFocused]);

  const historyRef = useRef<(step: 'undo' | 'redo') => void>(() => undefined);
  // React's onBeforeInput is not the native event, which alone carries the history input types the menu's Undo sends to a field.
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    const onBeforeInput = (event: InputEvent): void => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
      event.preventDefault();
      historyRef.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    node.addEventListener('beforeinput', onBeforeInput);
    return () => {
      node.removeEventListener('beforeinput', onBeforeInput);
    };
  }, []);

  useLayoutEffect(() => {
    const selection = nextSelection.current;
    if (!selection || !field.current) return;
    nextSelection.current = null;
    field.current.focus();
    field.current.setSelectionRange(selection.start, selection.end);
  });

  const write = (content: string, label: string, gestureId?: string): void => {
    store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'text', content: { ...layer.content, [code]: content } }, label, ...(gestureId === undefined ? {} : { gestureId }) });
  };

  const wrap = (mark: Mark): void => {
    const node = field.current;
    if (!node || layer.locked) return;
    const edited = toggleMark(node.value, node.selectionStart, node.selectionEnd, mark);
    if (edited.text.length > contentLimit) return;
    nextSelection.current = { start: edited.start, end: edited.end };
    // A wrap is its own step, so typing after it starts a new one.
    burst.current = null;
    write(edited.text, mark === '*' ? 'history.highlight' : 'history.accent');
  };

  const history = (step: 'undo' | 'redo'): void => {
    burst.current = null;
    if (step === 'undo') store.undo();
    else store.redo();
  };
  historyRef.current = history;

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const command = event.metaKey || event.ctrlKey;
    if (command && !event.altKey && !event.shiftKey && (event.key.toLowerCase() === 'b' || event.key.toLowerCase() === 'i')) {
      event.preventDefault();
      wrap(event.key.toLowerCase() === 'b' ? '*' : '_');
      return;
    }
    // The field's typing is in the app's history, so its undo keys step that history instead of the field's own.
    const id = pageShortcut({ key: event.key, control: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey }, isMac);
    if (id === 'edit.undo' || id === 'edit.redo') {
      event.preventDefault();
      history(id === 'edit.undo' ? 'undo' : 'redo');
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      document.getElementById(`layer-row-${layer.id}`)?.focus();
    }
  };

  const markTitle = (mark: Mark, name: string): string => t('section.text.markTitle', { name, keys: formatAccelerator(markKeys[mark], isMac) });
  const marks: { mark: Mark; name: string; colour: Colour }[] = [
    { mark: '*', name: t('section.text.highlight'), colour: layer.colours.highlight },
    { mark: '_', name: t('section.text.accent'), colour: layer.colours.accent },
  ];

  return (
    <div className="text-editor">
      <label className="field-label" htmlFor="text-wording">
        {t('section.text.wording')}
      </label>
      <textarea
        id="text-wording"
        ref={field}
        className="text-wording"
        value={text}
        dir="auto"
        rows={4}
        maxLength={contentLimit}
        spellCheck
        readOnly={layer.locked}
        aria-describedby="text-marks-hint text-unclosed"
        onFocus={() => {
          burst.current = null;
        }}
        onBlur={() => {
          burst.current = null;
        }}
        onChange={(event) => {
          burst.current ??= crypto.randomUUID();
          write(event.target.value, 'history.editText', burst.current);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="text-marks" role="group" aria-label={t('section.text.wording')}>
        {marks.map(({ mark, name, colour }) => (
          <button
            key={mark}
            type="button"
            className="action-button text-mark"
            title={markTitle(mark, name)}
            aria-keyshortcuts={markKeys[mark].replace('CmdOrCtrl', isMac ? 'Meta' : 'Control')}
            disabled={layer.locked}
            onPointerDown={(event) => {
              // Keeps the field's selection, which the wrap acts on.
              event.preventDefault();
            }}
            onClick={() => {
              wrap(mark);
            }}
          >
            <span className="text-mark-swatch" style={{ background: colour }} aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
      <p id="text-marks-hint" className="section-hint">
        {t('section.text.marks')}
      </p>
      <p id="text-unclosed" className="text-note" role="status">
        {first && t('section.text.unclosed', { count: unclosed.length, mark: first.mark, position: first.index + 1, more: unclosed.length - 1 })}
      </p>
    </div>
  );
};

type ControlsProps = { texts: TextLayer[]; editable: TextLayer[]; disabled: boolean };

const TypeControls = ({ texts, editable, disabled }: ControlsProps) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const ids = texts.map((layer) => layer.id);
  const setAll = (patch: Omit<TextPatch, 'type'>, label: string, gestureId: string = crypto.randomUUID()): void => {
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text', ...patch }, label, gestureId });
  };
  const setEach = (patch: (layer: TextLayer) => Omit<TextPatch, 'type'>, label: string, gestureId: string = crypto.randomUUID()): void => {
    for (const layer of texts) store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'text', ...patch(layer) }, label, gestureId });
  };
  const number = (read: (layer: TextLayer) => number, precision: number): number | 'mixed' => sharedValue(editable.map(read), precision) ?? 0;

  const fontId = shared(editable.map((layer) => layer.fontId));
  const imported = fontId !== null && isUserFontId(fontId);
  const family = fontId === null ? undefined : bundledFonts.find((font) => font.id === fontId);
  const weight = shared(editable.map((layer) => layer.weight));
  const weights = [...new Set([...(family ? fontWeights(family) : []), ...(weight === null ? [] : [weight])])].sort((a, b) => a - b);
  const align = shared(editable.map((layer) => layer.align));
  // Left and right come only from files and themes; they show as a note, and a press on start, centre or end replaces them.
  const fixedAlign = align === 'left' || align === 'right' ? align : null;
  const shadowOn = pressed(editable.map((layer) => layer.shadow !== undefined));
  const withShadow = editable.filter((layer) => layer.shadow !== undefined);
  const shadowOf = (layer: TextLayer): Shadow => layer.shadow ?? defaultShadow;
  const weightName = (value: number): string => {
    const key = weightKeys[value];
    return key ? t('weight.option', { name: t(key), weight: value }) : String(value);
  };

  return (
    <div className="text-controls">
      <h3 className="section-subhead">{t('section.text.type')}</h3>
      <div className="style-row">
        <FontPicker
          label={t('inspector.font')}
          value={fontId}
          disabled={disabled}
          onChange={(next) => {
            const font = bundledFonts.find((candidate) => candidate.id === next);
            setEach((layer) => ({ fontId: next, weight: font ? nearestWeight(font, layer.weight) : layer.weight }), 'history.font');
          }}
        />
      </div>
      <label className="text-field">
        <span className="field-label">{t('section.text.weight')}</span>
        <select
          className="text-select"
          value={weight ?? ''}
          disabled={disabled || imported || fontId === null}
          aria-describedby={imported ? 'text-one-face' : undefined}
          onChange={(event) => {
            setAll({ weight: Number(event.target.value) }, 'history.weight');
          }}
        >
          {weight === null && (
            <option value="" disabled>
              {t('field.mixed')}
            </option>
          )}
          {weights.map((value) => (
            <option key={value} value={value}>
              {weightName(value)}
            </option>
          ))}
        </select>
        {imported && (
          <span id="text-one-face" className="section-hint">
            {t('section.text.oneFace')}
          </span>
        )}
      </label>
      <NumberField
        label={t('section.text.size')}
        unit={t('unit.px')}
        value={number((layer) => layer.size, 0)}
        range={sizeRange}
        defaultValue={ranges.textSize.default}
        slider
        disabled={disabled}
        onChange={(size, gestureId) => {
          setAll({ size }, 'history.textSize', gestureId);
        }}
      />
      <NumberField
        label={t('section.text.lineHeight')}
        unit={t('unit.times')}
        value={number((layer) => layer.lineHeight, 2)}
        range={lineHeightRange}
        defaultValue={ranges.lineHeight.default}
        slider
        disabled={disabled}
        onChange={(lineHeight, gestureId) => {
          setAll({ lineHeight }, 'history.lineHeight', gestureId);
        }}
      />
      <NumberField
        label={t('section.text.letterSpacing')}
        unit={t('unit.em')}
        value={number((layer) => layer.letterSpacing, 2)}
        range={spacingRange}
        defaultValue={ranges.letterSpacing.default}
        slider
        disabled={disabled}
        onChange={(letterSpacing, gestureId) => {
          setAll({ letterSpacing }, 'history.letterSpacing', gestureId);
        }}
      />
      <div className="text-field">
        <span id="text-align-label" className="field-label">
          {t('section.text.align')}
        </span>
        <div className="text-aligns" role="group" aria-labelledby="text-align-label" aria-describedby={fixedAlign ? 'text-align-fixed' : undefined}>
          {aligns.map(({ value, Icon }) => (
            <button
              key={value}
              type="button"
              className="flip-toggle"
              aria-pressed={align === value}
              aria-label={t(`section.text.align.${value}`)}
              title={t(`section.text.align.${value}`)}
              disabled={disabled}
              onClick={() => {
                setAll({ align: value }, 'history.textAlign');
              }}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ))}
        </div>
        {fixedAlign && (
          <span id="text-align-fixed" className="section-hint">
            {t(`section.text.align.${fixedAlign}`)}
          </span>
        )}
      </div>
      <div className="text-field">
        <span className="field-label">{t('section.text.colours')}</span>
        <div className="text-colours">
          {(['base', 'highlight', 'accent'] as const).map((key) => (
            <ColourControl
              key={key}
              label={t(`section.text.colour.${key}`)}
              value={shared(editable.map((layer) => layer.colours[key].toUpperCase()))}
              allowAlpha
              disabled={disabled}
              onChange={(colour, gestureId) => {
                setEach((layer) => ({ colours: { ...layer.colours, [key]: colour } }), key === 'base' ? 'history.textColour' : `history.${key}Colour`, gestureId);
              }}
            />
          ))}
        </div>
      </div>
      <div className="text-toggles">
        <Toggle
          label={t('section.text.autoFit')}
          on={pressed(editable.map((layer) => layer.autoFit))}
          disabled={disabled}
          onPress={() => {
            setAll({ autoFit: !editable.every((layer) => layer.autoFit) }, 'history.autoFit');
          }}
        />
        <Toggle
          label={t('section.text.uppercase')}
          on={pressed(editable.map((layer) => layer.uppercase === true))}
          disabled={disabled}
          onPress={() => {
            setAll({ uppercase: !editable.every((layer) => layer.uppercase === true) }, 'history.uppercase');
          }}
        />
        <Toggle
          label={t('section.text.shadow')}
          on={shadowOn}
          disabled={disabled}
          onPress={() => {
            if (shadowOn === true) store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text' }, unset: ['shadow'], label: 'history.shadow' });
            else setEach((layer) => ({ shadow: shadowOf(layer) }), 'history.shadow');
          }}
        />
      </div>
      <div className="text-field">
        <NumberField
          label={t('section.text.maxLines')}
          unit={t('unit.lines')}
          value={number((layer) => layer.maxLines ?? 0, 0)}
          range={linesRange}
          defaultValue={0}
          disabled={disabled}
          onChange={(lines, gestureId) => {
            if (lines === 0) store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text' }, unset: ['maxLines'], label: 'history.maxLines', gestureId });
            else setAll({ maxLines: lines }, 'history.maxLines', gestureId);
          }}
        />
        <span className="section-hint">{t('section.text.maxLinesHint')}</span>
      </div>
      <h3 className="section-subhead">{t('section.text.outline')}</h3>
      <div className="text-stack">
        <NumberField
          label={t('section.text.outlineWidth')}
          unit={t('unit.px')}
          value={number((layer) => layer.outline?.width ?? 0, 0)}
          range={strokeRange}
          defaultValue={0}
          disabled={disabled}
          onChange={(width, gestureId) => {
            setEach((layer) => ({ outline: { colour: layer.outline?.colour ?? defaultOutlineColour, width } }), 'history.outline', gestureId);
          }}
        />
        <ColourControl
          label={t('section.text.outlineColour')}
          value={shared(editable.map((layer) => (layer.outline?.colour ?? defaultOutlineColour).toUpperCase()))}
          allowAlpha
          disabled={disabled}
          onChange={(colour, gestureId) => {
            setEach((layer) => ({ outline: { colour, width: layer.outline?.width ?? 0 } }), 'history.outline', gestureId);
          }}
        />
      </div>
      {shadowOn === true && (
        <div className="text-stack">
          <h3 className="section-subhead">{t('section.text.shadow')}</h3>
          <ColourControl
            label={t('section.text.shadowColour')}
            value={shared(withShadow.map((layer) => shadowOf(layer).colour.toUpperCase()))}
            allowAlpha
            disabled={disabled}
            onChange={(colour, gestureId) => {
              setEach((layer) => ({ shadow: { ...shadowOf(layer), colour } }), 'history.shadow', gestureId);
            }}
          />
          <div className="field-grid">
            <NumberField
              label={t('section.text.blur')}
              name={t('section.text.shadowBlur')}
              unit={t('unit.px')}
              value={number((layer) => shadowOf(layer).blur, 0)}
              range={blurRange}
              defaultValue={defaultShadow.blur}
              disabled={disabled}
              onChange={(blur, gestureId) => {
                setEach((layer) => ({ shadow: { ...shadowOf(layer), blur } }), 'history.shadow', gestureId);
              }}
            />
            {(['offsetX', 'offsetY'] as const).map((key) => (
              <NumberField
                key={key}
                label={t(key === 'offsetX' ? 'section.text.x' : 'section.text.y')}
                name={t(key === 'offsetX' ? 'section.text.shadowX' : 'section.text.shadowY')}
                unit={t('unit.px')}
                value={number((layer) => shadowOf(layer)[key], 0)}
                range={offsetRange}
                defaultValue={defaultShadow[key]}
                disabled={disabled}
                onChange={(value, gestureId) => {
                  setEach((layer) => ({ shadow: { ...shadowOf(layer), [key]: value } }), 'history.shadow', gestureId);
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const TextPanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, slideId, selection, sizeGroupId } = useEditorState();
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  const layers = useMemo(() => slide?.layers ?? [], [slide]);
  const rows = useMemo(() => textRows(layers), [layers]);
  const warnings = useSlideWarnings(slideId);
  const overflow = useMemo(() => overflowIds(warnings), [warnings]);
  const code = project.locales.find((locale) => locale.isDefault)?.code ?? project.locales[0]?.code ?? 'en';
  const selected = useMemo(() => new Set(selection), [selection]);
  const [focusId, setFocusId] = useState<Id | null>(null);
  const [dropAt, setDropAt] = useState<{ id: Id; mark: 'above' | 'below' } | null>(null);
  // The text whose editor takes focus once it shows: only Add text and the edit action ask, never a plain selection.
  const [focusRequest, setFocusRequest] = useState<Id | null>(null);
  const [full, setFull] = useState(false);
  const editHintId = useId();
  const upButton = useRef<HTMLButtonElement>(null);
  const downButton = useRef<HTMLButtonElement>(null);
  // The text whose move button had focus, until focus goes somewhere else on purpose.
  const moveFocus = useRef<Id | null>(null);
  const focused = useCallback(() => {
    setFocusRequest(null);
  }, []);
  const anchor = useRef<Id | null>(null);
  const drag = useRef<{ pointerId: number; y: number; started: boolean; id: Id; to: number | null } | null>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const live = useRef(rows);
  live.current = rows;

  const texts = rows.map((row) => row.layer).filter(isText).filter((layer) => selected.has(layer.id));
  const lockedCount = texts.filter((layer) => layer.locked).length;
  const allLocked = texts.length > 0 && lockedCount === texts.length;
  const editable = allLocked ? texts : texts.filter((layer) => !layer.locked);
  const single = texts.length === 1 ? texts[0] : undefined;
  const tabStop = rows.find((row) => row.layer.id === focusId)?.layer.id ?? rows.find((row) => selected.has(row.layer.id))?.layer.id ?? rows[0]?.layer.id ?? null;
  const labelOf = useCallback((layer: Layer): string => (isText(layer) ? textLabel(layer, code) : layer.name), [code]);
  const slideNumber = project.slides.filter((candidate) => candidate.groupId === sizeGroupId).findIndex((candidate) => candidate.id === slideId) + 1;

  const focusRow = useCallback((id: Id) => {
    setFocusId(id);
    document.getElementById(`layer-row-${id}`)?.focus();
  }, []);

  const select = useCallback(
    (row: TreeRow, mode: 'only' | 'toggle' | 'range') => {
      const id = row.layer.id;
      if (mode === 'toggle') store.dispatch({ type: 'toggleSelection', layerId: id });
      else if (mode === 'range') {
        const order = live.current.map((candidate) => candidate.layer.id);
        // A text added by the button has no clicked anchor yet; Shift extends from the current selection.
        const start = anchor.current ?? store.getState().selection.at(-1) ?? id;
        const [from, to] = [order.indexOf(start), order.indexOf(id)].sort((a, b) => a - b);
        if (from !== undefined && to !== undefined && from >= 0) {
          store.dispatch({ type: 'select', layerIds: order.slice(from, to + 1) });
          return;
        }
      }
      if (mode !== 'toggle') store.dispatch({ type: 'select', layerIds: [id] });
      anchor.current = id;
    },
    [store],
  );

  const moveTo = useCallback(
    (id: Id, to: number) => {
      const list = live.current.map((row) => row.layer.id);
      const order = textOrderAfterMove(list, id, to);
      if (!order) return;
      store.dispatch({ type: 'permuteLayers', layerIds: order });
      const layer = live.current.find((row) => row.layer.id === id)?.layer;
      announce(t('announce.textMoved', { name: layer ? labelOf(layer) : '', position: Math.min(Math.max(to, 0), list.length - 1) + 1, total: list.length }));
    },
    [store, t, labelOf],
  );

  const onRowClick = useCallback(
    (row: TreeRow, event: MouseEvent<HTMLDivElement>) => {
      if (drag.current?.started) return;
      setFocusId(row.layer.id);
      select(row, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'only');
    },
    [select],
  );

  const onToggle = useCallback(
    (row: TreeRow, flag: 'hidden' | 'locked') => {
      const ids = store.getState().selection.includes(row.layer.id) ? store.getState().selection : [row.layer.id];
      store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { [flag]: !row.layer[flag] } });
    },
    [store],
  );

  const onStartEdit = useCallback(
    (row: TreeRow) => {
      select(row, 'only');
      setFocusRequest(row.layer.id);
    },
    [select],
  );

  const onRowMenu = useCallback((_row: TreeRow, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
  }, []);

  const dropFor = (clientY: number, id: Id): { to: number; over: Id; mark: 'above' | 'below' } | null => {
    const list = live.current;
    const from = list.findIndex((row) => row.layer.id === id);
    for (const [index, row] of list.entries()) {
      const box = document.getElementById(`layer-row-${row.layer.id}`)?.getBoundingClientRect();
      if (!box || clientY < box.top || clientY >= box.bottom) continue;
      const above = clientY < box.top + box.height / 2;
      const slot = above ? index : index + 1;
      return { to: slot > from ? slot - 1 : slot, over: row.layer.id, mark: above ? 'above' : 'below' };
    }
    return null;
  };

  const rowDrag = useRef<RowDrag>({ move: noop, end: noop });
  rowDrag.current = {
    move: (event) => {
      const current = drag.current;
      if (current?.pointerId !== event.pointerId) return;
      if (!current.started && Math.abs(event.clientY - current.y) < dragSlop) return;
      current.started = true;
      const found = dropFor(event.clientY, current.id);
      current.to = found?.to ?? null;
      setDropAt(found && { id: found.over, mark: found.mark });
    },
    end: (event, commit) => {
      const current = drag.current;
      if (current?.pointerId !== event.pointerId) return;
      setDropAt(null);
      if (commit && current.started && current.to !== null) moveTo(current.id, current.to);
      // The click that ends a drag must not also select; it fires after pointerup, so the flag goes on the next task.
      setTimeout(() => {
        if (drag.current === current) drag.current = null;
      });
      if (!current.started) drag.current = null;
    },
  };

  const onRowPointerDown = useCallback((row: TreeRow, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, y: event.clientY, started: false, id: row.layer.id, to: null };
    stopFollowing.current?.();
    stopFollowing.current = followPointer(event.pointerId, {
      move: (moved) => {
        rowDrag.current.move(moved);
      },
      end: (ended, released) => {
        stopFollowing.current = null;
        rowDrag.current.end(ended, released);
      },
    });
  }, []);

  useEffect(
    () => () => {
      stopFollowing.current?.();
    },
    [],
  );

  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement && target.getAttribute('role') === 'treeitem')) return;
    const index = rows.findIndex((row) => row.layer.id === target.dataset['layerId']);
    const row = rows[index];
    if (!row) return;
    const go = (next: TreeRow | undefined, extend = false): void => {
      if (!next) return;
      if (extend) {
        if (anchor.current === null) anchor.current = row.layer.id;
        select(next, 'range');
      }
      focusRow(next.layer.id);
    };
    const handled = ((): boolean => {
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        moveTo(row.layer.id, index + (event.key === 'ArrowUp' ? -1 : 1));
        // At once: a frame later it would take the focus back from the row the next key went to.
        focusRow(row.layer.id);
        return true;
      }
      if (event.altKey) return false;
      switch (event.key) {
        case 'ArrowDown':
          go(rows[index + 1], event.shiftKey);
          return true;
        case 'ArrowUp':
          go(rows[index - 1], event.shiftKey);
          return true;
        case 'Home':
          go(rows[0]);
          return true;
        case 'End':
          go(rows.at(-1));
          return true;
        case ' ':
          select(row, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'only');
          return true;
        case 'Enter':
          onStartEdit(row);
          return true;
        default:
          return false;
      }
    })();
    if (handled) event.preventDefault();
  };

  const add = (): void => {
    const group = project.sizeGroups.find((candidate) => candidate.id === sizeGroupId);
    const design = group?.designSpace ?? { width: 1320, height: 2868 };
    const sizeId = group?.targetSizeIds[0];
    const insets = safeAreaFor(sizeId === undefined ? undefined : getSize(sizeId), design);
    const before = store.getState().project;
    store.dispatch({ type: 'addLayer', layer: newTextLayer(project, design, t('layer.textName'), t('layer.textPlaceholder'), insets, rows.map((row) => row.layer)) });
    // The store refuses a layer past the slide's limit and keeps the project as it was.
    const added = store.getState().project !== before;
    setFull(!added);
    // The status text stays put, so a repeated refusal is said again through the page's live region.
    if (!added && full) announce(t('section.text.addRefused'));
    // The store gives the layer its id and selects it.
    if (added) setFocusRequest(store.getState().selection[0] ?? null);
  };

  const moveFocused = (): void => {
    moveFocus.current = single?.id ?? null;
  };
  // A disabled or removed button loses focus by no choice of the user; the layout effect handles that.
  const moveBlurred = (event: FocusEvent<HTMLButtonElement>): void => {
    if (event.relatedTarget !== null || (event.currentTarget.isConnected && !event.currentTarget.disabled)) moveFocus.current = null;
  };

  const singleIndex = single ? rows.findIndex((row) => row.layer.id === single.id) : -1;
  // Runs when a move button can change its disabled state or disappear, not on every typed character.
  useLayoutEffect(() => {
    const id = moveFocus.current;
    if (id === null) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body || (active instanceof HTMLButtonElement && active.disabled);
    if (!lost) return;
    // An undo, redo or delete can disable or remove the focused move button, which drops focus to the page.
    moveFocus.current = null;
    (document.getElementById(`layer-row-${id}`) ?? document.querySelector<HTMLElement>('.text-list [role="treeitem"][tabindex="0"]'))?.focus();
  }, [single?.id, singleIndex, rows.length]);
  const missingFont = single && warnings.some((warning) => warning.kind === 'missing-font' && warning.layerId === single.id);
  const missingFontName = single ? fontName(single.fontId, project.assets, t('font.unnamed')) : null;

  return (
    <div className="text-panel">
      <div className="section-actions">
        <button type="button" className="action-button" onClick={add}>
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.text.add')}
        </button>
        <p className="section-hint">{t('section.text.addHint')}</p>
        <p className="section-hint" role="status">
          {full ? t('section.text.addRefused') : ''}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Type} title={t('section.text.emptyTitle')} body={t('section.text.emptyBody')} />
      ) : (
        <div className="layer-tree text-list" role="tree" aria-label={t('section.text.list', { number: slideNumber })} aria-multiselectable="true" aria-describedby={editHintId} onKeyDown={onListKeyDown}>
          {rows.map((row) => (
            <LayerRow
                key={row.layer.id}
                row={row}
                label={labelOf(row.layer)}
                {...(overflow.has(row.layer.id) ? { warning: t('section.text.overflowRow') } : {})}
                selected={selected.has(row.layer.id)}
                focused={row.layer.id === tabStop}
                renaming={false}
                drop={dropAt?.id === row.layer.id ? dropAt.mark : null}
                onRowPointerDown={onRowPointerDown}
                onRowClick={onRowClick}
                onRowMenu={onRowMenu}
                onToggle={onToggle}
                onExpand={noop}
                onRename={noop}
                onStartRename={onStartEdit}
              />
          ))}
        </div>
      )}
      {rows.length > 0 && (
        // Hidden from the tree because it is read as the list's description.
        <p id={editHintId} className="section-hint" aria-hidden="true">
          {t('section.text.editHint')}
        </p>
      )}
      {single && (
        <div className="text-current">
          <p className="text-current-label">{labelOf(single)}</p>
          <div className="text-current-actions">
            <button
              type="button"
              className="instrument-button"
              aria-label={t('section.text.moveUp')}
              title={t('section.text.moveUp')}
              disabled={singleIndex <= 0}
              ref={upButton}
              onFocus={moveFocused}
              onBlur={moveBlurred}
              onClick={() => {
                // The other button may be disabled until the move renders.
                flushSync(() => {
                  moveTo(single.id, singleIndex - 1);
                });
                // A button that disables itself drops focus to the page, so the other one takes it.
                if (singleIndex - 1 <= 0) downButton.current?.focus();
              }}
            >
              <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="instrument-button"
              aria-label={t('section.text.moveDown')}
              title={t('section.text.moveDown')}
              disabled={singleIndex === rows.length - 1}
              ref={downButton}
              onFocus={moveFocused}
              onBlur={moveBlurred}
              onClick={() => {
                flushSync(() => {
                  moveTo(single.id, singleIndex + 1);
                });
                if (singleIndex + 1 >= rows.length - 1) upButton.current?.focus();
              }}
            >
              <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {rows.length > 0 && texts.length === 0 && <p className="section-hint">{t('section.text.selectHint')}</p>}
      {lockedCount > 0 && (
        <p className="locked-note" role="status">
          {t('section.text.lockedSome', { count: lockedCount })}
        </p>
      )}
      {single && <TextEditor key={single.id} layer={single} code={code} focusNow={focusRequest === single.id} onFocused={focused} />}
      {texts.length > 1 && (
        <div className="text-editor">
          <label className="field-label" htmlFor="text-wording">
            {t('section.text.wording')}
          </label>
          <textarea id="text-wording" className="text-wording" rows={2} readOnly value="" placeholder={t('field.mixed')} aria-describedby="text-many" />
          <p id="text-many" className="section-hint">
            {t('section.text.many', { count: texts.length })}
          </p>
        </div>
      )}
      <div className="text-alerts" role="status">
        {single && overflow.has(single.id) && (
          <div className="text-alert">
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
            <p>{t(single.autoFit ? 'section.text.overflowFitted' : 'section.text.overflow')}</p>
            {!single.autoFit && (
              <button
                type="button"
                className="action-button"
                disabled={single.locked}
                onClick={() => {
                  store.dispatch({ type: 'setLayerProps', layerIds: [single.id], patch: { type: 'text', autoFit: true }, label: 'history.autoFit' });
                }}
              >
                {t('section.text.fit')}
              </button>
            )}
          </div>
        )}
        {single && missingFont && (
          <div className="text-alert">
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
            <p>{missingFontName === null ? t('section.text.missingFontUnnamed') : isolateName((font) => t('section.text.missingFont', { font }), missingFontName)}</p>
          </div>
        )}
      </div>
      {texts.length > 0 && <TypeControls texts={texts} editable={editable} disabled={allLocked} />}
    </div>
  );
};
