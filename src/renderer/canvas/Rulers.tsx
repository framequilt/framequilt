import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../shared/locales/format';
import type { Rect } from '../engine/geometry';
import type { Size } from '../engine/mapping';
import { rulerTicks, type View } from './view';

export const rulerSize = 20;

type Props = { view: View; box: Rect; design: Size; viewport: Size };

type RulerProps = { origin: number; pxPerUnit: number; length: number; extent: number; axis: 'x' | 'y' };

const Ruler = ({ origin, pxPerUnit, length, extent, axis }: RulerProps) => {
  const { i18n } = useTranslation();
  const ticks = rulerTicks(origin, pxPerUnit, rulerSize, length);
  const place = (at: number) => (axis === 'x' ? { left: at } : { top: at });
  return (
    <div className={`ruler ruler-${axis}`} data-testid={`ruler-${axis}`} aria-hidden="true">
      <div className="ruler-extent" style={axis === 'x' ? { left: origin, width: extent * pxPerUnit } : { top: origin, height: extent * pxPerUnit }} />
      {ticks.minor.map((tick) => (
        <span key={`m${String(tick.at)}`} className="ruler-tick" style={place(tick.at)} />
      ))}
      {ticks.major.map((tick) => (
        <span key={tick.value} className="ruler-tick ruler-tick-major" style={place(tick.at)}>
          <span className="ruler-label">{formatNumber(tick.value, i18n.language)}</span>
        </span>
      ))}
    </div>
  );
};

/** Editor overlay only: rulers measure the current slide in design units and are never drawn into a slide. */
export const Rulers = ({ view, box, design, viewport }: Props) => {
  const pxPerUnit = (view.zoom * box.width) / design.width;
  return (
    <>
      <Ruler axis="x" origin={view.x + view.zoom * box.x} pxPerUnit={pxPerUnit} length={viewport.width} extent={design.width} />
      <Ruler axis="y" origin={view.y + view.zoom * box.y} pxPerUnit={pxPerUnit} length={viewport.height} extent={design.height} />
      <div className="ruler-corner" aria-hidden="true" />
    </>
  );
};
