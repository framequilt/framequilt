import { Replace, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatHex, parseColour } from '../shared/colour';
import { searchElements } from '../shared/elements/search';
import type { Element } from '../shared/elements/validate';
import type { ElementLayer } from '../shared/model/types';
import { announce } from './announce';
import { elementPack } from './assets/elements/elements';
import { PercentField } from './BackgroundControls';
import { ColourControl } from './ColourControl';
import { useEditorState, useEditorStore } from './editor';
import { elementThumbnail } from './element-thumbnails';
import { LayerPicture, LockedNote, moveInGrid, useSelected, type AddLayer } from './ElementControls';
import { spendHeldKey } from './focus-after-removal';
import { newElementLayer } from './layers';
import { sharedValue } from './number-field';
import { SaveElement } from './SaveElement';
import { pressed, shared, Toggle } from './TextPanel';
import { isTextField } from './text-field';
import { LazyPicture, useNearView, type Watch } from './UploadsPanel';
import { useDraft } from './use-draft';

type PackElement = Element & { packId: string };

const packs = [elementPack];
const objects: PackElement[] = packs.flatMap(({ id: packId, elements }) => elements.map((element) => ({ ...element, packId })));
export const objectOf = ({ packId, elementId }: ElementLayer): PackElement | undefined => objects.find((object) => object.packId === packId && object.id === elementId);

const above = '[role="dialog"], [role="menu"], .slide-warnings:has([aria-expanded="true"])';

// Any size does: the picture shows the object alone.
const pictureDesign = { width: 1000, height: 1000 };
const defaultTint = '#3D5AFE';
// The tint's alpha is its strength.
const strengthOf = (tint: string): number => {
  const colour = parseColour(tint);
  return colour.ok ? colour.value.a : 1;
};
const withStrength = (tint: string, a: number): string => {
  const colour = parseColour(tint);
  return colour.ok ? formatHex({ ...colour.value, a }) : tint;
};
// Pixels tinted in one frame of a drag, all objects together: half a bundled picture, whose whole takes about 7 ms.
const draftPixels = (1024 * 1024) / 2;

const ObjectPicture = ({ object, watch }: { object: PackElement; watch: Watch }) => <LazyPicture load={useCallback(() => elementThumbnail(object.file), [object])} watch={watch} />;

type TileProps = { object: PackElement; stop: boolean; watch: Watch; onPick: (object: PackElement) => void; onReach: (object: PackElement, tile: HTMLElement) => void };

const ObjectTile = memo(({ object, stop, watch, onPick, onReach }: TileProps) => (
  <button
    type="button"
    className="object-tile"
    aria-label={object.name}
    title={object.name}
    tabIndex={stop ? 0 : -1}
    onFocus={(event) => {
      onReach(object, event.currentTarget);
    }}
    onClick={() => {
      onPick(object);
    }}
  >
    <ObjectPicture object={object} watch={watch} />
  </button>
));
ObjectTile.displayName = 'ObjectTile';

type GridProps = { found: PackElement[]; grouped: boolean; watch: Watch; onPick: (object: PackElement) => void; covers: () => HTMLElement | null };

// One tab stop; the arrow keys, Home and End move between objects.
const ObjectGrid = memo(({ found, grouped, watch, onPick, covers }: GridProps) => {
  const { t } = useTranslation();
  const [active, setActive] = useState<PackElement | null>(null);
  const stop = Math.max(0, active ? found.indexOf(active) : 0);
  const onReach = useCallback(
    (object: PackElement, tile: HTMLElement): void => {
      setActive(object);
      const bar = covers();
      // Only for keys: a press must not move the tile from under the pointer.
      if (!bar || !tile.matches(':focus-visible')) return;
      const covered = tile.getBoundingClientRect().bottom + 6 - bar.getBoundingClientRect().top;
      if (covered > 0) tile.closest('.section-body')?.scrollBy(0, covered);
    },
    [covers],
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    moveInGrid(event, [...event.currentTarget.querySelectorAll<HTMLElement>('.object-tile')], stop);
  };
  const tiles = (members: PackElement[]) => (
    <div className="object-grid">
      {members.map((object) => (
        <ObjectTile key={`${object.packId} ${object.id}`} object={object} stop={object === found[stop]} watch={watch} onPick={onPick} onReach={onReach} />
      ))}
    </div>
  );
  return (
    <div className="object-groups" role="group" aria-label={t('section.elements.objects')} aria-describedby="object-grid-hint" onKeyDown={onKeyDown}>
      {grouped
        ? [...Map.groupBy(found, ({ category }) => category)].map(([category, members]) => (
            <div key={category} className="model-group" role="group" aria-label={category}>
              <h4 className="field-label">{category}</h4>
              {tiles(members)}
            </div>
          ))
        : tiles(found)}
      <p id="object-grid-hint" className="visually-hidden">
        {t('section.elements.gridHint')}
      </p>
    </div>
  );
});
ObjectGrid.displayName = 'ObjectGrid';

export const ObjectsTab = ({ add }: { add: AddLayer }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const watch = useNearView();
  const draftWhilePressed = useDraft();
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLElement>(null);
  const { layers, unlocked, shown, ids, disabled, locked } = useSelected('element');
  const { slideId, selection } = useEditorState();
  // The selection whose objects the next pick replaces; any other one, also for a moment, ends the wait for good.
  const [waiting, setWaiting] = useState<string | null>(null);
  const selected = [slideId, ...selection, ...ids].join(' ');
  const replacing = waiting === selected;
  if (waiting !== null && !replacing) setWaiting(null);
  const replaced = useRef(false);
  useEffect(() => {
    if (!replacing) return;
    replaced.current = false;
    // Capture phase, so Escape ends the wait before the editor's own Escape lets the object go.
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // What is open above the panel takes the key; its repeats must not reach the wait once that has closed.
      if (document.querySelector('dialog:modal') || (event.target instanceof Element && event.target.closest(above))) {
        spendHeldKey();
        return;
      }
      if (!isTextField(event.target instanceof Element ? event.target : null)) event.preventDefault();
      spendHeldKey();
      setWaiting(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      // Here, so every way out says it; a pick has its own words.
      if (!replaced.current) announce(t('announce.replaceEnded'));
    };
  }, [replacing, t]);

  const found = useMemo(() => searchElements(objects, query), [query]);
  const [first] = shown;
  const current = first && shown.every((layer) => layer.packId === first.packId && layer.elementId === first.elementId) ? objectOf(first) : undefined;
  const tints = shown.flatMap((layer) => (layer.tint === undefined ? [] : [layer.tint]));
  const tint = shared(shown.map((layer) => layer.tint ?? ''));
  const tintOn = pressed(shown.map((layer) => layer.tint !== undefined));

  const pick = (object: PackElement): void => {
    if (!replacing) {
      add((design) => newElementLayer(design, object.packId, object));
      return;
    }
    const gestureId = crypto.randomUUID();
    for (const layer of unlocked) {
      // A name the user gave stays.
      const name = layer.name === objectOf(layer)?.name ? object.name : layer.name;
      store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'element', packId: object.packId, elementId: object.id, name }, label: 'history.replaceElement', gestureId });
    }
    replaced.current = true;
    setWaiting(null);
    announce(t('announce.elementReplaced', { name: object.name }));
  };
  // Stable, so the grid is drawn again only for another search, not for each edit of the slide.
  const latestPick = useRef(pick);
  latestPick.current = pick;
  const onPick = useCallback((object: PackElement) => {
    latestPick.current(object);
  }, []);
  const covers = useCallback(() => bar.current, []);

  const setTint = (tint: (layer: ElementLayer) => string, gestureId: string = crypto.randomUUID()): void => {
    for (const layer of unlocked) store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'element', tint: tint(layer) }, label: 'history.tint', gestureId });
  };

  return (
    <>
      <div className="object-search">
        <label className="uploads-search">
          <Search size={14} strokeWidth={2} aria-hidden="true" />
          <input
            ref={search}
            type="search"
            className="text-input"
            aria-label={t('section.elements.search')}
            placeholder={t('section.elements.search')}
            value={query}
            maxLength={200}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        <p className="uploads-count" role="status">
          {found.length === 0 ? t('section.elements.noMatch', { query: query.trim() }) : t('section.elements.count', { count: found.length })}
        </p>
      </div>
      {found.length === 0 ? (
        <button
          type="button"
          className="action-button object-clear"
          onClick={() => {
            setQuery('');
            search.current?.focus();
          }}
        >
          {t('section.elements.clearSearch')}
        </button>
      ) : (
        <ObjectGrid found={found} grouped={query.trim() === ''} watch={watch} onPick={onPick} covers={covers} />
      )}
      {layers.length > 0 && (
        <section
          ref={bar}
          className="asset-actions object-actions"
          aria-label={t('section.elements.selectedObject', { count: layers.length })}
          onPointerDownCapture={(event) => {
            draftWhilePressed(event, { tintPixels: Math.floor(draftPixels / Math.max(1, unlocked.length)) });
          }}
        >
          <LockedNote count={locked} />
          <div className="device-current">
            <span className="device-current-picture">{current && <LayerPicture layer={{ ...newElementLayer(pictureDesign, current.packId, current), ...(tint ? { tint } : {}) }} pictureKey={`object ${current.packId} ${current.id} ${tint ?? ''}`} width={56} height={56} />}</span>
            <span className="device-current-name">{layers.length > 1 ? t('section.elements.selectedObject', { count: layers.length }) : (current?.name ?? layers[0]?.name)}</span>
            <button
              type="button"
              className="action-button"
              aria-pressed={replacing}
              aria-describedby="object-replace-hint"
              disabled={disabled}
              onClick={() => {
                setWaiting(replacing ? null : selected);
                if (!replacing) announce(t('section.elements.replaceHint'));
              }}
            >
              <Replace size={16} strokeWidth={1.75} aria-hidden="true" />
              {t('section.elements.replace')}
            </button>
            <SaveElement compact />
          </div>
          <p id="object-replace-hint" className="section-hint">
            {replacing ? t('section.elements.replaceHint') : ''}
          </p>
          <div className="object-tint">
            <Toggle
              label={t('section.elements.tint')}
              on={tintOn}
              disabled={disabled}
              onPress={() => {
                if (tintOn === true) store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'element' }, unset: ['tint'], label: 'history.tint' });
                else setTint((layer) => layer.tint ?? defaultTint);
              }}
            />
            {tintOn === true && (
              <ColourControl
                label={t('section.elements.tintColour')}
                value={shared(tints.map((tint) => withStrength(tint, 1)))}
                disabled={disabled}
                onChange={(colour, gestureId) => {
                  setTint((layer) => withStrength(colour, strengthOf(layer.tint ?? defaultTint)), gestureId);
                }}
              />
            )}
          </div>
          {tintOn === true && (
            <PercentField
              label={t('section.elements.tintStrength')}
              field="opacity"
              value={sharedValue(tints.map(strengthOf), 2) ?? 1}
              disabled={disabled}
              onChange={(strength, gestureId) => {
                setTint((layer) => withStrength(layer.tint ?? defaultTint, strength), gestureId);
              }}
            />
          )}
        </section>
      )}
    </>
  );
};
