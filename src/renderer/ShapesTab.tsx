import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ShapeLayer, Stroke } from '../shared/model/types';
import { ranges } from '../shared/ranges';
import { announce } from './announce';
import { PercentField, plainRange, SpokenField } from './BackgroundControls';
import { ColourControl } from './ColourControl';
import { useEditorStore } from './editor';
import { LayerPicture, LockedNote, useSelected, type AddLayer } from './ElementControls';
import { newShapeLayer, shapeChoices, type ShapeChoice } from './layers';
import { sharedValue } from './number-field';
import { SaveElement } from './SaveElement';
import type { LayerPatch } from './state/commands';
import { shared } from './TextPanel';

type ShapePatch = Omit<Extract<LayerPatch, { type: 'shape' }>, 'type'>;

const names = {
  rect: 'layer.rectangleName',
  rounded: 'section.elements.shape.rounded',
  ellipse: 'layer.ellipseName',
  pill: 'section.elements.shape.pill',
  star: 'section.elements.shape.star',
  arrow: 'section.elements.shape.arrow',
  blob: 'section.elements.shape.blob',
  ring: 'section.elements.shape.ring',
  line: 'section.elements.shape.line',
  burst: 'section.elements.shape.burst',
} as const satisfies Record<ShapeChoice, string>;

// The design the tiles' layers are made for; a tile shows the very layer it adds on a slide of this size.
const design = { width: 1320, height: 2868 };
const noFill = '#00000000';
const defaultStroke: Stroke = { colour: '#16181D', width: 0 };
const roundable = new Set<ShapeLayer['kind']>(['rect', 'star', 'arrow', 'burst']);

type FormKey = 'starPoints' | 'starInnerRatio' | 'burstPoints' | 'burstDepth' | 'ringThickness' | 'arrowHead';
// A count is a whole number, the rest are fractions shown as percentages; each name also labels its undo step.
const forms: Partial<Record<ShapeLayer['kind'], readonly { key: FormKey; count?: true }[]>> = {
  star: [{ key: 'starPoints', count: true }, { key: 'starInnerRatio' }],
  burst: [{ key: 'burstPoints', count: true }, { key: 'burstDepth' }],
  ring: [{ key: 'ringThickness' }],
  arrow: [{ key: 'arrowHead' }],
};

const halfSide = (layer: ShapeLayer): number => Math.max(1, Math.floor(Math.min(layer.w, layer.h) / 2));
const drawnRadius = (layer: ShapeLayer): number => Math.min(layer.cornerRadius ?? 0, halfSide(layer));

const ShapeFields = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { layers, unlocked, shown, ids, disabled, locked } = useSelected('shape');
  if (layers.length === 0) return null;
  const setAll = (patch: ShapePatch, label: string, gestureId: string): void => {
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'shape', ...patch }, label, gestureId });
  };
  const setStroke = (patch: Partial<Stroke>, gestureId: string): void => {
    for (const layer of unlocked) {
      const stroke = { ...defaultStroke, ...layer.stroke, ...patch };
      // A line without its stroke shows nothing.
      if (layer.kind === 'line') stroke.width = Math.max(1, stroke.width);
      store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'shape', stroke }, label: 'history.stroke', gestureId });
    }
  };
  const number = (read: (layer: ShapeLayer) => number): number | 'mixed' => sharedValue(shown.map(read), 0) ?? 0;
  const kind = shared(shown.map((layer) => layer.kind));
  const lines = shown.every((layer) => layer.kind === 'line');
  const strokeless = shown.every((layer) => (layer.stroke?.width ?? 0) === 0);

  return (
    <section className="background-group" aria-labelledby="shape-selected-label">
      <h3 id="shape-selected-label" className="section-subhead">
        {t('section.elements.selectedShape', { count: layers.length })}
      </h3>
      <LockedNote count={locked} />
      {!lines && (
        <ColourControl
          label={t('section.elements.fillColour')}
          value={shared(shown.map((layer) => (layer.fill ?? noFill).toUpperCase()))}
          allowAlpha
          disabled={disabled}
          onChange={(fill, gestureId) => {
            setAll({ fill }, 'history.fill', gestureId);
          }}
        />
      )}
      <SpokenField
        label={t('section.elements.strokeWidth')}
        unit={t('unit.px')}
        value={number((layer) => layer.stroke?.width ?? 0)}
        range={{ ...plainRange('strokeWidth', 0), min: lines ? 1 : 0 }}
        sliderRange={{ min: lines ? 1 : 0, max: 100 }}
        defaultValue={lines ? ranges.strokeWidth.default : 0}
        slider
        disabled={disabled}
        onChange={(width, gestureId) => {
          setStroke({ width }, gestureId);
        }}
      />
      <ColourControl
        label={t('section.elements.strokeColour')}
        value={shared(shown.map((layer) => (layer.stroke ?? defaultStroke).colour.toUpperCase()))}
        allowAlpha
        disabled={disabled}
        unavailableHint={strokeless ? 'shape-stroke-hint' : undefined}
        onChange={(colour, gestureId) => {
          setStroke({ colour }, gestureId);
        }}
      />
      {strokeless && <p id="shape-stroke-hint" className="section-hint">{t('section.elements.strokeHint')}</p>}
      {shown.every((layer) => roundable.has(layer.kind)) && (
        <SpokenField
          label={t('section.elements.cornerRadius')}
          unit={t('unit.px')}
          value={number(drawnRadius)}
          range={{ ...plainRange('cornerRadius', 0), max: Math.max(...shown.map(halfSide)) }}
          defaultValue={0}
          slider
          disabled={disabled}
          onChange={(cornerRadius, gestureId) => {
            setAll({ cornerRadius }, 'section.elements.cornerRadius', gestureId);
          }}
        />
      )}
      {(kind === null ? undefined : forms[kind])?.map(({ key, count }) => {
        const values = shown.map((layer) => layer[key] ?? ranges[key].default);
        const label = t(`section.elements.${key}`);
        const change = (value: number, gestureId: string): void => {
          setAll({ [key]: value }, `section.elements.${key}`, gestureId);
        };
        return count ? (
          <SpokenField key={key} label={label} unit="" value={sharedValue(values, 0) ?? 0} range={plainRange(key, 0)} defaultValue={ranges[key].default} slider disabled={disabled} onChange={change} />
        ) : (
          <PercentField key={key} label={label} field={key} value={sharedValue(values, 2) ?? 0} disabled={disabled} onChange={change} />
        );
      })}
      {kind === 'blob' && (
        <button
          type="button"
          className="action-button blob-button"
          disabled={disabled}
          onClick={() => {
            const gestureId = crypto.randomUUID();
            for (const layer of unlocked) {
              const blobSeed = ((layer.blobSeed ?? ranges.blobSeed.default) + 1) % (ranges.blobSeed.max + 1);
              store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'shape', blobSeed }, label: 'history.blobSeed', gestureId });
            }
            announce(t('announce.blobSeed'));
          }}
        >
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.elements.newBlob')}
        </button>
      )}
      <SaveElement />
    </section>
  );
};

export const ShapesTab = ({ add }: { add: AddLayer }) => {
  const { t } = useTranslation();
  return (
    <>
      <div className="shape-grid" role="group" aria-label={t('section.elements.shapes')}>
        {shapeChoices.map((choice) => {
          const name = t(names[choice]);
          return (
            <button
              key={choice}
              type="button"
              className="model-tile"
              onClick={() => {
                add((size) => newShapeLayer(size, choice, name));
              }}
            >
              <span className="shape-picture">
                <LayerPicture layer={newShapeLayer(design, choice, name)} pictureKey={`shape ${choice}`} width={52} height={44} />
              </span>
              <span className="model-name">{name}</span>
            </button>
          );
        })}
      </div>
      <p className="section-hint">{t('section.elements.addHint')}</p>
      <ShapeFields />
    </>
  );
};
