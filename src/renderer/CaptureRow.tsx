import { LoaderCircle, MonitorSmartphone, Smartphone, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CaptureSource } from '../shared/ipc';
import type { Captures } from './capture';

const icons: Record<CaptureSource, LucideIcon> = { simulator: MonitorSmartphone, android: Smartphone };

export const CaptureRow = ({ sources, captures }: { sources: readonly CaptureSource[]; captures: Captures }) => {
  const { t } = useTranslation();
  return (
    <div className="capture-row" role="group" aria-labelledby="capture-label">
      <span id="capture-label" className="capture-label">
        {t('section.uploads.capture.label')}
      </span>
      {sources.map((source) => {
        const busy = captures.busy.includes(source);
        const Icon = busy ? LoaderCircle : icons[source];
        return (
          // Not `disabled`, which would take the focus away from it.
          <button
            key={source}
            type="button"
            className="action-button"
            aria-label={t(`section.uploads.capture.${source}.name`)}
            aria-disabled={busy}
            aria-busy={busy}
            onKeyDown={(event) => {
              // One press is one picture, also when the key stays down past the end of a capture.
              if (event.repeat && event.key === 'Enter') event.preventDefault();
            }}
            onClick={() => {
              captures.take(source);
            }}
          >
            <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
            {t(`section.uploads.capture.${source}.short`)}
          </button>
        );
      })}
      {captures.refused !== null && (
        <p className="background-note" data-kind="refused">
          {captures.refused}
        </p>
      )}
    </div>
  );
};
