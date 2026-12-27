import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AlignEdge } from '../state/selection';
import { unavailableWhen } from '../unavailable';

type Props = { count: number; onAlign: (edge: AlignEdge) => void; onDistribute: (axis: 'horizontal' | 'vertical') => void };

const aligns: [AlignEdge, LucideIcon][] = [
  ['left', AlignStartVertical],
  ['centre', AlignCenterVertical],
  ['right', AlignEndVertical],
  ['top', AlignStartHorizontal],
  ['middle', AlignCenterHorizontal],
  ['bottom', AlignEndHorizontal],
];

export const AlignToolbar = ({ count, onAlign, onDistribute }: Props) => {
  const { t } = useTranslation();
  const scope = count === 1 ? 'slide' : 'selection';
  return (
    <div className="align-toolbar" role="toolbar" aria-label={t('align.toolbar')}>
      {aligns.map(([edge, Icon]) => (
        <button
          key={edge}
          type="button"
          className="instrument-button"
          aria-label={t(`align.${scope}.${edge}`)}
          title={t(`align.${scope}.${edge}`)}
          onClick={() => {
            onAlign(edge);
          }}
        >
          <Icon size={16} strokeWidth={1.75} />
        </button>
      ))}
      <span className="instrument-divider" aria-hidden="true" />
      {(
        [
          ['horizontal', AlignHorizontalDistributeCenter],
          ['vertical', AlignVerticalDistributeCenter],
        ] as const
      ).map(([axis, Icon]) => (
        <button
          key={axis}
          type="button"
          className="instrument-button"
          aria-label={t(`align.distribute.${axis}`)}
          title={t(`align.distribute.${axis}`)}
          {...unavailableWhen(count < 3, () => {
            onDistribute(axis);
          })}
        >
          <Icon size={16} strokeWidth={1.75} />
        </button>
      ))}
    </div>
  );
};
