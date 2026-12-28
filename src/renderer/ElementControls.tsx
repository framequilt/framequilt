import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { GroupLayer, Layer } from '../shared/model/types';
import { cancelSettled } from './BackgroundControls';
import { useEditorState } from './editor';
import { EnginePicture } from './EnginePicture';
import type { Size } from './engine/mapping';

/** Adds the layer `make` builds for the slide in view, and says so, or that the slide is full. */
export type AddLayer = (make: (design: Size) => Exclude<Layer, GroupLayer>) => void;

/** The selected layers of one type: `ids` are those a change reaches, `shown` those whose values the controls show. */
export const useSelected = <T extends Layer['type']>(type: T) => {
  const { project, slideId, selection } = useEditorState();
  const layers = (project.slides.find((slide) => slide.id === slideId)?.layers ?? []).filter(
    (layer): layer is Extract<Layer, { type: T }> => layer.type === type && selection.includes(layer.id),
  );
  const unlocked = layers.filter((layer) => !layer.locked);
  const ids = unlocked.map((layer) => layer.id);
  // A readout still waiting belongs to the layers shown when it was made. Every edit gives a new list, so the ids are compared.
  const selected = selection.join(' ');
  useEffect(() => cancelSettled, [slideId, selected]);
  return { layers, unlocked, shown: unlocked.length > 0 ? unlocked : layers, ids, disabled: unlocked.length === 0, locked: layers.length - unlocked.length };
};

export const LockedNote = ({ count }: { count: number }) => {
  const { t } = useTranslation();
  return count === 0 ? null : (
    <p className="locked-note" role="status">
      {t('inspector.lockedSome', { count })}
    </p>
  );
};

/** The layer alone in the middle of a picture of `width` by `height` CSS px, with a little room around it; `pictureKey` must name all it shows. */
export const LayerPicture = ({ layer, pictureKey, width, height }: { layer: Layer; pictureKey: string; width: number; height: number }) => {
  const design = { width: Math.max(layer.w, (layer.h * width) / height) * 1.12, height: Math.max(layer.h, (layer.w * height) / width) * 1.12 };
  const placed = { ...layer, x: (design.width - layer.w) / 2, y: (design.height - layer.h) / 2 };
  return <EnginePicture pictureKey={pictureKey} fill={{ type: 'solid', colour: '#00000000' }} design={design} layers={[placed]} width={width} height={height} />;
};
