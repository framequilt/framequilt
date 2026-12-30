import { Blend, Grid3x3, Image as ImageIcon, PaintBucket, Search, Sparkles, Unlink, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Asset, Id, ImageBackground, PanoramaFill } from '../shared/model/types';
import { ranges } from '../shared/ranges';
import { announce, announceAfterReadouts, cancelSettled } from './announce';
import { asOwnEdit, backgroundChanged, GradientControls, GrainField, ImageControls, MeshControls, PatternControls, SolidControls, type Commit } from './BackgroundControls';
import { backgroundPresets, matchPresets, type BackgroundPreset } from './background-presets';
import { useEditorState, useEditorStore } from './editor';
import { EnginePicture } from './EnginePicture';
import { acceptedImages } from './import-files';
import { chosenSlides, useSlidePick } from './slide-pick';
import { backgroundStyles, imagesShownFor, panoramaRun, switchStyle, type BackgroundStyle } from './state/backgrounds';
import type { Command } from './state/commands';
import { useUploads } from './uploads';

const styleIcons: Record<BackgroundStyle, LucideIcon> = { solid: PaintBucket, gradient: Blend, mesh: Sparkles, image: ImageIcon, pattern: Grid3x3 };
const presetColumns = 4;
const presetPicture = { width: 60, height: 80 };
export const accepted = acceptedImages;
const targets = ['slide', 'all', 'panorama'] as const;
type Target = (typeof targets)[number];
type Remembered = Partial<Record<BackgroundStyle, PanoramaFill>>;

const sameFill = (a: PanoramaFill | undefined, b: PanoramaFill | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const useTheme = (): 'dark' | 'light' => {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = (): void => {
      setDark(media.matches);
    };
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
    };
  }, []);
  return dark ? 'dark' : 'light';
};

type PresetGridProps = { presets: readonly BackgroundPreset[]; current: PanoramaFill | undefined; onApply: (preset: BackgroundPreset) => void };

/** One tab stop; the arrow keys, Home and End move between presets and Enter or Space applies one. */
const PresetGrid = ({ presets, current, onApply }: PresetGridProps) => {
  const { t } = useTranslation();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const stop = Math.min(active, presets.length - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const steps: Partial<Record<string, number>> = {
      ArrowRight: stop + 1,
      ArrowLeft: stop - 1,
      ArrowDown: stop + presetColumns,
      ArrowUp: stop - presetColumns,
      Home: 0,
      End: presets.length - 1,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.min(presets.length - 1, Math.max(0, step));
    setActive(next);
    buttons.current[next]?.focus();
  };
  return (
    <div className="preset-grid" role="group" aria-label={t('section.background.presets')} aria-describedby="preset-grid-hint" onKeyDown={onKeyDown}>
      {presets.map((preset, index) => (
        <button
          key={preset.id}
          ref={(node) => {
            buttons.current[index] = node;
          }}
          type="button"
          className="preset-tile"
          aria-pressed={sameFill(preset.fill, current)}
          tabIndex={index === stop ? 0 : -1}
          onFocus={() => {
            setActive(index);
          }}
          onClick={() => {
            onApply(preset);
          }}
        >
          <span className="preset-picture">
            <EnginePicture pictureKey={`preset ${preset.id}`} fill={preset.fill} {...presetPicture} />
          </span>
          <span className="preset-name">{t(preset.name)}</span>
        </button>
      ))}
    </div>
  );
};

type TargetChoiceProps = { current: Target; labelOf: (target: Target) => string; onChoose: (target: Target) => void };

/** Radio buttons as in a toolbar: a choice changes slides, so the arrow keys, Home and End only move the focus and Enter or Space chooses. */
const TargetChoice = ({ current, labelOf, onChoose }: TargetChoiceProps) => {
  const { t } = useTranslation();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState<Target | null>(null);
  const stop = active ?? current;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Each repeat of a held Enter would click the button again.
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      return;
    }
    const at = targets.indexOf(stop);
    const last = targets.length - 1;
    const next = at === last ? 0 : at + 1;
    const previous = at === 0 ? last : at - 1;
    const steps: Partial<Record<string, number>> = { ArrowRight: next, ArrowDown: next, ArrowLeft: previous, ArrowUp: previous, Home: 0, End: last };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons.current[step]?.focus();
  };
  return (
    <div role="toolbar" aria-labelledby="background-target-label" onKeyDown={onKeyDown}>
      <div className="segmented" role="radiogroup" aria-label={t('section.background.targets')} aria-describedby="background-target-hint background-target-note">
        {targets.map((target, index) => (
          <button
            key={target}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            className="segment-button"
            aria-checked={target === current}
            tabIndex={target === stop ? 0 : -1}
            onFocus={() => {
              setActive(target);
            }}
            onBlur={() => {
              setActive(null);
            }}
            onClick={() => {
              // Choosing the slide target again changes no slide; it takes a refusal away.
              if (target !== current || target === 'slide') onChoose(target);
            }}
          >
            {labelOf(target)}
          </button>
        ))}
      </div>
      <p id="background-target-hint" className="visually-hidden">
        {t('section.background.targetHint')}
      </p>
    </div>
  );
};

export const BackgroundPanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const uploads = useUploads();
  const theme = useTheme();
  const { project, slideId, sizeGroupId } = useEditorState();
  const [picked] = useSlidePick();
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Target>('slide');
  const [refused, setRefused] = useState(false);
  // Fills left by a style switch, for each slide or panorama, so a switch back within the visit brings that background's own values.
  const [memory, setMemory] = useState<Partial<Record<Id, Remembered>>>({});
  const [choosingImage, setChoosingImage] = useState(false);
  // The gesture of an edit that gave picked slides sharing a style one fill; its later steps are the same edit.
  const evening = useRef<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);

  const order = project.slides.filter((slide) => slide.groupId === sizeGroupId).map((slide) => slide.id);
  const chosen = chosenSlides(order, picked, slideId);
  const run = panoramaRun(order, chosen);
  // The reason follows the picked slides, so its steps stay true while the user takes them.
  const refusal = refused && !run.ok ? run.reason : null;
  const fillOf = (id: Id): PanoramaFill | undefined => {
    const background = project.slides.find((slide) => slide.id === id)?.background;
    return background?.type === 'panorama' ? project.panoramas.find((panorama) => panorama.id === background.panoramaId)?.background : background;
  };
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  const panoramaId = slide?.background.type === 'panorama' ? slide.background.panoramaId : null;
  const members = panoramaId === null ? [] : order.filter((id) => project.slides.some((candidate) => candidate.id === id && candidate.background.type === 'panorama' && candidate.background.panoramaId === panoramaId));
  const fill = fillOf(slideId);
  const mixed = chosen.length > 1 && chosen.some((id) => !sameFill(fillOf(id), fill));
  const sharedStyle = chosen.every((id) => fillOf(id)?.type === fill?.type);
  const shownTarget: Target = panoramaId !== null ? 'panorama' : target;
  const memoryKey = panoramaId ?? slideId;
  const remembered: Remembered = memory[memoryKey] ?? {};
  const remember = (next: Remembered): void => {
    setMemory((kept) => ({ ...kept, [memoryKey]: next }));
  };
  const imagesShown = imagesShownFor(project.id);
  const images = project.assets.filter((asset) => asset.kind === 'image');
  const nameOf = (asset: Asset): string => asset.name ?? t('section.uploads.unnamed', { width: asset.width ?? 0, height: asset.height ?? 0 });

  useEffect(() => {
    if (fill?.type === 'image') imagesShown.set(slideId, fill.asset);
    else if (fill?.type !== 'solid' || fill.colour !== '#FFFFFF') imagesShown.delete(slideId);
  }, [fill, slideId, imagesShown]);

  // A readout still waiting belongs to the slides and target shown; it is dropped when they change or the section closes.
  useEffect(() => cancelSettled, [slideId, picked, shownTarget]);

  // Background objects are kept as they are by every change that leaves them alone, so a new one means the background changed.
  useEffect(() => {
    const fills = (): unknown[] => {
      const { slides, panoramas } = store.getState().project;
      return [...slides.map((item) => item.background), ...panoramas.map((item) => item.background)];
    };
    let last = fills();
    return store.subscribe(() => {
      const next = fills();
      if (next.length !== last.length || next.some((item, index) => item !== last[index])) backgroundChanged();
      last = next;
    });
  }, [store]);

  useEffect(() => {
    setRefused(false);
  }, [run.ok, project.id]);

  useEffect(() => {
    setChoosingImage(false);
  }, [slideId, picked]);

  const commit: Commit = (next, gestureId, label) => {
    const tag = { gestureId, ...(label === undefined ? {} : { label }) };
    const state = store.getState();
    const groupOrder = state.project.slides.filter((candidate) => candidate.groupId === state.sizeGroupId).map((candidate) => candidate.id);
    const inPanorama = panoramaId !== null && chosen.every((id) => members.includes(id));
    const command: Command =
      target === 'all' && panoramaId === null
        ? { type: 'setSlidesBackground', slideIds: groupOrder, background: next }
        : inPanorama
          ? { type: 'setPanoramaBackground', panoramaId, background: next }
          : { type: 'setSlidesBackground', slideIds: chosen, background: next };
    if (gestureId !== evening.current && !(mixed && sharedStyle && label === undefined)) {
      store.dispatch({ ...command, ...tag });
      return;
    }
    evening.current = gestureId;
    asOwnEdit(() => {
      store.dispatch({ ...command, ...tag });
    });
    announceAfterReadouts('applied', t('announce.appliedToSlides', { count: chosen.length }));
  };

  const applyPreset = (preset: BackgroundPreset): void => {
    commit(preset.fill, crypto.randomUUID(), 'history.backgroundPreset');
    remember({});
    setChoosingImage(false);
    announce(t('announce.backgroundPreset', { name: t(preset.name) }));
  };

  // An image style with no image to show waits for a pick; the fill stays as it is until then.
  const switchTo = (style: BackgroundStyle): void => {
    if (!fill) return;
    const next = switchStyle(fill, style, remembered[style]);
    const usable = next !== null && (next.type !== 'image' || project.assets.some((asset) => asset.sha256 === next.asset));
    setChoosingImage(style === 'image' && !usable);
    // Only the fill left by a switch is remembered, so a preset or an edit in another style never comes back unasked.
    if (fill.type !== style) remember({ ...remembered, [fill.type]: fill });
    if (!usable) {
      announce(t('announce.pickImage'));
      return;
    }
    // Slides that already share the style keep their own values.
    if (chosen.every((id) => fillOf(id)?.type === style)) return;
    commit(next, crypto.randomUUID(), 'history.backgroundStyle');
    announce(t('announce.backgroundStyle', { style: t(`section.background.style.${style}`) }));
  };

  /** Returns the words that say so. */
  const setImage = (asset: Asset, gestureId: string): string => {
    const base = fill?.type === 'image' ? fill : remembered.image?.type === 'image' ? remembered.image : null;
    const next: ImageBackground = base
      ? { ...base, asset: asset.sha256 }
      : { type: 'image', asset: asset.sha256, blur: ranges.backgroundBlur.default, darken: ranges.darken.default, position: { x: ranges.position.default, y: ranges.position.default }, scale: ranges.backgroundScale.default, ...(fill?.grain === undefined ? {} : { grain: fill.grain }) };
    setChoosingImage(false);
    commit(next, gestureId);
    return t('announce.backgroundImage', { name: nameOf(asset) });
  };

  const onImageChosen = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    void uploads
      .read(files, ([first], refused) => {
        if (!first) return t('section.uploads.refused', { count: refused });
        const gestureId = crypto.randomUUID();
        store.dispatch({ type: 'addAsset', asset: first, gestureId, label: 'history.setSlideBackground' });
        return setImage(first, gestureId);
      })
      .catch(() => {
        announce(t('asset-error.unreadable'));
      });
  };

  const chooseTarget = (next: Target): void => {
    if (!fill) return;
    setRefused(false);
    if (next === 'panorama') {
      if (!run.ok) {
        setRefused(true);
        announce(t(`section.background.panorama.${run.reason}`));
        return;
      }
      store.dispatch({ type: 'createPanorama', slideIds: run.slideIds, background: fill });
      setTarget('slide');
      announce(t('announce.panoramaMade', { count: run.slideIds.length }));
      return;
    }
    setTarget(next);
    if (next === 'all') {
      // Every slide of the group gets its own copy of the fill, which also ends a panorama, in one step.
      store.dispatch({ type: 'setSlidesBackground', slideIds: order, background: fill, label: 'history.backgroundAll' });
      announce(t('announce.backgroundAll', { count: order.length }));
      return;
    }
    if (panoramaId !== null) {
      store.dispatch({ type: 'leavePanorama', slideId });
      announce(t('announce.panoramaLeft'));
    }
  };

  const shownStyle: BackgroundStyle | null = choosingImage ? 'image' : sharedStyle ? (fill?.type ?? null) : null;
  const presets = matchPresets(backgroundPresets, query, (key) => t(key));
  const shownImage = imagesShown.get(slideId);
  // Deleting an image turns its backgrounds plain white; until the slide gets another background the section says why.
  const goneImage = shownImage !== undefined && fill?.type === 'solid' && fill.colour === '#FFFFFF' && !project.assets.some((asset) => asset.sha256 === shownImage);
  const targetLabel = (option: Target): string =>
    option === 'slide' ? (chosen.length > 1 ? t('section.background.target.slides', { count: chosen.length }) : t('section.background.target.slide')) : t(`section.background.target.${option}`);

  if (!fill) return null;
  return (
    <div className="background-panel">
      <section className="background-group">
        <h3 id="background-target-label" className="section-subhead">
          {t('section.background.applyTo')}
        </h3>
        <TargetChoice current={shownTarget} labelOf={targetLabel} onChoose={chooseTarget} />
        <div id="background-target-note">
          {panoramaId !== null ? (
            <div className="background-note" data-kind="panorama">
              <p>{t('section.background.panoramaNote', { count: members.length })}</p>
              <button
                type="button"
                className="action-button"
                onClick={() => {
                  chooseTarget('slide');
                }}
              >
                <Unlink size={16} strokeWidth={1.75} aria-hidden="true" />
                {t('section.background.leavePanorama')}
              </button>
            </div>
          ) : refusal ? (
            <p className="background-note" data-kind="refused">
              {t(`section.background.panorama.${refusal}`)}
            </p>
          ) : (
            shownTarget === 'all' && <p className="section-hint">{t('section.background.allNote', { count: order.length })}</p>
          )}
        </div>
      </section>

      <section className="background-group" aria-labelledby="background-presets-label">
        <h3 id="background-presets-label" className="section-subhead">
          {t('section.background.presets')}
        </h3>
        <label className="uploads-search">
          <Search size={14} strokeWidth={2} aria-hidden="true" />
          <input
            type="search"
            className="text-input"
            aria-label={t('section.background.searchPresets')}
            placeholder={t('section.background.searchPresets')}
            value={query}
            maxLength={200}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        {presets.length === 0 ? (
          <p className="section-hint">{t('section.background.noPresetMatch', { query: query.trim() })}</p>
        ) : (
          <PresetGrid presets={presets} current={mixed ? undefined : fill} onApply={applyPreset} />
        )}
        <p id="preset-grid-hint" className="visually-hidden">
          {t('section.background.presetHint')}
        </p>
      </section>

      <section className="background-group" aria-labelledby="background-style-label">
        <h3 id="background-style-label" className="section-subhead">
          {t('section.background.style')}
        </h3>
        {goneImage && (
          <p className="background-note" data-kind="refused" role="status">
            {t('section.background.imageGone')}
          </p>
        )}
        <div className="background-styles" role="radiogroup" aria-labelledby="background-style-label">
          {backgroundStyles.map((style) => {
            const Icon = styleIcons[style];
            return (
              <label key={style} className="background-style">
                <input
                  id={`background-style-${style}`}
                  type="radio"
                  name="background-style"
                  checked={shownStyle === style}
                  onChange={() => {
                    switchTo(style);
                  }}
                />
                <span>
                  <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                  {t(`section.background.style.${style}`)}
                </span>
              </label>
            );
          })}
        </div>
        {mixed && panoramaId === null && refusal === null && shownTarget !== 'all' && (
          <p className="background-note" data-kind="mixed">
            {t('section.background.mixed', { count: chosen.length })}
          </p>
        )}
        {shownStyle === 'solid' && fill.type === 'solid' && <SolidControls fill={fill} mixed={mixed} commit={commit} />}
        {shownStyle === 'gradient' && fill.type === 'gradient' && <GradientControls fill={fill} commit={commit} />}
        {shownStyle === 'mesh' && fill.type === 'mesh' && <MeshControls fill={fill} commit={commit} />}
        {shownStyle === 'pattern' && fill.type === 'pattern' && <PatternControls fill={fill} commit={commit} theme={theme} />}
        {shownStyle === 'image' && (
          <ImageControls
            fill={fill.type === 'image' ? fill : null}
            images={images}
            nameOf={nameOf}
            onPick={(asset) => {
              announce(setImage(asset, crypto.randomUUID()));
            }}
            onAdd={() => chooser.current?.click()}
            commit={commit}
          />
        )}
        <input ref={chooser} type="file" accept={accepted} hidden data-testid="background-image-file" onChange={onImageChosen} />
      </section>

      {!mixed && (
        <section className="background-group" aria-label={t('section.background.grain')}>
          <GrainField fill={fill} commit={commit} />
        </section>
      )}
    </div>
  );
};
