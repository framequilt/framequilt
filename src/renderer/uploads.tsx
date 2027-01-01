import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { WatchedFolder } from '../shared/ipc';
import type { Asset } from '../shared/model/types';
import { announce, joinSentences } from './announce';
import { useCaptures, type Captures } from './capture';
import { useAssetStore, useEditorStore } from './editor';
import { assetDragType, assetName, readImages, transferredFiles, type Refusal } from './import-files';
import { isTextField } from './text-field';
import { addToLibrary } from './upload-actions';
import { useWatchedFolder, type FolderControls } from './watched-folder';

/** Where a drop under the pointer would go. */
export type DropHint = 'library' | 'slide' | 'device';

export type ImportStatus = { reading: { done: number; total: number } | null; refused: Refusal[] };

type Uploads = {
  status: ImportStatus;
  /** Reads the files into the asset store one batch at a time, showing progress; resolves with the images added, each named.
   * `use` puts them to use at once, and what it returns is said in place of how many were added. */
  read: (files: readonly File[], use?: (added: Asset[], refused: number) => string) => Promise<Asset[]>;
  dismissRefused: () => void;
  /** Lists every file as not read, for a read that failed before it could sort them. */
  refuseAll: (files: readonly File[]) => void;
  /** What the drop overlay says while a drag is over a part of the window that handles its own drops. */
  setDropHint: (hint: DropHint | null) => void;
  /** The folder the user watches, or whose watch ended by itself. */
  folder: WatchedFolder | null;
  folderControls: FolderControls;
  captures: Captures;
};

const UploadsContext = createContext<Uploads | null>(null);

export const useUploads = (): Uploads => {
  const uploads = useContext(UploadsContext);
  if (!uploads) throw new Error('useUploads needs an UploadsProvider');
  return uploads;
};

const modalOpen = (): boolean => document.querySelector('dialog:modal') !== null;

type Props = { onPasteLayers: () => void; children: ReactNode };

/** Reads dropped, pasted and chosen images for the whole window, and shows the drop state over it. */
export const UploadsProvider = ({ onPasteLayers, children }: Props) => {
  const { t } = useTranslation();
  const assets = useAssetStore();
  const store = useEditorStore();
  const [status, setStatus] = useState<ImportStatus>({ reading: null, refused: [] });
  const [dragging, setDragging] = useState<'files' | 'asset' | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pasteLayers = useRef(onPasteLayers);
  pasteLayers.current = onPasteLayers;

  const { inTurn, uploads, intoLibrary } = useMemo(() => {
    const inTurn = <T,>(run: () => Promise<T>): Promise<T> => {
      const result = queue.current.then(run);
      queue.current = result.catch(() => undefined);
      return result;
    };
    const readBatch = async (files: readonly File[], use: Parameters<Uploads['read']>[1]): Promise<Asset[]> => {
      setStatus((current) => ({ ...current, reading: { done: 0, total: files.length } }));
      const result = await readImages(files, assets.add, (done) => {
        setStatus((current) => ({ ...current, reading: { done, total: files.length } }));
      });
      setStatus({ reading: null, refused: result.refused });
      if (use) {
        announce(use(result.assets, result.refused.length));
        return result.assets;
      }
      const known = new Set(store.getState().project.assets.map((asset) => asset.sha256));
      const fresh = result.assets.filter((asset) => !known.has(asset.sha256)).length;
      const already = result.assets.length - fresh;
      const parts = [
        ...(fresh > 0 ? [t('announce.imagesAdded', { count: fresh })] : []),
        ...(already > 0 ? [t('announce.imagesKnown', { count: already })] : []),
        ...(result.refused.length > 0 ? [t('section.uploads.refused', { count: result.refused.length })] : []),
      ];
      if (parts.length > 0) announce(joinSentences(t, parts));
      return result.assets;
    };
    const uploads: Omit<Uploads, 'status' | 'folder' | 'folderControls' | 'captures'> = {
      read: (files, use) => {
        if (files.length === 0) return Promise.resolve([]);
        return inTurn(() => readBatch(files, use));
      },
      dismissRefused: () => {
        setStatus((current) => ({ ...current, refused: [] }));
      },
      refuseAll: (files) => {
        const refused = files.map((file) => ({ name: assetName(file.name) ?? '', error: 'unreadable' as const }));
        setStatus({ reading: null, refused });
        announce(t('section.uploads.refused', { count: refused.length }));
      },
      setDropHint: setHint,
    };
    // Nothing reaches the project when a step fails, so the files are listed as not added and can be added again.
    const intoLibrary = (files: File[]): Promise<void> =>
      uploads
        .read(files)
        .then((added) => {
          addToLibrary(store, added);
        })
        .catch(() => {
          uploads.refuseAll(files);
        });
    return { inTurn, uploads, intoLibrary };
  }, [assets, store, t]);

  // A file of the watched folder comes unasked, so it shows no progress and leaves the list of refused files as it is but for its own line.
  const readQuietly = useCallback((file: File) => inTurn(() => readImages([file], assets.add, () => undefined)), [assets, inTurn]);
  const refuse = useCallback(
    (refusal: Refusal): void => {
      setStatus((current) => ({ ...current, refused: [...current.refused, refusal] }));
      announce(t('announce.fileRefused', { name: refusal.name }));
    },
    [t],
  );
  const { folder, controls } = useWatchedFolder(readQuietly, refuse);
  const captures = useCaptures(intoLibrary);
  const value = useMemo(() => ({ ...uploads, status, folder, folderControls: controls, captures }), [uploads, status, folder, controls, captures]);

  useEffect(() => {
    const kindOf = (data: DataTransfer | null): 'files' | 'asset' | null =>
      data?.types.includes('Files') ? 'files' : data?.types.includes(assetDragType) ? 'asset' : null;
    // Every drag over the window is taken, so a dropped link or file never makes the page navigate away.
    const onDragEnter = (event: DragEvent): void => {
      event.preventDefault();
      setDragging(kindOf(event.dataTransfer));
    };
    // Parts of the window with their own drop targets stop the drag events they handle and set the hint themselves.
    const onDragOver = (event: DragEvent): void => {
      onDragEnter(event);
      const files = kindOf(event.dataTransfer) === 'files';
      if (event.dataTransfer) event.dataTransfer.dropEffect = files ? 'copy' : 'none';
      setHint(files ? 'library' : null);
    };
    const onDragLeave = (event: DragEvent): void => {
      if (event.relatedTarget === null) setDragging(null);
    };
    // Capture phase, so the state clears even when a target below stops the drop.
    const onDropCapture = (): void => {
      setDragging(null);
      setHint(null);
    };
    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      void intoLibrary(transferredFiles(event.dataTransfer));
    };
    const onPaste = (event: ClipboardEvent): void => {
      if (isTextField(document.activeElement) || modalOpen()) return;
      event.preventDefault();
      const files = transferredFiles(event.clipboardData);
      if (files.length === 0) {
        pasteLayers.current();
        return;
      }
      void intoLibrary(files);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDropCapture, true);
    window.addEventListener('dragend', onDropCapture);
    window.addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDropCapture, true);
      window.removeEventListener('dragend', onDropCapture);
      window.removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
    };
  }, [intoLibrary]);

  const shown = dragging !== null && hint !== null ? hint : null;
  useEffect(() => {
    if (shown) announce(t(`uploads.drop.${shown}`));
  }, [shown, t]);

  const overlay = useRef<HTMLDivElement>(null);
  const showing = shown !== null;
  useLayoutEffect(() => {
    const node = overlay.current;
    // The last one shown in the top layer is on top, so the hint covers an open popover; a modal dialog stays over the hint.
    if (!node || !showing || modalOpen()) return;
    node.showPopover();
    return () => {
      node.hidePopover();
    };
  }, [showing]);

  return (
    <UploadsContext value={value}>
      {children}
      <div ref={overlay} popover="manual" className="drop-overlay" data-testid="drop-overlay" data-hint={shown ?? undefined} hidden={shown === null} aria-hidden="true">
        {shown && <span className="drop-overlay-label">{t(`uploads.drop.${shown}`)}</span>}
      </div>
    </UploadsContext>
  );
};
