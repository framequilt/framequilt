import { Check, GalleryHorizontalEnd, ImagePlus, Images, Laptop, Plus, Search, Smartphone, Tablet, TabletSmartphone, Trash, TriangleAlert, Watch, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Device } from '../shared/devices/devices';
import { formatParts } from '../shared/locales/format';
import type { Asset, AssetHash } from '../shared/model/types';
import { announce, joinSentences } from './announce';
import { CaptureRow } from './CaptureRow';
import { DeleteAssetDialog } from './DeleteAssetDialog';
import { fittingDevice } from './device-fit';
import { useAssetStore, useEditorState, useEditorStore } from './editor';
import { EmptyState } from './EmptyState';
import { focusAfterRemoval, spendHeldKey } from './focus-after-removal';
import { fold } from '../shared/fold';
import { acceptedImages, assetDragType, byName, carriesImages, transferredFiles } from './import-files';
import { assetUsage, assetUses } from './state/assets';
import { addToLibrary, importScreenshots, placeImages, setScreenshot } from './upload-actions';
import { useUploads } from './uploads';
import { WatchedFolderRow } from './WatchedFolderRow';

const accepted = `${acceptedImages},image/svg+xml`;
// Only macOS has a decoder for HEIC. The picker offers such files everywhere, so the refusal can say what to do instead.
const onMac = navigator.userAgent.includes('Macintosh');
const captureSources = onMac ? (['simulator', 'android'] as const) : (['android'] as const);
const formats = onMac ? 'section.uploads.formatsMac' : 'section.uploads.formats';
// Tiles per row of the library grid; the up and down arrows move by this many.
const columns = 3;

const kindIcons: Record<Device['kind'], LucideIcon> = { phone: Smartphone, foldable: TabletSmartphone, tablet: Tablet, watch: Watch, laptop: Laptop, frameless: Smartphone };

// The device class in one word beside its icon, so the tiles can be told apart at a glance; the sentence is in the tile's name.
const FitBadge = ({ kind, title }: { kind: Device['kind']; title: string | undefined }) => {
  const { t } = useTranslation();
  const Icon = kindIcons[kind];
  return (
    <span className="asset-badge asset-fit" title={title}>
      <Icon size={12} strokeWidth={2} aria-hidden="true" />
      <span>{t(`section.uploads.kind.${kind}`)}</span>
    </span>
  );
};

export type Watch = (node: Element, onNear: (near: boolean) => void) => () => void;

// One observer for every tile, rooted at the scrolling section and with no margin: each drawn tile costs about 1 MB, however small its picture.
export const useNearView = (): Watch => {
  const observer = useRef<IntersectionObserver | null>(null);
  const listeners = useRef(new Map<Element, (near: boolean) => void>());
  useEffect(
    () => () => {
      observer.current?.disconnect();
      observer.current = null;
    },
    [],
  );
  return useCallback((node, onNear) => {
    observer.current ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) listeners.current.get(entry.target)?.(entry.isIntersecting);
      },
      { root: node.closest('.section-body'), rootMargin: '0px' },
    );
    const watching = observer.current;
    listeners.current.set(node, onNear);
    watching.observe(node);
    return () => {
      watching.unobserve(node);
      listeners.current.delete(node);
    };
  }, []);
};

/** Only a tile in the visible part holds a drawn picture; one outside it keeps its place with the empty frame. `load` must be stable for a picture. */
export const LazyPicture = ({ load, watch, children }: { load: () => Promise<ImageBitmap | null>; watch: Watch; children?: ReactNode }) => {
  const frame = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => (frame.current ? watch(frame.current, setNear) : undefined), [watch]);
  useEffect(() => {
    const node = canvas.current;
    if (!near || !node) return;
    let live = true;
    void load().then((bitmap) => {
      // A bitmap the store closed meanwhile reports a zero size.
      if (!live || !bitmap || bitmap.width === 0) return;
      node.width = bitmap.width;
      node.height = bitmap.height;
      node.getContext('2d')?.drawImage(bitmap, 0, 0);
    });
    return () => {
      live = false;
      // Frees the pixels now rather than when the element is collected.
      node.width = 0;
      node.height = 0;
    };
  }, [load, near]);
  return (
    <span ref={frame} className="asset-thumb-frame">
      {near && (
        <span className="asset-thumb-clip">
          <canvas ref={canvas} className="asset-thumb" width={0} height={0} aria-hidden="true" />
        </span>
      )}
      {children}
    </span>
  );
};

export const Thumbnail = ({ hash, ...rest }: { hash: AssetHash; watch: Watch; children?: ReactNode }) => {
  const assets = useAssetStore();
  return <LazyPicture load={useCallback(() => assets.thumbnail(hash), [assets, hash])} {...rest} />;
};

export const UploadsPanel = () => {
  const { t, i18n } = useTranslation();
  const store = useEditorStore();
  const state = useEditorState();
  const uploads = useUploads();
  const { project, slideId, selection } = state;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<AssetHash | null>(null);
  const [asking, setAsking] = useState<AssetHash | null>(null);
  const [dropping, setDropping] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const screenshotChooser = useRef<HTMLInputElement>(null);
  const tiles = useRef(new Map<AssetHash, HTMLDivElement>());
  const actions = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const watch = useNearView();

  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const nameOf = (asset: Asset): string => asset.name ?? t('section.uploads.unnamed', { width: asset.width ?? 0, height: asset.height ?? 0 });
  const usage = assetUsage(project);
  const slideNames = new Map(project.slides.map((slide) => [slide.id, slide.name]));
  const images = project.assets.filter((asset) => asset.kind === 'image');
  const needle = fold(query.trim());
  const shown = images.filter((asset) => fold(nameOf(asset)).includes(needle));
  const current = shown.find((asset) => asset.sha256 === active) ?? shown[0];
  const slideLayers = project.slides.find((slide) => slide.id === slideId)?.layers ?? [];
  const devices = slideLayers.filter((layer) => layer.type === 'device' && !layer.locked && selection.includes(layer.id)).map((layer) => layer.id);

  // The action bar is sticky over the bottom of the scrolling section, so focus alone can leave the tile under it.
  const reveal = (hash: AssetHash): void => {
    const tile = tiles.current.get(hash);
    const section = tile?.closest('.section-body');
    const bar = actions.current;
    if (!tile || !section || !bar) return;
    const box = tile.getBoundingClientRect();
    const covered = box.bottom - bar.getBoundingClientRect().top;
    const above = section.getBoundingClientRect().top - box.top;
    if (covered > 0) section.scrollTop += covered;
    else if (above > 0) section.scrollTop -= above;
  };

  const focusTile = (hash: AssetHash | undefined): void => {
    if (hash === undefined) return;
    tiles.current.get(hash)?.focus();
    reveal(hash);
  };

  const addFiles = async (files: readonly File[]): Promise<void> => {
    addToLibrary(store, await uploads.read(files));
  };

  const importFiles = async (files: readonly File[]): Promise<void> => {
    await uploads.read([...files].sort(byName), (added, refused) => {
      importScreenshots(store, added, (number) => t('slide.defaultName', { number }));
      return joinSentences(t, [added.length > 0 ? t('announce.screenshotsPlaced', { count: added.length }) : t('announce.noScreenshots'), ...(refused > 0 ? [t('section.uploads.refused', { count: refused })] : [])]);
    });
  };

  // Nothing reaches the project when a read fails, so every file is listed as not read and can be tried again.
  const readOrRefuse = (read: (files: readonly File[]) => Promise<void>, files: readonly File[]): void => {
    read(files).catch(() => {
      uploads.refuseAll(files);
    });
  };

  const onChosen = (read: (files: readonly File[]) => Promise<void>) => (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // Cleared, so choosing the same files again still reports a change.
    event.target.value = '';
    readOrRefuse(read, files);
  };

  const addToSlide = (asset: Asset): void => {
    placeImages(store, [asset], slideId, nameOf);
    announce(t('announce.imageAddedToSlide', { name: nameOf(asset), slide: slideNames.get(slideId) ?? '' }));
  };

  const useAsScreenshot = (asset: Asset): void => {
    if (devices.length === 0) return;
    setScreenshot(store, [asset], slideId, devices);
    announce(t('announce.screenshotSet', { name: nameOf(asset), count: devices.length }));
  };

  const remove = (asset: Asset): void => {
    // Also closes the question: the page behind it takes focus again only once it has closed.
    focusAfterRemoval(() => {
      setAsking(null);
      store.dispatch({ type: 'removeAsset', sha256: asset.sha256 });
    }, tiles.current.get(asset.sha256));
    announce(t('announce.imageDeleted', { name: nameOf(asset) }));
    const next = shown.find((other) => tiles.current.get(other.sha256) === document.activeElement);
    if (!next) return;
    setActive(next.sha256);
    reveal(next.sha256);
  };

  const askToDelete = (asset: Asset): void => {
    if (assetUses(project, asset.sha256).length === 0) {
      remove(asset);
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(asset.sha256);
    spendHeldKey();
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // A right-click focuses a tile without choosing it; the keys act on the one that has the focus.
    const focused = shown.find((asset) => tiles.current.get(asset.sha256) === event.target);
    if (!focused || event.altKey || event.metaKey || event.ctrlKey) return;
    const at = shown.indexOf(focused);
    const steps: Partial<Record<string, number>> = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: shown.length - 1 };
    const step = steps[event.key];
    // Taken here, so the editor's own uses of these keys (nudge, delete layers) do not run as well.
    if (step !== undefined) {
      event.preventDefault();
      const next = shown[Math.min(shown.length - 1, Math.max(0, step))];
      setActive(next?.sha256 ?? null);
      focusTile(next?.sha256);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      addToSlide(focused);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      askToDelete(focused);
    }
  };

  const onDropzoneDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    uploads.setDropHint('library');
    setDropping(true);
  };

  const asked = images.find((asset) => asset.sha256 === asking);
  const { reading, refused } = uploads.status;
  // Once the library has images, the dropzone shrinks to one row so the grid gets the room.
  const compact = images.length > 0;

  return (
    <div className="uploads">
      <button
        type="button"
        className="dropzone"
        data-focus-home
        data-drop={dropping ? 'true' : undefined}
        data-compact={compact ? 'true' : undefined}
        title={compact ? t(formats) : undefined}
        aria-labelledby="uploads-choose"
        aria-describedby="uploads-formats"
        onClick={() => chooser.current?.click()}
        onDragOver={onDropzoneDragOver}
        onDragLeave={() => {
          setDropping(false);
        }}
        onDrop={(event) => {
          if (!carriesImages(event.dataTransfer)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropping(false);
          readOrRefuse(addFiles, transferredFiles(event.dataTransfer));
        }}
      >
        <span className="dropzone-icon" aria-hidden="true">
          <ImagePlus size={20} strokeWidth={1.75} />
        </span>
        <span id="uploads-choose" className="dropzone-title">
          {t('section.uploads.choose')}
        </span>
        <span className="dropzone-text" aria-hidden="true">
          {t('section.uploads.dropHere')}
        </span>
        <span id="uploads-formats" className="dropzone-formats">
          {t(formats)}
        </span>
      </button>
      <input ref={chooser} type="file" accept={accepted} multiple hidden data-testid="choose-images" onChange={onChosen(addFiles)} />

      <div className="uploads-import">
        <button type="button" className="action-button" aria-describedby="uploads-import-hint" onClick={() => screenshotChooser.current?.click()}>
          <GalleryHorizontalEnd size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.uploads.importScreenshots')}
        </button>
        <p id="uploads-import-hint" className="section-hint">
          {t('section.uploads.importHint')}
        </p>
        <input ref={screenshotChooser} type="file" accept={accepted} multiple hidden data-testid="import-screenshots" onChange={onChosen(importFiles)} />
      </div>

      <WatchedFolderRow folder={uploads.folder} controls={uploads.folderControls} />

      <CaptureRow sources={captureSources} captures={uploads.captures} />

      {reading && (
        <div className="uploads-progress">
          <progress max={reading.total} value={reading.done} aria-label={t('section.uploads.readingLabel')} />
          <span aria-hidden="true">{t('section.uploads.reading', reading)}</span>
        </div>
      )}

      {refused.length > 0 && (
        <section className="uploads-refused" aria-labelledby="uploads-refused-title">
          <header>
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
            <h3 id="uploads-refused-title">{t('section.uploads.refused', { count: refused.length })}</h3>
            <button type="button" className="icon-button" aria-label={t('section.uploads.dismissRefused')} onClick={() => { focusAfterRemoval(uploads.dismissRefused); }}>
              <X size={16} strokeWidth={2} />
            </button>
          </header>
          <ul tabIndex={0} aria-labelledby="uploads-refused-title">
            {refused.map((refusal, index) => (
              <li key={`${String(index)} ${refusal.name}`}>
                <span className="uploads-refused-name">{refusal.name === '' ? t('section.uploads.unnamedFile') : refusal.name}</span>
                <span className="uploads-refused-error">{t(onMac && refusal.error === 'unsupported-format' ? 'asset-error.unsupported-formatMac' : `asset-error.${refusal.error}`)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="uploads-library" aria-labelledby="uploads-library-title">
        <header className="uploads-library-header">
          <h3 id="uploads-library-title" className="section-subhead">
            {t('section.uploads.library')}
          </h3>
          {images.length > 0 && <span className="uploads-count">{t('section.uploads.count', { count: images.length })}</span>}
        </header>
        {images.length === 0 ? (
          <EmptyState icon={Images} title={t('section.uploads.emptyTitle')} body={t('section.uploads.emptyBody')} />
        ) : (
          <>
            <label className="uploads-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input
                type="search"
                className="text-input"
                aria-label={t('section.uploads.search')}
                placeholder={t('section.uploads.search')}
                value={query}
                maxLength={200}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
            </label>
            {shown.length === 0 ? (
              <p className="section-hint">{t('section.uploads.noMatch', { query: query.trim() })}</p>
            ) : (
              <div className="asset-grid" role="listbox" aria-label={t('section.uploads.gridLabel')} aria-describedby="uploads-grid-hint" onKeyDown={onGridKeyDown}>
                {shown.map((asset) => {
                  const name = nameOf(asset);
                  const usedOn = (usage.get(asset.sha256) ?? []).map((id) => slideNames.get(id) ?? '');
                  const fit = fittingDevice({ width: asset.width ?? 0, height: asset.height ?? 0 });
                  const size = { width: asset.width ?? 0, height: asset.height ?? 0 };
                  const used = usedOn.length > 0 ? t('section.uploads.usedOn', { slides: list.format(usedOn) }) : t('section.uploads.unused');
                  const fits = fit && t('section.uploads.fits', { device: fit.label });
                  const selected = asset === current;
                  return (
                    <div
                      key={asset.sha256}
                      ref={(node) => {
                        if (node) tiles.current.set(asset.sha256, node);
                        else tiles.current.delete(asset.sha256);
                      }}
                      className="asset-tile"
                      role="option"
                      aria-selected={selected}
                      aria-label={formatParts([name, t('section.uploads.sizeLabel', size), used, ...(fits ? [fits] : [])], i18n.language)}
                      tabIndex={selected ? 0 : -1}
                      draggable
                      onFocus={(event) => {
                        // A pressed tile waits for its click: naming it in the actions can change their height, which moves the tile from under the pointer.
                        if (!event.currentTarget.matches(':active')) setActive(asset.sha256);
                      }}
                      onClick={() => {
                        setActive(asset.sha256);
                        reveal(asset.sha256);
                      }}
                      onDoubleClick={() => {
                        addToSlide(asset);
                      }}
                      onDragStart={(event) => {
                        setActive(asset.sha256);
                        event.dataTransfer.setData(assetDragType, asset.sha256);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                    >
                      <Thumbnail hash={asset.sha256} watch={watch}>
                        {usedOn.length > 0 && (
                          <span className="asset-used" title={used}>
                            <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                            <span>{list.format(usedOn)}</span>
                          </span>
                        )}
                      </Thumbnail>
                      <span className="asset-name" title={name}>
                        {name}
                      </span>
                      <span className="asset-size">{t('section.uploads.size', size)}</span>
                      {fit && <FitBadge kind={fit.kind} title={fits} />}
                    </div>
                  );
                })}
              </div>
            )}
            <p id="uploads-grid-hint" className="visually-hidden">
              {t('section.uploads.gridHint')}
            </p>
          </>
        )}
      </section>

      {current && (
        <div ref={actions} className="asset-actions" role="group" aria-label={t('section.uploads.actionsFor', { name: nameOf(current) })}>
          {/* Names in the tiles are cut to fit; this line is where the keyboard reads the selected one in full. */}
          <p className="asset-actions-name" aria-hidden="true">
            {t('section.uploads.selected', { name: nameOf(current) })}
          </p>
          <div className="asset-actions-row">
            <button
              type="button"
              className="action-button"
              onClick={() => {
                addToSlide(current);
              }}
            >
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
              {t('section.uploads.addToSlide')}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('section.uploads.useAsScreenshot')}
              title={devices.length > 0 ? t('section.uploads.useAsScreenshot') : t('section.uploads.needsDevice')}
              aria-disabled={devices.length === 0}
              aria-describedby={devices.length === 0 ? 'uploads-needs-device' : undefined}
              onClick={() => {
                useAsScreenshot(current);
              }}
            >
              <Smartphone size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="icon-button danger-icon"
              aria-label={t('section.uploads.delete')}
              title={t('section.uploads.delete')}
              onClick={() => {
                askToDelete(current);
              }}
            >
              <Trash size={18} strokeWidth={1.75} />
            </button>
          </div>
          {devices.length === 0 && (
            <p id="uploads-needs-device" className="visually-hidden">
              {t('section.uploads.needsDevice')}
            </p>
          )}
        </div>
      )}

      {asked && (
        <DeleteAssetDialog
          name={nameOf(asked)}
          uses={assetUses(project, asked.sha256)}
          onCancel={() => {
            // The page behind the dialog takes focus again only once it has closed.
            flushSync(() => {
              setAsking(null);
            });
            opener.current?.focus();
            spendHeldKey();
          }}
          onConfirm={() => {
            remove(asked);
          }}
        />
      )}
    </div>
  );
};
