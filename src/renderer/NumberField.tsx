import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { clampTo, dragTo, formatNumber, parseNumber, stepBy, wheelStep, type NumberRange } from './number-field';
import { followPointer } from './pointer';

type Props = {
  /** Short text shown beside the value; it is also the drag handle. */
  label: string;
  /** Accessible name; defaults to `label`. */
  name?: string;
  unit: string;
  /** 'mixed' when the selected items differ; typing a value then sets it on all of them. */
  value: number | 'mixed';
  range: NumberRange;
  /** Double-click on the label or slider returns to this. */
  defaultValue: number;
  slider?: boolean;
  /** Limits of the slider when they are narrower than `range`; a value beyond them rests at the slider's end. */
  sliderRange?: { min: number; max: number };
  /** A CSS background for the slider track that shows what the range changes, such as a gradient. */
  track?: string;
  disabled?: boolean;
  /** Calls sharing a gesture id belong to one drag, wheel run or arrow run, so the caller makes them one undo step. */
  onChange: (value: number, gestureId: string) => void;
};

// Wheel turns and arrow presses closer together than this are one undo step.
const runMs = 500;
const sliderSteps: Partial<Record<string, number>> = { ArrowUp: 1, ArrowRight: 1, PageUp: 1, ArrowDown: -1, ArrowLeft: -1, PageDown: -1 };

/** A number with its unit that changes by typing, dragging the label or the slider, the wheel while focused and under the pointer, and arrow keys. */
export const NumberField = ({ label, name = label, unit, value, range, defaultValue, slider = false, sliderRange = range, track, disabled = false, onChange }: Props) => {
  const { t } = useTranslation();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const run = useRef<{ id: string; at: number } | null>(null);
  const drag = useRef<{ pointerId: number; x: number; start: number; id: string } | null>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const sliderDrag = useRef<string | null>(null);
  const stopSlider = useRef<(() => void) | null>(null);
  const shown = value === 'mixed' ? '' : formatNumber(value, range.precision);
  const valueText = value === 'mixed' ? t('field.mixed') : `${shown} ${unit}`.trim();

  const runId = (): string => {
    const now = performance.now();
    const current = run.current && now - run.current.at < runMs ? run.current.id : crypto.randomUUID();
    run.current = { id: current, at: now };
    return current;
  };

  const change = (next: number, gestureId: string): void => {
    if (next !== value) onChange(next, gestureId);
  };

  const step = (steps: number, large: boolean): void => {
    if (value === 'mixed' || disabled) return;
    setDraft(null);
    change(stepBy(value, steps, large, range), runId());
  };

  const commit = (): void => {
    if (draft === null) return;
    const parsed = parseNumber(draft, range);
    setDraft(null);
    if (parsed !== null) change(parsed, crypto.randomUUID());
  };

  // React's wheel listener is passive, and a turn that changes the value must not scroll the panel.
  // Without focus the turn is always the panel's scroll, so a field passing under the pointer never catches it.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const onWheel = (event: WheelEvent): void => {
      const steps = wheelStep(event);
      if (steps === 0 || !node.contains(document.activeElement)) return;
      event.preventDefault();
      stepRef.current(steps, event.shiftKey);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', onWheel);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const keys: Partial<Record<string, [number, boolean]>> = {
      ArrowUp: [1, event.shiftKey],
      ArrowDown: [-1, event.shiftKey],
      PageUp: [1, true],
      PageDown: [-1, true],
    };
    const stepKey = keys[event.key];
    if (stepKey) {
      event.preventDefault();
      step(...stepKey);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape' && draft !== null) {
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
    }
  };

  const onLabelMove = (event: globalThis.PointerEvent): void => {
    const current = drag.current;
    if (!current) return;
    setDraft(null);
    change(dragTo(current.start, event.clientX - current.x, event.shiftKey, range), current.id);
  };
  // The window listeners outlive this render, so they call the latest handler, which sees the latest value.
  const labelMove = useRef(onLabelMove);
  labelMove.current = onLabelMove;
  useEffect(
    () => () => {
      stopFollowing.current?.();
      stopSlider.current?.();
    },
    [],
  );
  const onLabelDown = (event: PointerEvent<HTMLLabelElement>): void => {
    if (event.button !== 0 || disabled || value === 'mixed') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, start: value, id: crypto.randomUUID() };
    stopFollowing.current?.();
    stopFollowing.current = followPointer(event.pointerId, {
      move: (moved) => {
        labelMove.current(moved);
      },
      end: () => {
        drag.current = null;
        stopFollowing.current = null;
      },
    });
  };

  const reset = (): void => {
    if (!disabled) change(clampTo(defaultValue, range), crypto.randomUUID());
  };

  return (
    <div ref={root} className="number-field" data-disabled={disabled ? 'true' : undefined}>
      <div className="number-box">
        <label
          htmlFor={id}
          className="number-label"
          title={name}
          onPointerDown={onLabelDown}
          onDoubleClick={reset}
        >
          {label}
        </label>
        <input
          id={id}
          className="number-input"
          type="text"
          inputMode="decimal"
          role="spinbutton"
          aria-label={name}
          aria-valuenow={value === 'mixed' ? undefined : Number(shown)}
          aria-valuemin={range.min}
          aria-valuemax={range.max}
          aria-valuetext={valueText}
          placeholder={value === 'mixed' ? t('field.mixed') : undefined}
          disabled={disabled}
          value={draft ?? shown}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={commit}
        />
        <span className="number-unit" aria-hidden="true">
          {unit}
        </span>
      </div>
      {slider && (
        <input
          type="range"
          className="number-slider"
          data-track={track === undefined ? undefined : 'true'}
          style={track === undefined ? undefined : { background: track }}
          aria-label={t('field.slider', { name })}
          aria-valuenow={value === 'mixed' ? undefined : Number(shown)}
          aria-valuetext={valueText}
          min={sliderRange.min}
          max={sliderRange.max}
          step={range.step}
          disabled={disabled}
          value={value === 'mixed' ? defaultValue : value}
          onPointerDown={(event) => {
            sliderDrag.current = crypto.randomUUID();
            stopSlider.current?.();
            stopSlider.current = followPointer(event.pointerId, {
              move: () => undefined,
              end: () => {
                sliderDrag.current = null;
                stopSlider.current = null;
              },
            });
          }}
          onKeyDown={(event) => {
            const direction = sliderSteps[event.key];
            if (direction === undefined || value === 'mixed') return;
            const paged = event.key.startsWith('Page');
            const beyond = value > sliderRange.max || value < sliderRange.min || value === (direction > 0 ? sliderRange.max : sliderRange.min);
            // The browser steps from the thumb, which rests at the end while the value lies beyond it.
            if (!beyond && (paged || !event.shiftKey)) return;
            event.preventDefault();
            step(direction, paged || event.shiftKey);
          }}
          onChange={(event) => {
            change(clampTo(Number(event.target.value), range), sliderDrag.current ?? runId());
          }}
          onDoubleClick={reset}
        />
      )}
    </div>
  );
};
