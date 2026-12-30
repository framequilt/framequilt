import { FolderSync } from 'lucide-react';
import { useRef } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { WatchedFolder } from '../shared/ipc';
import { spendHeldKey } from './focus-after-removal';
import type { FolderControls } from './watched-folder';

export const WatchedFolderRow = ({ folder, controls }: { folder: WatchedFolder | null; controls: FolderControls }) => {
  const { t } = useTranslation();
  const chooser = useRef<HTMLButtonElement>(null);
  const watching = folder?.state === 'watching';
  const name = folder?.name === '' ? t('section.uploads.folder.unnamed') : folder?.name;
  const another = watching ? t('section.uploads.folder.another') : undefined;
  return (
    <div className="watched-folder" role="group" aria-label={t('section.uploads.folder.label')} data-watching={watching ? 'true' : undefined}>
      {folder && !watching && (
        <p className="background-note" data-kind="refused">
          {t(`section.uploads.folder.${folder.state === 'gone' ? 'gone' : 'too-many'}`, { name })}
        </p>
      )}
      {watching && (
        <span className="watched-folder-name" title={name}>
          {t('section.uploads.folder.watching', { name })}
        </span>
      )}
      {/* One element in both states, so the focus stays on it when the watch starts. */}
      <button
        ref={chooser}
        type="button"
        className={watching ? 'icon-button' : 'action-button'}
        aria-label={another}
        title={another}
        aria-describedby={watching ? undefined : 'watched-folder-hint'}
        onClick={controls.choose}
      >
        <FolderSync size={16} strokeWidth={1.75} aria-hidden="true" />
        {!watching && t('section.uploads.folder.watch')}
      </button>
      {watching ? (
        <div className="watched-folder-buttons">
          <button type="button" className="action-button" onClick={controls.refresh}>
            {t('section.uploads.folder.refresh')}
          </button>
          <button
            type="button"
            className="action-button"
            onClick={() => {
              flushSync(controls.stop);
              chooser.current?.focus();
              // A key still held must not open the folder dialog.
              spendHeldKey();
            }}
          >
            {t('section.uploads.folder.stop')}
          </button>
        </div>
      ) : (
        <p id="watched-folder-hint" className="section-hint">
          {t('section.uploads.folder.hint')}
        </p>
      )}
    </div>
  );
};
