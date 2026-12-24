import { Magnet, Maximize, Minus, Plus, Ruler } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type Props = {
  zoom: number;
  guides: boolean;
  snap: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomFit: () => void;
  onToggleGuides: () => void;
  onToggleSnap: () => void;
};

export const CanvasControls = ({ zoom, guides, snap, onZoomIn, onZoomOut, onZoomReset, onZoomFit, onToggleGuides, onToggleSnap }: Props) => {
  const { t } = useTranslation();
  const percent = Math.round(zoom * 100);
  return (
    <div className="canvas-controls" role="group" aria-label={t('canvas.controls')}>
      <button
        type="button"
        className="instrument-button"
        aria-pressed={guides}
        aria-label={t('canvas.guides')}
        title={t('canvas.guides')}
        onClick={onToggleGuides}
      >
        <Ruler size={16} strokeWidth={1.75} />
      </button>
      <button type="button" className="instrument-button" aria-pressed={snap} aria-label={t('canvas.snap')} title={t('canvas.snap')} onClick={onToggleSnap}>
        <Magnet size={16} strokeWidth={1.75} />
      </button>
      <span className="instrument-divider" aria-hidden="true" />
      <button type="button" className="instrument-button" aria-label={t('canvas.zoomOut')} title={t('canvas.zoomOut')} onClick={onZoomOut}>
        <Minus size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className="instrument-button zoom-level"
        aria-label={t('canvas.zoomReset', { percent })}
        title={t('canvas.zoomResetHint')}
        onClick={onZoomReset}
      >
        {t('canvas.zoomPercent', { percent })}
      </button>
      <button type="button" className="instrument-button" aria-label={t('canvas.zoomIn')} title={t('canvas.zoomIn')} onClick={onZoomIn}>
        <Plus size={16} strokeWidth={1.75} />
      </button>
      <button type="button" className="instrument-button" aria-label={t('canvas.zoomFit')} title={t('canvas.zoomFit')} onClick={onZoomFit}>
        <Maximize size={16} strokeWidth={1.75} />
      </button>
      <span className="visually-hidden" role="status">
        {t('canvas.zoomStatus', { percent })}
      </span>
    </div>
  );
};
