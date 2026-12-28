import { CaretsToAxisDashedHorizontal, CaretsToAxisDashedVertical, MousePointer2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Layer, ShapeLayer, TextLayer } from '../shared/model/types';
import { ranges } from '../shared/ranges';
import { bundledFonts } from './assets/fonts/fonts';
import { useEditorState, useEditorStore } from './editor';
import { ColourControl } from './ColourControl';
import { EmptyState } from './EmptyState';
import { groupedIds } from './engine/strip';
import { nearestWeight } from './font-picker';
import { FontPicker } from './FontPicker';
import { NumberField } from './NumberField';
import { sharedValue, type NumberRange } from './number-field';
import { normaliseRotation } from './state/tree';
import type { Command } from './state/commands';
import { pressed } from './TextPanel';
import { unavailableWhen } from './unavailable';

type Box = 'x' | 'y' | 'w' | 'h';

// Design units: the schema allows plus or minus 100000.
const position: NumberRange = { min: -100_000, max: 100_000, step: 1, precision: 0 };
const size: NumberRange = { ...position, min: 1 };
// Typed turns wrap into the half-turn range the store keeps.
const turn: NumberRange = { min: -180, max: 180, step: ranges.rotation.step, precision: 1, wrap: normaliseRotation };
const percent: NumberRange = { min: ranges.opacity.min * 100, max: ranges.opacity.max * 100, step: ranges.opacity.step * 100, precision: 0 };
const flips = [
  { key: 'flipX', label: 'inspector.flipX', step: 'history.flipX', Icon: CaretsToAxisDashedVertical },
  { key: 'flipY', label: 'inspector.flipY', step: 'history.flipY', Icon: CaretsToAxisDashedHorizontal },
] as const;

// A shape without a fill draws none, which the colour control shows as fully transparent.
const noFill = '#00000000';

const spannable = new Set<Layer['type']>(['badge', 'shape', 'element']);

// Null when the values differ.
const sharedText = (values: readonly string[]): string | null => {
  const [first] = values;
  return first !== undefined && values.every((value) => value.toUpperCase() === first.toUpperCase()) ? first : null;
};

const isText = (layer: Layer): layer is TextLayer => layer.type === 'text';
const isShape = (layer: Layer): layer is ShapeLayer => layer.type === 'shape';

const NameField = ({ layers }: { layers: Layer[] }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const names = new Set(layers.map((layer) => layer.name));
  const shown = names.size === 1 ? (layers[0]?.name ?? '') : '';
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    const name = draft?.trim() ?? '';
    setDraft(null);
    if (name !== '' && name.length <= 200 && (names.size > 1 || name !== shown)) {
      store.dispatch({ type: 'setLayerProps', layerIds: layers.map((layer) => layer.id), patch: { name }, label: 'history.renameLayer' });
    }
  };
  return (
    <label className="text-field">
      <span className="field-label">{t('inspector.name')}</span>
      <input
        className="text-input"
        value={draft ?? shown}
        placeholder={names.size > 1 ? t('field.mixed') : undefined}
        maxLength={200}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape' && draft !== null) {
            event.stopPropagation();
            setDraft(null);
          }
        }}
      />
    </label>
  );
};

export const InspectorPanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, slideId, selection } = useEditorState();
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  const layers = (slide?.layers ?? []).filter((layer) => selection.includes(layer.id));
  if (layers.length === 0) return <EmptyState icon={MousePointer2} title={t('inspector.emptyTitle')} body={t('inspector.emptyBody')} />;

  const locked = layers.every((layer) => layer.locked);
  const lockedCount = layers.filter((layer) => layer.locked).length;
  // The store leaves locked layers as they are, so the style controls show what the unlocked ones share.
  const editable = locked ? layers : layers.filter((layer) => !layer.locked);
  const ids = layers.map((layer) => layer.id);
  const shared = (read: (layer: Layer) => number, precision: number) => sharedValue(layers.map(read), precision) ?? 0;
  const run = (commands: Command[], gestureId: string): void => {
    for (const command of commands) store.dispatch({ ...command, gestureId });
  };
  const setBox = (key: Box) => (value: number, gestureId: string): void => {
    run(
      layers.map((layer): Command => ({
        type: 'resizeLayer',
        layerId: layer.id,
        x: layer.x,
        y: layer.y,
        w: layer.w,
        h: layer.h,
        [key]: value,
        ...(key === 'x' || key === 'y' ? { label: 'history.moveLayers' } : {}),
      })),
      gestureId,
    );
  };
  const single = layers.length === 1 ? layers[0] : undefined;
  const texts = layers.filter(isText);
  const shapes = layers.filter(isShape);
  const spans = pressed(editable.map((layer) => layer.spanSlides === true));
  // Only a layer outside a group is drawn across slides.
  const grouped = groupedIds(slide?.layers ?? []);
  const inGroup = layers.some((layer) => grouped.has(layer.id));

  return (
    <div className="inspector-fields">
      <p className="inspector-subject">{single ? t('inspector.one', { kind: t(`layer.kind.${single.type}`) }) : t('inspector.many', { count: layers.length })}</p>
      {lockedCount > 0 && <p className="locked-note" role="status">{t('inspector.lockedSome', { count: lockedCount })}</p>}
      <NameField key={ids.join(' ')} layers={layers} />
      <div className="field-grid">
        {(['x', 'y', 'w', 'h'] as const).map((key) => (
          <NumberField
            key={key}
            label={t(`inspector.${key}.short`)}
            name={t(`inspector.${key}`)}
            unit={t('unit.px')}
            value={shared((layer) => layer[key], 0)}
            range={key === 'w' || key === 'h' ? size : position}
            defaultValue={key === 'w' || key === 'h' ? 100 : 0}
            disabled={locked}
            onChange={setBox(key)}
          />
        ))}
      </div>
      <div className="rotation-row">
        <NumberField
          label={t('inspector.rotation')}
          unit={t('unit.degrees')}
          value={shared((layer) => layer.rotation, turn.precision)}
          range={turn}
          defaultValue={ranges.rotation.default}
          disabled={locked}
          onChange={(rotation, gestureId) => {
            run([{ type: 'rotateLayers', layerIds: ids, rotation }], gestureId);
          }}
        />
        {flips.map(({ key, label, step, Icon }) => {
          // Pressed only when every selected layer is flipped; a press then flips them all, or unflips them all when all were.
          const on = editable.every((layer) => layer[key] === true);
          return (
            <button
              key={key}
              type="button"
              className="flip-toggle"
              aria-pressed={on}
              aria-label={t(label)}
              title={t(label)}
              disabled={locked}
              onClick={() => {
                store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { [key]: !on }, label: step });
              }}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <NumberField
        label={t('inspector.opacity')}
        unit={t('unit.percent')}
        value={sharedValue(editable.map((layer) => layer.opacity * 100), 0) ?? 0}
        range={percent}
        defaultValue={ranges.opacity.default * 100}
        slider
        disabled={locked}
        onChange={(value, gestureId) => {
          run([{ type: 'setLayerProps', layerIds: ids, patch: { opacity: value / 100 }, label: 'history.opacity' }], gestureId);
        }}
      />
      {layers.every((layer) => spannable.has(layer.type)) && (
        <div className="text-field">
          <div className="text-toggles">
            <button
              type="button"
              className="text-toggle"
              aria-pressed={spans}
              aria-describedby="inspector-span-hint"
              disabled={locked}
              {...unavailableWhen(inGroup, () => {
                store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { spanSlides: spans !== true }, label: 'history.spanSlides' });
              })}
            >
              {t('inspector.spanSlides')}
            </button>
          </div>
          <span id="inspector-span-hint" className="section-hint">
            {t(inGroup ? 'inspector.spanGrouped' : 'inspector.spanHint')}
          </span>
        </div>
      )}
      {texts.length === layers.length && (
        <div className="style-row">
          <FontPicker
            label={t('inspector.font')}
            value={sharedText(editable.filter(isText).map((layer) => layer.fontId))}
            disabled={locked}
            onChange={(fontId) => {
              const font = bundledFonts.find((candidate) => candidate.id === fontId);
              run(
                texts.map((layer): Command => ({
                  type: 'setLayerProps',
                  layerIds: [layer.id],
                  patch: { type: 'text', fontId, weight: font ? nearestWeight(font, layer.weight) : layer.weight },
                  label: 'history.font',
                })),
                crypto.randomUUID(),
              );
            }}
          />
          <ColourControl
            label={t('inspector.textColour')}
            value={sharedText(editable.filter(isText).map((layer) => layer.colours.base))}
            allowAlpha
            disabled={locked}
            onChange={(base, gestureId) => {
              run(
                texts.map((layer): Command => ({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'text', colours: { ...layer.colours, base } }, label: 'history.textColour' })),
                gestureId,
              );
            }}
          />
        </div>
      )}
      {shapes.length === layers.length && !shapes.every((layer) => layer.kind === 'line') && (
        <div className="style-row">
          <ColourControl
            label={t('inspector.fill')}
            value={sharedText(editable.filter(isShape).map((layer) => layer.fill ?? noFill))}
            allowAlpha
            disabled={locked}
            onChange={(fill, gestureId) => {
              run([{ type: 'setLayerProps', layerIds: ids, patch: { type: 'shape', fill }, label: 'history.fill' }], gestureId);
            }}
          />
        </div>
      )}
    </div>
  );
};
