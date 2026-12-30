import { ChevronDown, Images, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { getDevice, type Device } from '../shared/devices/devices';
import type { Asset, DeviceLayer, Shadow } from '../shared/model/types';
import { ranges } from '../shared/ranges';
import { announce, cancelSettled } from './announce';
import { ImageLibrary, PercentField, plainRange, SpokenField } from './BackgroundControls';
import { accepted } from './BackgroundPanel';
import { setDraft } from './canvas/draft';
import { ColourControl } from './ColourControl';
import { addDevice, applyPreset, presetShown, setCentre, setModel, setPan, setSize, setStyle, setTilt } from './device-actions';
import { centreOf, deviceSize, devicesInScope, largestDeviceSize, screenSize, shownDevice } from './device-layout';
import { devicePresets, type DevicePreset } from './device-presets';
import { LayoutPicker, ModelPicker, ModelPicture } from './DevicePicker';
import { useEditorState, useEditorStore } from './editor';
import { layerShadow } from './engine/bounds';
import type { Draft } from './engine/device';
import { focusAfterRemoval } from './focus-after-removal';
import { sharedValue, type NumberRange } from './number-field';
import { NumberField } from './NumberField';
import { followPointer } from './pointer';
import type { LayerPatch } from './state/commands';
import { normaliseRotation } from './state/tree';
import { blurRange, offsetRange, pressed, shared, Toggle } from './TextPanel';
import { setScreenshot } from './upload-actions';
import { unavailableWhen } from './unavailable';
import { useUploads } from './uploads';
import { Thumbnail, useNearView } from './UploadsPanel';

type DevicePatch = Extract<LayerPatch, { type: 'device' }>;

// What holds the frame budget for a drag of `count` devices at once. A resize costs more than a turn or a light, so it always draws drafts.
const draftFor = (count: number, resizing: boolean): Draft => ({ sharpPixels: resizing ? 0 : 400_000 / count, sheetPixels: count === 1 ? 200_000 : 180_000 / count });

/** Keeps the section's scroll padding as tall as the line that stays in view, whatever its text and the zoom. */
const reserveHeight = (line: HTMLDivElement | null): (() => void) | undefined => {
  if (!line) return undefined;
  const section = line.closest<HTMLElement>('.section-body');
  const observer = new ResizeObserver(() => {
    section?.style.setProperty('--scope-height', `${String(line.offsetHeight)}px`);
  });
  observer.observe(line);
  return () => {
    observer.disconnect();
    section?.style.removeProperty('--scope-height');
  };
};

/** Lets devices be drawn as drafts until the pointer is let go, so a drag that repaints frames keeps up. */
const useDraftWhilePressed = (): ((press: Parameters<typeof followPointer>[0], draft: Draft) => void) => {
  const stop = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (stop.current) setDraft(undefined);
      stop.current?.();
    },
    [],
  );
  return (press, draft) => {
    stop.current?.();
    setDraft(draft);
    stop.current = followPointer(press, {
      move: () => undefined,
      end: () => {
        stop.current = null;
        setDraft(undefined);
      },
    });
  };
};

const addImageId = 'device-add-image';
const shadowColourId = 'device-shadow-colour';
const turn: NumberRange = { min: -180, max: 180, step: ranges.deviceRotation.step, precision: 0, wrap: normaliseRotation };

const softShadow = (layer: DeviceLayer): Shadow => {
  const shadow = layerShadow({ ...layer, frameShadow: true });
  if (!shadow) throw new Error('A device with its frame shadow on casts one');
  return { ...shadow, blur: Math.round(shadow.blur), offsetX: Math.round(shadow.offsetX), offsetY: Math.round(shadow.offsetY) };
};

export const DevicePanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const uploads = useUploads();
  const { project, slideId, selection } = useEditorState();
  const watch = useNearView();
  const draftWhilePressed = useDraftWhilePressed();
  const sizeField = useRef<HTMLDivElement>(null);
  const [choosingModel, setChoosingModel] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);

  // A readout still waiting belongs to the devices shown when it was made. Every edit gives a new list, so the ids are compared.
  const selected = selection.join(' ');
  useEffect(() => cancelSettled, [slideId, selected]);
  useEffect(() => {
    setChoosingModel(false);
    setReplacing(false);
  }, [slideId]);

  const slide = project.slides.find((candidate) => candidate.id === slideId);
  const design = project.sizeGroups.find((group) => group.id === slide?.groupId)?.designSpace;
  if (!slide || !design) return null;

  const { devices, selected: chosen } = devicesInScope(slide.layers, selection);
  if (devices.length === 0)
    return (
      <div className="background-panel">
        <section className="background-group" aria-label={t('section.device.model')}>
          <p className="section-hint">{t('section.device.emptyBody')}</p>
          <ModelPicker
            current={null}
            finishId={null}
            disabled={false}
            onPick={(device) => {
              addDevice(store, device);
              announce(t('announce.deviceAdded', { name: device.label }));
            }}
          />
        </section>
      </div>
    );

  const unlocked = devices.filter((layer) => !layer.locked);
  // Values come from the layers a change reaches; when all are locked they still show.
  const shown = unlocked.length > 0 ? unlocked : devices;
  const disabled = unlocked.length === 0;
  const lockedCount = devices.length - unlocked.length;
  const slideDevices = slide.layers.filter((layer) => layer.type === 'device');
  const layoutLocked = slideDevices.some((layer) => layer.locked);
  const ids = unlocked.map((layer) => layer.id);

  const setAll = (patch: Omit<DevicePatch, 'type'>, label: string, gestureId: string = crypto.randomUUID()): void => {
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'device', ...patch }, label, gestureId });
  };
  const number = (read: (layer: DeviceLayer) => number, precision = 0): number | 'mixed' => sharedValue(shown.map(read), precision) ?? 0;

  const deviceId = shared(shown.map((layer) => layer.deviceId));
  const model = deviceId === null ? undefined : getDevice(deviceId);
  const unknownModel = shown.some((layer) => getDevice(layer.deviceId) === undefined);
  const finishId = shared(shown.map((layer) => layer.finishId));
  const unknownFinish = model !== undefined && shown.some((layer) => !model.finishes.some((finish) => finish.id === layer.finishId));

  const target = slideDevices.find((layer) => selection.includes(layer.id)) ?? slideDevices[0];
  const layoutDevice = target && shownDevice(target);
  const layoutFinish = layoutDevice?.finishes.find((finish) => finish.id === target?.finishId) ?? layoutDevice?.finishes[0];
  const currentPreset = devicePresets.find((preset) => presetShown(preset, design, slideDevices, new Set(selection)));
  const left = currentPreset ? slideDevices.length - currentPreset.slots.length : 0;

  const nameOf = (asset: Asset): string => asset.name ?? t('section.uploads.unnamed', { width: asset.width ?? 0, height: asset.height ?? 0 });
  const images = project.assets.filter((asset) => asset.kind === 'image');
  const withScreenshot = shown.filter((layer) => layer.screenshotAsset !== null);
  const sameScreenshot = shown.every((layer) => layer.screenshotAsset === shown[0]?.screenshotAsset);
  const screenshot = sameScreenshot ? images.find((asset) => asset.sha256 === shown[0]?.screenshotAsset) : undefined;
  const style = shared(shown.map((layer) => layer.style));
  const fit = shared(shown.map((layer) => layer.screenshotFit));
  const shadowOn = pressed(shown.map((layer) => layer.frameShadow));
  const glareOn = pressed(shown.map((layer) => layer.glare));
  const shadowOf = (layer: DeviceLayer): Shadow => layer.shadow ?? softShadow(layer);
  const setShadow = (patch: Partial<Shadow>, gestureId: string): void => {
    for (const layer of unlocked) store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { shadow: { ...shadowOf(layer), ...patch } }, label: 'history.shadow', gestureId });
  };
  const largestSize = Math.min(...shown.map((layer) => largestDeviceSize(design, layer)));
  const moved = shown.some((layer) => layer.screenshotScale !== ranges.screenshotZoom.default || layer.screenshotOffset.x !== 0 || layer.screenshotOffset.y !== 0);

  const draftDrag = (event: PointerEvent): void => {
    draftWhilePressed(event, draftFor(Math.max(1, ids.length), sizeField.current?.contains(event.target as Node) === true));
  };
  const pickModel = (device: Device): void => {
    setModel(store, unlocked, device);
    announce(t('announce.deviceModel', { name: device.label }));
  };
  const pickLayout = (preset: DevicePreset): void => {
    const others = applyPreset(store, preset);
    announce([t('announce.deviceLayout', { name: t(preset.name) }), ...(others > 0 ? [t('section.device.layoutLeft', { count: others })] : [])].join(' '));
  };
  const useScreenshots = (assets: readonly Asset[]): void => {
    const [first] = assets;
    if (!first) return;
    setScreenshot(store, assets, slideId, ids);
    // Keeps the pictures, and with them the focus, on the screen after a first pick.
    setReplacing(true);
    announce(t('announce.screenshotSet', { name: nameOf(first), count: ids.length }));
  };
  const onFiles = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    void uploads
      .read(files)
      .then(useScreenshots)
      .catch(() => {
        announce(t('asset-error.unreadable'));
      });
  };

  return (
    <div className="background-panel" onPointerDownCapture={draftDrag}>
      {(devices.length > 1 || lockedCount > 0) && (
        <div ref={reserveHeight} className="background-controls device-scope">
          {devices.length > 1 && <p className="section-hint">{chosen ? t('section.device.scope', { count: devices.length }) : t('section.device.scopeAll', { count: devices.length })}</p>}
          {lockedCount > 0 && (
            <p className="locked-note" role="status">
              {t('inspector.lockedSome', { count: lockedCount })}
            </p>
          )}
        </div>
      )}

      <section className="background-group" aria-labelledby="device-model-label">
        <h3 id="device-model-label" className="section-subhead">
          {t('section.device.model')}
        </h3>
        {unknownModel && (
          <p className="background-note" data-kind="refused">
            {t('section.device.unknownModel')}
          </p>
        )}
        <div className="device-current">
          <span className="device-current-picture">{model && <ModelPicture device={model} finishId={model.finishes.some((finish) => finish.id === finishId) && finishId !== null ? finishId : (model.finishes[0]?.id ?? '')} />}</span>
          <span className="device-current-name">{model?.label ?? (deviceId === null ? t('section.device.mixedModels') : deviceId)}</span>
          <button
            type="button"
            className="action-button"
            aria-expanded={choosingModel}
            aria-label={t('section.device.changeModel')}
            disabled={disabled}
            onClick={() => {
              setChoosingModel(!choosingModel);
            }}
          >
            {t('section.device.change')}
            <ChevronDown className="device-chevron" size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {choosingModel && <ModelPicker current={model ?? null} finishId={unknownFinish ? null : finishId} disabled={disabled} onPick={pickModel} />}
      </section>

      <section className="background-group" aria-labelledby="device-finish-label">
        <h3 id="device-finish-label" className="section-subhead">
          {t('section.device.finish')}
        </h3>
        {unknownFinish && (
          <p className="background-note" data-kind="refused">
            {t('section.device.unknownFinish')}
          </p>
        )}
        {model ? (
          <div className="finish-choices" role="radiogroup" aria-labelledby="device-finish-label">
            {model.finishes.map((finish) => (
              <label key={finish.id} className="finish-choice">
                <input
                  type="radio"
                  name="device-finish"
                  checked={finish.id === finishId}
                  disabled={disabled}
                  onChange={() => {
                    setAll({ finishId: finish.id }, 'history.deviceFinish');
                    announce(t('announce.deviceFinish', { name: finish.label }));
                  }}
                />
                <span className="finish-face">
                  <span className="finish-dot" style={{ backgroundColor: finish.colour }} />
                  {finish.label}
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="section-hint">{t(deviceId === null ? 'section.device.finishMixedModels' : 'section.device.finishUnknownModel')}</p>
        )}
      </section>

      <section className="background-group" aria-labelledby="device-screenshot-label">
        <h3 id="device-screenshot-label" className="section-subhead">
          {t('section.device.screenshot')}
        </h3>
        {withScreenshot.length > 0 && (
          <div className="device-current">
            <span className="device-current-picture">{screenshot && <Thumbnail key={screenshot.sha256} hash={screenshot.sha256} watch={watch} />}</span>
            <span className="device-current-name">{screenshot ? nameOf(screenshot) : t('section.device.screenshotMixed')}</span>
            <div className="device-current-actions">
              <button
                type="button"
                className="action-button"
                aria-expanded={replacing}
                disabled={disabled}
                onClick={() => {
                  setReplacing(!replacing);
                }}
              >
                <Images size={16} strokeWidth={1.75} aria-hidden="true" />
                {t('section.device.replace')}
              </button>
              <button
                type="button"
                className="action-button"
                disabled={disabled}
                // While the library is closed this button stands in for its Add image button, which is drawn once the screenshot is gone.
                data-focus-home={replacing ? undefined : addImageId}
                onClick={(event) => {
                  focusAfterRemoval(() => {
                    setAll({ screenshotAsset: null }, 'history.removeScreenshot');
                    setReplacing(false);
                  }, event.currentTarget);
                  announce(t('announce.screenshotRemoved'));
                }}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
                {t('section.device.remove')}
              </button>
            </div>
          </div>
        )}
        {(replacing || withScreenshot.length === 0) && (
          <div className="background-controls">
            <ImageLibrary
              current={screenshot?.sha256 ?? null}
              images={images}
              nameOf={nameOf}
              disabled={disabled}
              onPick={(asset) => {
                useScreenshots([asset]);
              }}
              onAdd={() => chooser.current?.click()}
              addId={addImageId}
              focusHome={addImageId}
            />
          </div>
        )}
        <input ref={chooser} type="file" accept={accepted} hidden data-testid="device-image-file" onChange={onFiles} />
        {withScreenshot.length > 0 && (
          <>
            <div className="segmented background-kind" role="radiogroup" aria-label={t('section.device.fit')}>
              {(['cover', 'contain'] as const).map((option) => (
                <label key={option} className="segment">
                  <input
                    type="radio"
                    name="device-fit"
                    checked={fit === option}
                    disabled={disabled}
                    onChange={() => {
                      setAll({ screenshotFit: option }, 'history.screenshotFit');
                    }}
                  />
                  <span>{t(`section.device.fit.${option}`)}</span>
                </label>
              ))}
            </div>
            <PercentField
              label={t('section.device.zoom')}
              field="screenshotZoom"
              limits={ranges.fitScale}
              value={number((layer) => layer.screenshotScale, 2)}
              disabled={disabled}
              onChange={(screenshotScale, gestureId) => {
                setAll({ screenshotScale }, 'history.screenshotZoom', gestureId);
              }}
            />
            {(['x', 'y'] as const).map((axis) => (
              <PercentField
                key={axis}
                label={t(axis === 'x' ? 'section.device.panX' : 'section.device.panY')}
                field="screenshotPan"
                value={number((layer) => layer.screenshotOffset[axis] / screenSize(layer)[axis], 2)}
                disabled={disabled}
                onChange={(value, gestureId) => {
                  setPan(store, unlocked, axis, value, gestureId);
                }}
              />
            ))}
            <button
              type="button"
              className="action-button device-reset"
              {...unavailableWhen(disabled || !moved, () => {
                setAll({ screenshotScale: ranges.screenshotZoom.default, screenshotOffset: { x: 0, y: 0 } }, 'history.screenshotView');
                announce(t('announce.viewReset'));
              })}
            >
              <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
              {t('section.device.resetView')}
            </button>
          </>
        )}
      </section>

      {layoutDevice && (
        <section className="background-group" aria-labelledby="device-layout-label">
          <h3 id="device-layout-label" className="section-subhead">
            {t('section.device.layout')}
          </h3>
          <LayoutPicker
            device={layoutDevice}
            finishId={layoutFinish?.id ?? ''}
            design={design}
            current={currentPreset?.id}
            disabled={layoutLocked}
            describedBy={layoutLocked || left > 0 ? 'device-layout-note' : undefined}
            onApply={pickLayout}
          />
          {(layoutLocked || left > 0) && (
            <p id="device-layout-note" className="background-note">
              {layoutLocked ? t('section.device.layoutLocked') : t('section.device.layoutLeft', { count: left })}
            </p>
          )}
        </section>
      )}

      <section className="background-group" aria-labelledby="device-style-label">
        <h3 id="device-style-label" className="section-subhead">
          {t('section.device.style')}
        </h3>
        <div className="segmented background-kind" role="radiogroup" aria-labelledby="device-style-label">
          {(['flat', '3d'] as const).map((option) => (
            <label key={option} className="segment">
              <input
                type="radio"
                name="device-style"
                checked={style === option}
                disabled={disabled}
                onChange={() => {
                  setStyle(store, unlocked, option);
                  announce(t('announce.deviceStyle', { style: t(`section.device.style.${option}`) }));
                }}
              />
              <span>{t(`section.device.style.${option}`)}</span>
            </label>
          ))}
        </div>
        {(['x', 'y'] as const).map((axis) => (
          <SpokenField
            key={axis}
            label={t(axis === 'x' ? 'section.device.tiltX' : 'section.device.tiltY')}
            unit={t('unit.degrees')}
            value={number((layer) => layer.tilt[axis])}
            range={plainRange('tilt', 0)}
            defaultValue={ranges.tilt.default}
            slider
            disabled={disabled}
            onChange={(degrees, gestureId) => {
              setTilt(store, unlocked, axis, degrees, gestureId);
              if (style !== '3d') announce(t('announce.deviceStyle', { style: t('section.device.style.3d') }));
            }}
          />
        ))}
        {style !== '3d' && <p className="section-hint">{t('section.device.flatHint')}</p>}
      </section>

      <section className="background-group" aria-labelledby="device-place-label">
        <h3 id="device-place-label" className="section-subhead">
          {t('section.device.place')}
        </h3>
        <div ref={sizeField}>
          <PercentField
            label={t('section.device.size')}
            field="deviceSize"
            limits={{ min: 0.01, max: largestSize }}
            value={number((layer) => deviceSize(design, layer), 2)}
            disabled={disabled}
            onChange={(size, gestureId) => {
              setSize(store, unlocked, size, gestureId);
            }}
          />
        </div>
        {(['x', 'y'] as const).map((axis) => (
          <PercentField
            key={axis}
            label={t(axis === 'x' ? 'section.device.centreX' : 'section.device.centreY')}
            field="devicePosition"
            value={number((layer) => centreOf(layer)[axis] / (axis === 'x' ? design.width : design.height), 2)}
            disabled={disabled}
            onChange={(at, gestureId) => {
              setCentre(store, unlocked, axis, at, gestureId);
            }}
          />
        ))}
        <SpokenField
          label={t('section.device.rotation')}
          unit={t('unit.degrees')}
          value={number((layer) => layer.rotation)}
          range={turn}
          sliderRange={ranges.deviceRotation}
          defaultValue={ranges.deviceRotation.default}
          slider
          disabled={disabled}
          onChange={(rotation, gestureId) => {
            store.dispatch({ type: 'rotateLayers', layerIds: ids, rotation, gestureId });
          }}
        />
      </section>

      <section className="background-group" aria-labelledby="device-light-label">
        <h3 id="device-light-label" className="section-subhead">
          {t('section.device.light')}
        </h3>
        <div className="text-toggles">
          <Toggle
            label={t('section.device.shadow')}
            on={shadowOn}
            disabled={disabled}
            onPress={() => {
              setAll({ frameShadow: shadowOn !== true }, 'history.shadow');
            }}
          />
          <Toggle
            label={t('section.device.glare')}
            on={glareOn}
            disabled={disabled}
            onPress={() => {
              setAll({ glare: glareOn !== true }, 'history.deviceGlare');
            }}
          />
        </div>
        {shadowOn === true && (
          <div className="background-controls">
            <ColourControl
              triggerId={shadowColourId}
              label={t('section.text.shadowColour')}
              value={shared(shown.map((layer) => shadowOf(layer).colour.toUpperCase()))}
              allowAlpha
              disabled={disabled}
              onChange={(colour, gestureId) => {
                setShadow({ colour }, gestureId);
              }}
            />
            <div className="field-grid">
              <NumberField
                label={t('section.text.blur')}
                name={t('section.text.shadowBlur')}
                unit={t('unit.px')}
                value={number((layer) => shadowOf(layer).blur)}
                range={blurRange}
                defaultValue={ranges.shadowBlur.default}
                disabled={disabled}
                onChange={(blur, gestureId) => {
                  setShadow({ blur }, gestureId);
                }}
              />
              {(['offsetX', 'offsetY'] as const).map((key) => (
                <NumberField
                  key={key}
                  label={t(key === 'offsetX' ? 'section.text.x' : 'section.text.y')}
                  name={t(key === 'offsetX' ? 'section.text.shadowX' : 'section.text.shadowY')}
                  unit={t('unit.px')}
                  value={number((layer) => shadowOf(layer)[key])}
                  range={offsetRange}
                  defaultValue={ranges.shadowOffset.default}
                  disabled={disabled}
                  onChange={(value, gestureId) => {
                    setShadow({ [key]: value }, gestureId);
                  }}
                />
              ))}
            </div>
            {shown.some((layer) => layer.shadow) && (
              <button
                type="button"
                className="action-button device-reset"
                disabled={disabled}
                data-focus-home={shadowColourId}
                onClick={(event) => {
                  focusAfterRemoval(() => {
                    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'device' }, unset: ['shadow'], label: 'history.shadow' });
                  }, event.currentTarget);
                  announce(t('announce.softShadow'));
                }}
              >
                <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
                {t('section.device.softShadow')}
              </button>
            )}
          </div>
        )}
        {glareOn === true && (
          <PercentField
            label={t('section.device.glareStrength')}
            field="glareStrength"
            value={number((layer) => layer.glareStrength ?? ranges.glareStrength.default, 2)}
            disabled={disabled}
            onChange={(glareStrength, gestureId) => {
              setAll({ glareStrength }, 'history.deviceGlare', gestureId);
            }}
          />
        )}
      </section>
    </div>
  );
};
