import { useEffect, useRef } from 'react';
import type { Id } from '../../shared/model/types';
import type { Insets } from '../engine/mapping';
import type { Preview } from './preview';

type Props = {
  preview: Preview;
  slideId: Id;
  /** Device pixels of the picture. */
  width: number;
  height: number;
  dpr: number;
  /** Zoom shown divided by the zoom the picture is drawn at; not 1 only while a zoom gesture settles. */
  scale: number;
  placeholder: string;
  /** Safe area as fractions of the slide, or null when guides are hidden. */
  safeArea: Insets | null;
};

export const SlideView = ({ preview, slideId, width, height, dpr, scale, placeholder, safeArea }: Props) => {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvas.current) return;
    return preview.attach(slideId, canvas.current);
  }, [preview, slideId]);

  useEffect(() => {
    preview.setSize(slideId, width, height);
  }, [preview, slideId, width, height]);

  return (
    // Once settled, the CSS size equals the backing size divided by the pixel ratio, so the browser never resamples the slide.
    <div className="slide-frame" style={{ width: (width / dpr) * scale, height: (height / dpr) * scale, background: placeholder }}>
      <canvas ref={canvas} className="slide-canvas" data-slide-id={slideId} aria-hidden="true" />
      {safeArea && (
        <div
          className="safe-area"
          data-testid="safe-area"
          aria-hidden="true"
          style={{
            top: `${String(safeArea.top * 100)}%`,
            right: `${String(safeArea.right * 100)}%`,
            bottom: `${String(safeArea.bottom * 100)}%`,
            left: `${String(safeArea.left * 100)}%`,
          }}
        />
      )}
    </div>
  );
};
