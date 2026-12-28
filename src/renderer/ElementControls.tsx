import { useEffect, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { GroupLayer, Layer, Project } from '../shared/model/types';
import { cancelSettled } from './announce';
import { tileBeside } from './DevicePicker';
import { useEditorState } from './editor';
import { EnginePicture } from './EnginePicture';
import { paintedBounds } from './engine/bounds';
import type { Size } from './engine/mapping';

/** Adds the layer `make` builds for the slide in view, and says so, or that the slide is full. */
export type AddLayer = (make: (design: Size) => Exclude<Layer, GroupLayer>) => void;

/** The language every text of the project has. */
export const defaultLocale = ({ locales }: Project): string => locales.find((locale) => locale.isDefault)?.code ?? locales[0]?.code ?? 'en';

/** Moves the focus from the tile at `from` for an arrow key, Home or End. */
export const moveInGrid = (event: KeyboardEvent, tiles: readonly HTMLElement[], from: number): void => {
  const steps: Partial<Record<string, () => number>> = {
    ArrowRight: () => from + 1,
    ArrowLeft: () => from - 1,
    ArrowDown: () => tileBeside(tiles, from, 1),
    ArrowUp: () => tileBeside(tiles, from, -1),
    Home: () => 0,
    End: () => tiles.length - 1,
  };
  const step = steps[event.key];
  if (!step) return;
  event.preventDefault();
  tiles[Math.min(tiles.length - 1, Math.max(0, step()))]?.focus();
};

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
  const painted = paintedBounds(layer, []);
  const design = { width: Math.max(painted.width, (painted.height * width) / height) * 1.12, height: Math.max(painted.height, (painted.width * height) / width) * 1.12 };
  const placed = { ...layer, x: layer.x - painted.x + (design.width - painted.width) / 2, y: layer.y - painted.y + (design.height - painted.height) / 2 };
  return <EnginePicture pictureKey={pictureKey} fill={{ type: 'solid', colour: '#00000000' }} design={design} layers={[placed]} width={width} height={height} />;
};
