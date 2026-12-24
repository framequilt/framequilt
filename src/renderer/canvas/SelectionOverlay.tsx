import type { PointerEvent } from 'react';
import type { Point } from '../../shared/model/types';
import type { Rect } from '../engine/geometry';
import { resizeCursor, type Frame, type Handle } from './transform';

export type OverlayLine = { from: Point; to: Point };

type Props = {
  /** The selection's frame in viewport CSS px, or null without a selection. */
  frame: Frame | null;
  /** Outlines of each selected layer when several are selected, as corner lists in viewport CSS px. */
  outlines: Point[][];
  handles: boolean;
  lines: OverlayLine[];
  marquee: Rect | null;
  angle: { at: Point; text: string } | null;
  /** Design-unit box of the selection, for tests and assistive tools that read attributes. */
  box: { x: number; y: number; w: number; h: number; rotation: number } | null;
  onHandleDown: (handle: Handle | 'rotate', event: PointerEvent<SVGElement>) => void;
};

const handles: Handle[] = [
  { x: -1, y: -1 },
  { x: 0, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: 0 },
];

// CSS px: handles keep this size at every zoom.
const handleSize = 9;
const handleHit = 18;
const rotateReach = 26;

const pointIn = (frame: Frame, x: number, y: number): Point => {
  const radians = (frame.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: frame.cx + x * cos - y * sin, y: frame.cy + x * sin + y * cos };
};

const points = (corners: readonly Point[]): string => corners.map((corner) => `${String(corner.x)},${String(corner.y)}`).join(' ');

const corners = (frame: Frame): Point[] => [
  pointIn(frame, -frame.w / 2, -frame.h / 2),
  pointIn(frame, frame.w / 2, -frame.h / 2),
  pointIn(frame, frame.w / 2, frame.h / 2),
  pointIn(frame, -frame.w / 2, frame.h / 2),
];

/** Editor overlay only: drawn above the slides in screen pixels and never part of a rendered slide. */
export const SelectionOverlay = ({ frame, outlines, handles: showHandles, lines, marquee, angle, box, onHandleDown }: Props) => {
  const top = frame && pointIn(frame, 0, -frame.h / 2);
  const knob = frame && pointIn(frame, 0, -frame.h / 2 - rotateReach);
  return (
    <>
      <svg className="selection-overlay" aria-hidden="true">
        {lines.map((line) => (
          <g key={`${String(line.from.x)},${String(line.from.y)},${String(line.to.x)},${String(line.to.y)}`} className="snap-line" data-testid="snap-line">
            <line className="instrument-halo" x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} />
            <line className="instrument-line" x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} />
          </g>
        ))}
        {outlines.map((outline) => (
          <polygon key={points(outline)} className="selection-outline" points={points(outline)} />
        ))}
        {frame && (
          <g
            className="selection-frame"
            data-testid="selection-frame"
            data-x={box?.x}
            data-y={box?.y}
            data-w={box?.w}
            data-h={box?.h}
            data-rotation={box?.rotation}
          >
            <polygon className="instrument-halo" points={points(corners(frame))} />
            <polygon className="instrument-line" points={points(corners(frame))} />
            {showHandles && top && knob && (
              <>
                <line className="instrument-halo" x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} />
                <line className="instrument-line" x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} />
                <g
                  className="selection-handle rotate-handle"
                  data-testid="rotate-handle"
                  onPointerDown={(event) => {
                    onHandleDown('rotate', event);
                  }}
                >
                  <circle cx={knob.x} cy={knob.y} r={handleHit / 2} className="handle-hit" />
                  <circle cx={knob.x} cy={knob.y} r={handleSize / 2 + 0.5} className="handle-face" />
                </g>
                {handles.map((handle) => {
                  const at = pointIn(frame, (handle.x * frame.w) / 2, (handle.y * frame.h) / 2);
                  return (
                    <g
                      key={`${String(handle.x)}${String(handle.y)}`}
                      className="selection-handle"
                      data-testid={`handle-${String(handle.x)}-${String(handle.y)}`}
                      style={{ cursor: resizeCursor(handle, frame.rotation) }}
                      transform={`translate(${String(at.x)} ${String(at.y)}) rotate(${String(frame.rotation)})`}
                      onPointerDown={(event) => {
                        onHandleDown(handle, event);
                      }}
                    >
                      <rect x={-handleHit / 2} y={-handleHit / 2} width={handleHit} height={handleHit} className="handle-hit" />
                      <rect x={-handleSize / 2} y={-handleSize / 2} width={handleSize} height={handleSize} rx={1.5} className="handle-face" />
                    </g>
                  );
                })}
              </>
            )}
          </g>
        )}
        {marquee && (
          <rect className="marquee" data-testid="marquee" x={marquee.x} y={marquee.y} width={marquee.width} height={marquee.height} />
        )}
      </svg>
      {angle && (
        <span className="angle-readout" style={{ left: angle.at.x + 16, top: angle.at.y + 16 }}>
          {angle.text}
        </span>
      )}
    </>
  );
};
