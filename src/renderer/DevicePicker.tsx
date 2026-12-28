import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { devicePack, type Device } from '../shared/devices/devices';
import type { DeviceLayer, PanoramaFill } from '../shared/model/types';
import { presetPlacements } from './device-layout';
import { devicePresets, type DevicePreset } from './device-presets';
import { EnginePicture } from './EnginePicture';
import type { Size } from './engine/mapping';
import { newDeviceLayer } from './layers';
import { sampleScreenshot } from './slide-picture';

const clear: PanoramaFill = { type: 'solid', colour: '#00000000' };
const modelPicture = { width: 84, height: 84 };
// The slide shape of a layout picture is fitted into this box, in CSS px.
const presetBox = { width: 84, height: 116 };
const presetColumns = 3;

const kinds = ['phone', 'foldable', 'tablet', 'watch', 'laptop', 'frameless'] as const satisfies readonly Device['kind'][];
const groups = kinds.map((kind) => ({ kind, devices: devicePack.devices.filter((device) => device.kind === kind) })).filter(({ devices }) => devices.length > 0);
const models = groups.flatMap(({ devices }) => devices);

const sampleLayer = (design: Size, device: Device, finishId: string, extra: Partial<DeviceLayer> = {}): DeviceLayer => ({ ...newDeviceLayer(design, device, sampleScreenshot), finishId, ...extra });

/** The device upright in a square, in one of its finishes. */
export const ModelPicture = ({ device, finishId }: { device: Device; finishId: string }) => {
  const design = { width: 1000, height: 1000 };
  return <EnginePicture pictureKey={`model ${device.id} ${finishId}`} fill={clear} design={design} layers={[sampleLayer(design, device, finishId)]} {...modelPicture} />;
};

// The nearest tile in the next row up or down, by where the tiles are, since each kind starts a row of its own.
export const tileBeside = (tiles: readonly (HTMLElement | null)[], from: number, direction: 1 | -1): number => {
  const start = tiles[from]?.getBoundingClientRect();
  if (!start) return from;
  let best = { index: from, row: Infinity, column: Infinity };
  tiles.forEach((tile, index) => {
    const box = tile?.getBoundingClientRect();
    if (!box) return;
    const row = (box.top - start.top) * direction;
    const column = Math.abs(box.left - start.left);
    if (row > 1 && (row < best.row - 1 || (row < best.row + 1 && column < best.column))) best = { index, row, column };
  });
  return best.index;
};

type ModelPickerProps = { current: Device | null; finishId: string | null; disabled: boolean; onPick: (device: Device) => void };

/** Every model of the pack by kind. One tab stop; the arrow keys, Home and End move between models. */
export const ModelPicker = ({ current, finishId, disabled, onPick }: ModelPickerProps) => {
  const { t } = useTranslation();
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const stop = active ?? Math.max(0, models.findIndex((device) => device.id === current?.id));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const steps: Partial<Record<string, () => number>> = {
      ArrowRight: () => stop + 1,
      ArrowLeft: () => stop - 1,
      ArrowDown: () => tileBeside(tiles.current, stop, 1),
      ArrowUp: () => tileBeside(tiles.current, stop, -1),
      Home: () => 0,
      End: () => models.length - 1,
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    const next = Math.min(models.length - 1, Math.max(0, step()));
    setActive(next);
    tiles.current[next]?.focus();
  };
  return (
    <div className="model-picker" role="group" aria-label={t('section.device.model')} aria-describedby="device-model-hint" onKeyDown={onKeyDown}>
      {groups.map(({ kind, devices }) => (
        <div key={kind} className="model-group" role="group" aria-labelledby={`device-kind-${kind}`}>
          <h4 id={`device-kind-${kind}`} className="field-label">
            {t(`section.device.kind.${kind}`)}
          </h4>
          <div className="model-grid">
            {devices.map((device) => {
              const index = models.indexOf(device);
              return (
                <button
                  key={device.id}
                  ref={(node) => {
                    tiles.current[index] = node;
                  }}
                  type="button"
                  className="model-tile"
                  aria-pressed={device.id === current?.id}
                  tabIndex={index === stop ? 0 : -1}
                  disabled={disabled}
                  onFocus={() => {
                    setActive(index);
                  }}
                  onClick={() => {
                    onPick(device);
                  }}
                >
                  <span className="model-picture">
                    <ModelPicture device={device} finishId={(device.id === current?.id && finishId) || (device.finishes[0]?.id ?? '')} />
                  </span>
                  <span className="model-name">{device.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p id="device-model-hint" className="visually-hidden">
        {t('section.device.modelHint')}
      </p>
    </div>
  );
};

type LayoutPickerProps = { device: Device; finishId: string; design: Size; current: string | undefined; disabled: boolean; describedBy?: string | undefined; onApply: (preset: DevicePreset) => void };

/** The layouts, each drawn with the slide's own shape and model. One tab stop; arrow keys, Home and End move between them. */
export const LayoutPicker = ({ device, finishId, design, current, disabled, describedBy, onApply }: LayoutPickerProps) => {
  const { t } = useTranslation();
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const [stop, setStop] = useState(() => Math.max(0, devicePresets.findIndex((preset) => preset.id === current)));
  const scale = Math.min(presetBox.width / design.width, presetBox.height / design.height);
  const picture = { width: Math.round(design.width * scale), height: Math.round(design.height * scale) };
  const scenes = useMemo(
    () => devicePresets.map((preset) => presetPlacements(preset, design, [device]).map((place, index): DeviceLayer => ({ ...sampleLayer(design, device, finishId, place), id: `slot-${String(index)}` }))),
    [design, device, finishId],
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const last = devicePresets.length - 1;
    const steps: Partial<Record<string, number>> = { ArrowRight: stop + 1, ArrowLeft: stop - 1, ArrowDown: stop + presetColumns, ArrowUp: stop - presetColumns, Home: 0, End: last };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.min(last, Math.max(0, step));
    setStop(next);
    tiles.current[next]?.focus();
  };
  return (
    <div className="preset-grid device-layouts" role="group" aria-labelledby="device-layout-label" aria-describedby={['device-layout-hint', describedBy].filter(Boolean).join(' ')} onKeyDown={onKeyDown}>
      {devicePresets.map((preset, index) => (
        <button
          key={preset.id}
          ref={(node) => {
            tiles.current[index] = node;
          }}
          type="button"
          className="preset-tile"
          aria-pressed={preset.id === current}
          tabIndex={index === stop ? 0 : -1}
          disabled={disabled}
          onFocus={() => {
            setStop(index);
          }}
          onClick={() => {
            onApply(preset);
          }}
        >
          <span className="layout-picture">
            <span className="preset-picture" style={{ ...picture, aspectRatio: 'auto' }}>
              <EnginePicture pictureKey={`layout ${preset.id} ${device.id} ${finishId} ${String(design.width)}x${String(design.height)}`} fill={clear} design={design} layers={scenes[index] ?? []} {...picture} />
            </span>
          </span>
          <span className="preset-name">{t(preset.name)}</span>
        </button>
      ))}
      <p id="device-layout-hint" className="visually-hidden">
        {t('section.device.layoutHint')}
      </p>
    </div>
  );
};
