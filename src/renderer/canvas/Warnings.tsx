import { TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Layer } from '../../shared/model/types';
import type { RenderWarning } from '../engine/render';

type Props = { warnings: RenderWarning[]; layers: readonly Layer[] };

export const Warnings = ({ warnings, layers }: Props) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const count = warnings.length;
  return (
    <div className="slide-warnings">
      <button
        type="button"
        className="warnings-button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" />
        {t('warnings.count', { count })}
      </button>
      <ul id={listId} className="warnings-list" hidden={!open}>
        {warnings.map((warning, index) => {
          const layer = layers.find((candidate) => candidate.id === warning.layerId);
          return (
            <li key={`${warning.kind}-${warning.layerId ?? ''}-${String(index)}`}>
              {layer ? t('warnings.onLayer', { warning: t(`warning.${warning.kind}`), layer: layer.name }) : t(`warning.${warning.kind}`)}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
