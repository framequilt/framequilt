import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AssetHash, DeviceLayer, StatusBar } from '../shared/model/types';
import { isStatusTime, ranges } from '../shared/ranges';
import { plainRange, SpokenField } from './BackgroundControls';
import { useAssetStore, useEditorStore } from './editor';
import { offscreen } from './engine/canvas';
import { removeHidden } from './hidden-characters';
import { sharedValue } from './number-field';
import { toneOver } from './status-bar-tone';
import { pressed, shared, Toggle } from './TextPanel';

/** The tone that stands out on the top of a layer's screen; light for a screenshot not read yet and for a screen without one. */
const useTone = (hashes: readonly AssetHash[]): ((layer: DeviceLayer) => StatusBar['tone']) => {
  const assets = useAssetStore();
  const pictures = useRef(new Map<AssetHash, OffscreenCanvas>());
  const wanted = [...new Set(hashes)].join(' ');
  useEffect(() => {
    for (const hash of wanted.split(' ')) {
      if (hash === '' || pictures.current.has(hash)) continue;
      void assets.thumbnail(hash).then((picture) => {
        // A bitmap the store closed meanwhile reports a zero size; the copy is safe from that.
        if (!picture || picture.width === 0) return;
        const copy = offscreen(picture.width, picture.height);
        copy.drawImage(picture, 0, 0);
        pictures.current.set(hash, copy.canvas);
      });
    }
  }, [assets, wanted]);
  return (layer) => {
    const picture = layer.screenshotAsset === null ? undefined : pictures.current.get(layer.screenshotAsset);
    return picture ? toneOver(picture, layer) : 'light';
  };
};

const longestTime = 8;
const characters = (text: string): string[] => Array.from(removeHidden(text));
// `maxLength` would count UTF-16 code units, and the hidden characters too.
const cut = (text: string): string => characters(text).slice(0, longestTime).join('');

const TimeField = ({ value, disabled, onChange }: { value: string | null; disabled: boolean; onChange: (time: string) => void }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // Refuses a key in a full field, so the text and the caret stay; only the native event tells typing from a paste, which is cut instead.
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    const onBeforeInput = (event: InputEvent): void => {
      const full = characters(node.value).length >= longestTime && node.selectionStart === node.selectionEnd;
      if (full && event.inputType === 'insertText') event.preventDefault();
    };
    node.addEventListener('beforeinput', onBeforeInput);
    return () => {
      node.removeEventListener('beforeinput', onBeforeInput);
    };
  }, []);
  const commit = (): void => {
    const time = draft?.trim() ?? '';
    setDraft(null);
    if (isStatusTime(time) && time !== value) onChange(time);
  };
  return (
    <label className="text-field">
      <span className="field-label">{t('section.device.statusTime')}</span>
      <input
        ref={field}
        className="text-input"
        value={draft ?? value ?? ''}
        placeholder={value === null ? t('field.mixed') : undefined}
        disabled={disabled}
        spellCheck={false}
        onChange={(event) => {
          // A change to the value would end an open composition and leave the letters typed for it.
          setDraft((event.nativeEvent as InputEvent).isComposing ? event.target.value : cut(event.target.value));
        }}
        onCompositionEnd={(event) => {
          setDraft(cut(event.currentTarget.value));
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          // Enter and Escape then choose or drop the composed text.
          if (event.nativeEvent.isComposing) {
            event.stopPropagation();
            return;
          }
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

/** The status bar of `layers`, which must all be devices that can show one. */
export const StatusBarControls = ({ layers, disabled }: { layers: readonly DeviceLayer[]; disabled: boolean }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const toneFor = useTone(layers.flatMap((layer) => layer.screenshotAsset ?? []));
  const on = pressed(layers.map((layer) => layer.statusBar !== undefined));
  const bars = layers.flatMap((layer) => layer.statusBar ?? []);
  const label = 'history.statusBar';

  const change = (patch: Partial<StatusBar>, gestureId: string = crypto.randomUUID()): void => {
    for (const layer of layers) {
      const bar = layer.statusBar ?? { time: '9:41', battery: ranges.batteryLevel.default, tone: toneFor(layer) };
      store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'device', statusBar: { ...bar, ...patch } }, label, gestureId });
    }
  };

  return (
    <>
      <div className="text-toggles">
        <Toggle
          label={t('section.device.statusBar')}
          on={on}
          disabled={disabled}
          onPress={() => {
            if (on === true) store.dispatch({ type: 'setLayerProps', layerIds: layers.map((layer) => layer.id), patch: { type: 'device' }, unset: ['statusBar'], label });
            else change({});
          }}
        />
      </div>
      {on === true && (
        <div className="background-controls" role="group" aria-label={t('section.device.statusBar')}>
          <TimeField
            value={shared(bars.map((bar) => bar.time.trim()))}
            disabled={disabled}
            onChange={(time) => {
              change({ time });
            }}
          />
          <SpokenField
            label={t('section.device.statusBattery')}
            unit={t('unit.percent')}
            value={sharedValue(bars.map((bar) => bar.battery), 0) ?? 0}
            range={plainRange('batteryLevel', 0)}
            defaultValue={ranges.batteryLevel.default}
            slider
            disabled={disabled}
            onChange={(battery, gestureId) => {
              change({ battery }, gestureId);
            }}
          />
          <div className="text-field">
            <span id="device-status-tone-label" className="field-label">
              {t('section.device.statusTone')}
            </span>
            <div className="segmented background-kind" role="radiogroup" aria-labelledby="device-status-tone-label">
              {(['light', 'dark'] as const).map((tone) => (
                <label key={tone} className="segment">
                  <input
                    type="radio"
                    name="device-status-tone"
                    checked={shared(bars.map((bar) => bar.tone)) === tone}
                    disabled={disabled}
                    onChange={() => {
                      change({ tone });
                    }}
                  />
                  <span>{t(`section.device.statusTone.${tone}`)}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
