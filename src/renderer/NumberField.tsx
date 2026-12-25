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
  disabled?: boolean;
  /** Calls sharing a gesture id belong to one drag, wheel run or arrow run, so the caller makes them one undo step. */
  onChange: (value: number, gestureId: string) => void;
};

// Wheel turns and arrow presses closer together than this are one undo step.
const runMs = 500;

/** A number with its unit that changes by typing, dragging the label, the wheel while focused, and arrow keys. */
export const NumberField = ({ label, name = label, unit, value, range, defaultValue, slider = false, disabled = false, onChange }: Props) => {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const run = useRef<{ id: string; at: number } | null>(null);
  const drag = useRef<{ pointerId: number; x: number; start: number; id: string } | null>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const sliderDrag = useRef<string | null>(null);
  const shown = value === 'mixed' ? '' : formatNumber(value, range.precision);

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
    if (value === 'mixed') return;
    setDraft(null);
    change(stepBy(value, steps, large, range), runId());
  };

  const commit = (): void => {
    if (draft === null) return;
    const parsed = parseNumber(draft, range);
    setDraft(null);
    if (parsed !== null) change(parsed, crypto.randomUUID());
  };

  // React's wheel listener is passive, and a turn over a focused field must not scroll the panel.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const node = input.current;
    if (!node) return;
    const onWheel = (event: WheelEvent): void => {
      const steps = wheelStep(event.deltaX, event.deltaY);
      if (document.activeElement !== node || steps === 0) return;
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
    <div className="number-field" data-disabled={disabled ? 'true' : undefined}>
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
          ref={input}
          id={id}
          className="number-input"
          type="text"
          inputMode="decimal"
          role="spinbutton"
          aria-label={name}
          aria-valuenow={value === 'mixed' ? undefined : value}
          aria-valuemin={range.min}
          aria-valuemax={range.max}
          aria-valuetext={value === 'mixed' ? t('field.mixed') : `${shown} ${unit}`}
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
          aria-label={t('field.slider', { name })}
          min={range.min}
          max={range.max}
          step={range.step}
          disabled={disabled}
          value={value === 'mixed' ? defaultValue : value}
          onPointerDown={() => {
            sliderDrag.current = crypto.randomUUID();
          }}
          onPointerUp={() => {
            sliderDrag.current = null;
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
