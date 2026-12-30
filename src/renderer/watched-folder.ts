import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WatchedFile, WatchedFolder } from '../shared/ipc';
import type { AssetHash } from '../shared/model/types';
import { announce, notify } from './announce';
import { useEditorStore } from './editor';
import { focusAfterRemoval } from './focus-after-removal';
import type { readImages, Refusal } from './import-files';
import { addFromFolder } from './upload-actions';

export type FolderControls = { choose: () => void; refresh: () => void; stop: () => void };

type Read = (file: File) => ReturnType<typeof readImages>;

/** Takes the files that main finds in the watched folder, one at a time. `read` checks one as a dropped file is; `refuse` lists one with its reason. Both must be stable. */
export const useWatchedFolder = (read: Read, refuse: (refusal: Refusal) => void): { folder: WatchedFolder | null; controls: FolderControls } => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const [folder, setFolder] = useState<WatchedFolder | null>(null);
  const shown = useRef<WatchedFolder | null>(null);
  // How often the user has stopped. An answer that was on its way then may be out of date, so main is asked again.
  const stops = useRef(0);
  const taking = useRef<Promise<void>>(Promise.resolve());
  // The pictures each file of the folder has held, oldest first, by the number of the watch and the file's name.
  const versions = useRef(new Map<string, AssetHash[]>());

  const { take, controls } = useMemo(() => {
    const nameOf = ({ name }: WatchedFolder): string => (name === '' ? t('section.uploads.folder.unnamed') : name);
    const show = (next: WatchedFolder | null): void => {
      shown.current = next;
      setFolder(next);
    };
    const end = (next: WatchedFolder): void => {
      if (next.state === 'watching') return;
      // Its buttons go, and one of them may have the focus.
      focusAfterRemoval(() => {
        show(next);
      });
      notify(t(`section.uploads.folder.${next.state}`, { name: nameOf(next) }));
    };

    const add = async ({ name, bytes }: WatchedFile, id: number, gestureId: string): Promise<void> => {
      const { assets, refused } = bytes ? await read(new File([bytes], name)) : { assets: [], refused: [{ name, error: 'file-too-large' as const }] };
      if (shown.current?.id !== id) return;
      refused.forEach(refuse);
      const [asset] = assets;
      if (!asset) return;
      const key = `${String(id)}/${name}`;
      const before = versions.current.get(key) ?? [];
      const outcome = addFromFolder(store, asset, before, gestureId);
      versions.current.set(key, [...before.filter((hash) => hash !== asset.sha256), asset.sha256]);
      if (outcome === 'updated') notify(t('announce.imageUpdated', { name }));
      else if (outcome === 'added') announce(t('announce.imageFromFolder', { name }));
    };

    const takeAll = async (): Promise<void> => {
      const gestureId = crypto.randomUUID();
      for (;;) {
        const before = stops.current;
        const result = await window.framequilt.nextFolderFile();
        if (stops.current !== before) continue;
        const next = result.ok ? result.value.folder : null;
        if (!result.ok || !next) return;
        if (shown.current?.id === next.id && shown.current.state !== next.state) end(next);
        else if (shown.current?.id !== next.id) show(next);
        const { file } = result.value;
        if (!file) return;
        await add(file, next.id, gestureId).catch(() => {
          refuse({ name: file.name, error: 'unreadable' });
        });
      }
    };

    const failed = (): void => {
      notify(t('error.internal'));
    };
    const take = (): void => {
      taking.current = taking.current.then(takeAll).catch(() => undefined);
    };
    return {
      take,
      controls: {
        choose: () => {
          const before = stops.current;
          void window.framequilt.chooseFolder().then((result) => {
            if (!result.ok) {
              failed();
              return;
            }
            if (stops.current !== before) {
              take();
              return;
            }
            const next = result.value;
            if (!next || next.id === shown.current?.id) return;
            if (next.state !== 'watching') {
              end(next);
              return;
            }
            show(next);
            announce(t('section.uploads.folder.watching', { name: nameOf(next) }));
          });
        },
        refresh: () => {
          void window.framequilt.refreshFolder().then((result) => {
            if (!result.ok) failed();
            else if (result.value.nothingNew && shown.current) notify(t('announce.folderNothingNew', { name: nameOf(shown.current) }));
          });
        },
        stop: () => {
          const ending = shown.current;
          if (!ending) return;
          stops.current += 1;
          show(null);
          void window.framequilt.stopFolder();
          announce(t('announce.folderStopped', { name: nameOf(ending) }));
        },
      },
    };
  }, [read, refuse, store, t]);

  useEffect(() => {
    // The page may be new while main still watches, so it asks once without a call.
    take();
    return window.framequilt.onFolderNews(take);
  }, [take]);

  return { folder, controls };
};
