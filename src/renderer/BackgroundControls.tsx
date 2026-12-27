import { ImagePlus, Minus, Plus } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Asset, AssetHash, Colour, GradientBackground, ImageBackground, MeshBackground, PanoramaFill, PatternBackground } from '../shared/model/types';
import { ranges, type RangeKey } from '../shared/ranges';
import { announce, announceWhenDue } from './announce';
import { ColourControl } from './ColourControl';
import { EnginePicture } from './EnginePicture';
import { patternIds } from './engine/pattern';
import { focusAfterRemoval } from './focus-after-removal';
import type { NumberRange } from './number-field';
import { NumberField } from './NumberField';
import { followPointer } from './pointer';
import { addGlow, addStop, moveStop, removeGlow, removeStop } from './state/backgrounds';
import { unavailableWhen } from './unavailable';
import { Thumbnail, useNearView } from './UploadsPanel';

/** Calls sharing a gesture id are one drag, wheel run or key run, which the caller makes one undo step. */
export type Commit = (fill: PanoramaFill, gestureId: string, label?: string) => void;

// Arrow presses closer together than this are one undo step, as in the number fields.
const runMs = 500;
// Shift with an arrow key moves a stop or glow this far, as a fraction of the bar or pad.
const shiftStep = 0.1;
// A field's value is read out once its drag, wheel turn or key run has been still this long.
const settleMs = 600;
type Readout = { before: string | undefined; after: string | undefined; timer?: ReturnType<typeof setTimeout> };
// One readout per control until it is spoken; a later change of the control replaces it but keeps the run's first text.
const waiting = new Map<string, Readout>();
let ownEdit = false;
// Counts the times every waiting readout was dropped, so a text already queued can tell it was dropped too.
let drops = 0;
// A text for after the readout, waiting for the control that made the edit to take it in this same task.
let pendingAfter: { text: string } | undefined;

/** Reads out control `key` once it has been still a while, with the text `read` builds when spoken; nothing if that text is the one the run started from. */
const announceSettled = (key: string, before: string | undefined, read: () => string | undefined): void => {
  const run = waiting.get(key);
  clearTimeout(run?.timer);
  const readout: Readout = { before: run ? run.before : before, after: pendingAfter?.text ?? run?.after };
  pendingAfter = undefined;
  waiting.set(key, readout);
  readout.timer = setTimeout(() => {
    let current = false;
    const dropsBefore = drops;
    announceWhenDue(() => {
      if (waiting.get(key) !== readout) return undefined;
      waiting.delete(key);
      current = true;
      const text = read();
      return text === readout.before ? undefined : text;
    });
    const { after } = readout;
    // Queued in the same task as the readout, so the queue keeps both and says them in this order.
    if (after !== undefined) announceWhenDue(() => (current && drops === dropsBefore ? after : undefined));
  }, settleMs);
};

/** Says `text` once the run of edits has settled, after the readout of the control that made them, or on its own when that control has none; any change that drops waiting readouts before it is said drops it too. */
export const announceAfterReadouts = (key: string, text: string): void => {
  const pending = { text };
  pendingAfter = pending;
  queueMicrotask(() => {
    if (pendingAfter !== pending) return;
    pendingAfter = undefined;
    announceSettled(key, undefined, () => text);
  });
};

const dropSettled = (key: string): void => {
  clearTimeout(waiting.get(key)?.timer);
  waiting.delete(key);
};

/** Drops every readout not yet spoken. */
export const cancelSettled = (): void => {
  for (const readout of waiting.values()) clearTimeout(readout.timer);
  waiting.clear();
  drops += 1;
};

/** Runs an edit of a control that reads its own value out; the store changes it makes keep the waiting readouts. */
export const asOwnEdit = (edit: () => void): void => {
  ownEdit = true;
  try {
    edit();
  } finally {
    ownEdit = false;
  }
};

/** Called on every change to a background; any change but a reading control's own edit drops every waiting readout. */
export const backgroundChanged = (): void => {
  if (!ownEdit) cancelSettled();
};

/** A number field whose new value is announced once it settles, since a change can show away from the focus. */
export const SpokenField = (props: Parameters<typeof NumberField>[0]) => {
  const { t } = useTranslation();
  const name = props.name ?? props.label;
  const latest = useRef(props.value);
  latest.current = props.value;
  const text = (value: number | 'mixed'): string | undefined => (value === 'mixed' ? undefined : t('announce.fieldValue', { name, value, unit: props.unit }));
  useEffect(
    () => () => {
      dropSettled(name);
    },
    [name],
  );
  return (
    <NumberField
      {...props}
      onChange={(value, gestureId) => {
        const before = text(latest.current);
        asOwnEdit(() => {
          props.onChange(value, gestureId);
        });
        announceSettled(name, before, () => text(latest.current));
      }}
    />
  );
};

const keySteps: Partial<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const useRunId = (): (() => string) => {
  const run = useRef<{ id: string; at: number } | null>(null);
  return () => {
    const now = performance.now();
    const id = run.current && now - run.current.at < runMs ? run.current.id : crypto.randomUUID();
    run.current = { id, at: now };
    return id;
  };
};

/** A model fraction shown as a percentage with whole steps. */
export const percentRange = (key: RangeKey): NumberRange => ({ min: ranges[key].min * 100, max: ranges[key].max * 100, step: 1, precision: 0 });
export const plainRange = (key: RangeKey, precision: number): NumberRange => ({ min: ranges[key].min, max: ranges[key].max, step: ranges[key].step, precision });
export const toPercent = (value: number): number => Math.round(value * 100);
export const fromPercent = (value: number): number => Number((value / 100).toFixed(4));

type PercentProps = {
  label: string;
  field: RangeKey;
  value: number | 'mixed';
  onChange: (value: number, gestureId: string) => void;
  /** Fractions the number field accepts, when wider than the slider's `field` range. */
  limits?: { min: number; max: number };
  slider?: boolean;
  disabled?: boolean;
};

export const PercentField = ({ label, field, value, onChange, limits, slider = true, disabled = false }: PercentProps) => {
  const { t } = useTranslation();
  return (
    <SpokenField
      label={label}
      unit={t('unit.percent')}
      value={value === 'mixed' ? value : toPercent(value)}
      range={limits ? { ...percentRange(field), min: limits.min * 100, max: limits.max * 100 } : percentRange(field)}
      sliderRange={percentRange(field)}
      defaultValue={toPercent(ranges[field].default)}
      slider={slider}
      disabled={disabled}
      onChange={(next, gestureId) => {
        onChange(fromPercent(next), gestureId);
      }}
    />
  );
};

export const GrainField = ({ fill, commit }: { fill: PanoramaFill; commit: Commit }) => {
  const { t } = useTranslation();
  return <PercentField label={t('section.background.grain')} field="grain" value={fill.grain ?? 0} onChange={(grain, gestureId) => { commit({ ...fill, grain }, gestureId); }} />;
};

export const SolidControls = ({ fill, mixed, commit }: { fill: Extract<PanoramaFill, { type: 'solid' }>; mixed: boolean; commit: Commit }) => {
  const { t } = useTranslation();
  return <ColourControl label={t('section.background.colour')} value={mixed ? null : fill.colour} onChange={(colour, gestureId) => { commit({ ...fill, colour }, gestureId); }} />;
};

// A press moves the choice before the browser takes focus off a field, so a value still being typed is committed first, to its own stop or glow.
const commitTyped = (): void => {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
};

const stopCss = (fill: GradientBackground): string =>
  `linear-gradient(to right, ${[...fill.stops].sort((a, b) => a.position - b.position).map((stop) => `${stop.colour} ${String(stop.position * 100)}%`).join(', ')})`;

export const GradientControls = ({ fill, commit }: { fill: GradientBackground; commit: Commit }) => {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const handles = useRef<(HTMLButtonElement | null)[]>([]);
  const stopDrag = useRef<(() => void) | null>(null);
  const runId = useRunId();
  const index = Math.min(chosen, fill.stops.length - 1);
  const stop = fill.stops[index];
  const latest = useRef(fill);
  latest.current = fill;

  const positionAt = (clientX: number): number => {
    const box = bar.current?.getBoundingClientRect();
    return box && box.width > 0 ? (clientX - box.left) / box.width : 0;
  };
  const focusStop = (at: number): void => {
    // Drawn at once, so the next key already goes to this stop, which can be new.
    flushSync(() => {
      setChosen(at);
    });
    handles.current[at]?.focus();
  };
  const add = (at?: number): void => {
    const added = addStop(latest.current.stops, at);
    if (!added) return;
    commit({ ...latest.current, stops: added.stops }, crypto.randomUUID());
    focusStop(added.index);
    announce(t('announce.stopAdded', { position: toPercent(added.stops[added.index]?.position ?? 0) }));
  };
  const remove = (at: number): void => {
    const stops = removeStop(fill.stops, at);
    if (!stops) return;
    focusAfterRemoval(() => {
      commit({ ...fill, stops }, crypto.randomUUID());
    }, handles.current[at]);
    announce(t('announce.stopRemoved'));
  };
  // Keys pressed faster than the panel draws each build on the last change, not on the last drawn fill.
  const push = (next: GradientBackground, gestureId: string): void => {
    latest.current = next;
    commit(next, gestureId);
  };
  const move = (at: number, position: number, gestureId: string): void => {
    const stops = moveStop(latest.current.stops, at, position);
    if (stops) push({ ...latest.current, stops }, gestureId);
  };

  const onHandleDown = (at: number, event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    commitTyped();
    setChosen(at);
    event.currentTarget.setPointerCapture(event.pointerId);
    const gestureId = crypto.randomUUID();
    stopDrag.current?.();
    stopDrag.current = followPointer(event.pointerId, {
      move: (moved) => {
        move(at, positionAt(moved.clientX), gestureId);
      },
      end: () => {
        stopDrag.current = null;
      },
    });
  };

  const onHandleKey = (at: number, event: KeyboardEvent<HTMLButtonElement>): void => {
    const step = keySteps[event.key];
    const position = latest.current.stops[at]?.position ?? 0;
    if (step && step[0] !== 0) {
      event.preventDefault();
      move(at, position + step[0] * (event.shiftKey ? shiftStep : ranges.stopPosition.step), runId());
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      move(at, event.key === 'Home' ? 0 : 1, runId());
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(at);
    }
  };

  const kind = (next: 'linear' | 'radial'): void => {
    if (next === fill.kind) return;
    const { stops, grain } = fill;
    const base = { type: 'gradient' as const, stops, ...(grain === undefined ? {} : { grain }) };
    commit(
      next === 'linear'
        ? { ...base, kind: 'linear', angle: ranges.gradientAngle.default }
        : { ...base, kind: 'radial', x: ranges.position.default, y: ranges.position.default, radius: ranges.gradientRadius.default },
      crypto.randomUUID(),
    );
    announce(t('announce.gradientKind', { kind: t(`section.background.kind.${next}`) }));
  };

  return (
    <div className="background-controls">
      <div className="segmented background-kind" role="radiogroup" aria-label={t('section.background.kind')}>
        {(['linear', 'radial'] as const).map((option) => (
          <label key={option} className="segment">
            <input type="radio" name="gradient-kind" checked={fill.kind === option} onChange={() => { kind(option); }} />
            <span>{t(`section.background.kind.${option}`)}</span>
          </label>
        ))}
      </div>
      <div className="stop-editor">
        <span id="stop-bar-label" className="field-label">
          {t('section.background.stops')}
        </span>
        {/* The bar takes clicks to add a stop; keyboard users add one with the button below. */}
        <div
          ref={bar}
          className="stop-bar"
          role="group"
          aria-labelledby="stop-bar-label"
          aria-describedby="stop-bar-hint"
          style={{ background: stopCss(fill) }}
          onPointerDown={(event) => {
            if (event.button !== 0 || event.target !== event.currentTarget || fill.stops.length >= ranges.stopCount.max) return;
            // The press would move the focus off the new stop.
            event.preventDefault();
            commitTyped();
            add(positionAt(event.clientX));
          }}
        >
          {fill.stops.map((item, at) => (
            <button
              // A stop keeps its list index while it moves, so the index names it.
              key={at}
              ref={(node) => {
                handles.current[at] = node;
              }}
              type="button"
              className="stop-handle"
              role="slider"
              aria-label={t('section.background.stop', { number: at + 1 })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={toPercent(item.position)}
              aria-valuetext={t('section.background.stopValue', { position: toPercent(item.position), colour: item.colour })}
              data-chosen={at === index ? 'true' : undefined}
              style={{ left: `${String(item.position * 100)}%`, background: item.colour }}
              onPointerDown={(event) => {
                onHandleDown(at, event);
              }}
              onFocus={() => {
                setChosen(at);
              }}
              onKeyDown={(event) => {
                onHandleKey(at, event);
              }}
            />
          ))}
        </div>
        <p id="stop-bar-hint" className="section-hint">
          {t('section.background.stopsHint')}
        </p>
      </div>
      {stop && (
        <fieldset className="stop-fields">
          <legend className="field-label">{t('section.background.stop', { number: index + 1 })}</legend>
          <div className="style-row">
            <ColourControl
              label={t('section.background.stopColour')}
              value={stop.colour}
              allowAlpha
              onChange={(colour, gestureId) => {
                commit({ ...latest.current, stops: latest.current.stops.map((item, at) => (at === index ? { ...item, colour } : item)) }, gestureId);
              }}
            />
            <SpokenField
              label={t('section.background.stopPosition')}
              name={t('section.background.stopPositionOf', { number: index + 1 })}
              unit={t('unit.percent')}
              value={toPercent(stop.position)}
              range={percentRange('stopPosition')}
              defaultValue={toPercent(stop.position)}
              onChange={(value, gestureId) => {
                move(index, fromPercent(value), gestureId);
              }}
            />
          </div>
        </fieldset>
      )}
      <div className="background-buttons">
        <button type="button" className="action-button" data-focus-home="background-style-gradient" {...unavailableWhen(fill.stops.length >= ranges.stopCount.max, () => { add(); })}>
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.background.addStop')}
        </button>
        <button type="button" className="action-button" {...unavailableWhen(fill.stops.length <= ranges.stopCount.min, () => { remove(index); })}>
          <Minus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.background.removeStop')}
        </button>
      </div>
      {fill.kind === 'linear' ? (
        <SpokenField
          label={t('section.background.angle')}
          unit={t('unit.degrees')}
          value={fill.angle}
          range={plainRange('gradientAngle', 0)}
          defaultValue={ranges.gradientAngle.default}
          slider
          onChange={(angle, gestureId) => {
            const current = latest.current;
            if (current.kind === 'linear') commit({ ...current, angle }, gestureId);
          }}
        />
      ) : (
        <>
          <div className="field-grid">
            {(['x', 'y'] as const).map((axis) => (
              <PercentField
                key={axis}
                label={t(`section.background.centre.${axis}`)}
                field="position"
                value={fill[axis]}
                slider={false}
                onChange={(value, gestureId) => {
                  const current = latest.current;
                  if (current.kind === 'radial') commit({ ...current, [axis]: value }, gestureId);
                }}
              />
            ))}
          </div>
          <PercentField
            label={t('section.background.radius')}
            field="gradientRadius"
            value={fill.radius}
            onChange={(radius, gestureId) => {
              const current = latest.current;
              if (current.kind === 'radial') commit({ ...current, radius }, gestureId);
            }}
          />
        </>
      )}
    </div>
  );
};

// The pad's long side in CSS px; its sketch of the glows is sized to it, and the slide itself shows the drawn result.
const padSide = 200;
const patternPicture = { width: 72, height: 48 };
const padCss = (fill: MeshBackground): string =>
  [
    ...fill.glows.map(
      (glow) => `radial-gradient(circle ${String(Math.max(1, glow.radius * padSide))}px at ${String(glow.x * 100)}% ${String(glow.y * 100)}%, color-mix(in srgb, ${glow.colour} ${String(glow.opacity * 100)}%, transparent), transparent)`,
    ),
    fill.base,
  ].join(', ');

export const MeshControls = ({ fill, commit }: { fill: MeshBackground; commit: Commit }) => {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState(0);
  const pad = useRef<HTMLDivElement>(null);
  const dots = useRef<(HTMLButtonElement | null)[]>([]);
  const stopDrag = useRef<(() => void) | null>(null);
  const runId = useRunId();
  const latest = useRef(fill);
  latest.current = fill;
  const index = Math.min(chosen, fill.glows.length - 1);
  const glow = fill.glows[index];

  const setGlow = (at: number, patch: Partial<MeshBackground['glows'][number]>, gestureId: string): void => {
    const current = latest.current;
    latest.current = { ...current, glows: current.glows.map((item, i) => (i === at ? { ...item, ...patch } : item)) };
    commit(latest.current, gestureId);
  };
  const glowName = (at: number): string => {
    const item = latest.current.glows[at];
    return item ? t('section.background.glowAt', { number: at + 1, x: toPercent(item.x), y: toPercent(item.y) }) : '';
  };
  const place = (at: number, x: number, y: number, gestureId: string): void => {
    const { min, max, step } = ranges.position;
    const clampPosition = (value: number): number => Math.min(max, Math.max(min, Number((Math.round(value / step) * step).toFixed(2))));
    setGlow(at, { x: clampPosition(x), y: clampPosition(y) }, gestureId);
  };
  const pointAt = (clientX: number, clientY: number): { x: number; y: number } => {
    const box = pad.current?.getBoundingClientRect();
    return box && box.width > 0 && box.height > 0 ? { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height } : { x: ranges.position.default, y: ranges.position.default };
  };
  const focusGlow = (at: number): void => {
    flushSync(() => {
      setChosen(at);
    });
    dots.current[at]?.focus();
  };
  const add = (): void => {
    const glows = addGlow(fill.glows);
    if (!glows) return;
    commit({ ...fill, glows }, crypto.randomUUID());
    focusGlow(glows.length - 1);
    announce(t('announce.glowAdded'));
  };
  const remove = (at: number): void => {
    const glows = removeGlow(fill.glows, at);
    if (!glows) return;
    focusAfterRemoval(() => {
      commit({ ...fill, glows }, crypto.randomUUID());
    }, dots.current[at]);
    announce(t('announce.glowRemoved'));
  };

  const onDotDown = (at: number, event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    commitTyped();
    setChosen(at);
    event.currentTarget.setPointerCapture(event.pointerId);
    const gestureId = crypto.randomUUID();
    stopDrag.current?.();
    stopDrag.current = followPointer(event.pointerId, {
      move: (moved) => {
        const point = pointAt(moved.clientX, moved.clientY);
        place(at, point.x, point.y, gestureId);
      },
      end: () => {
        stopDrag.current = null;
      },
    });
  };

  const onDotKey = (at: number, event: KeyboardEvent<HTMLButtonElement>): void => {
    const step = keySteps[event.key];
    const item = latest.current.glows[at];
    if (step && item) {
      event.preventDefault();
      const size = event.shiftKey ? shiftStep : ranges.position.step;
      const before = glowName(at);
      asOwnEdit(() => {
        place(at, item.x + step[0] * size, item.y + step[1] * size, runId());
      });
      announceSettled(`glow ${String(at)}`, before, () => glowName(at) || undefined);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(at);
    }
  };

  return (
    <div className="background-controls">
      <ColourControl label={t('section.background.base')} value={fill.base} onChange={(base, gestureId) => { commit({ ...latest.current, base }, gestureId); }} />
      <div className="glow-editor">
        <span id="glow-pad-label" className="field-label">
          {t('section.background.glowPad')}
        </span>
        <div ref={pad} className="glow-pad" role="group" aria-labelledby="glow-pad-label" aria-describedby="glow-pad-hint" style={{ background: padCss(fill) }}>
          {fill.glows.map((item, at) => (
            <button
              key={at}
              ref={(node) => {
                dots.current[at] = node;
              }}
              type="button"
              className="glow-dot"
              aria-label={t('section.background.glowAt', { number: at + 1, x: toPercent(item.x), y: toPercent(item.y) })}
              data-chosen={at === index ? 'true' : undefined}
              style={{ left: `${String(item.x * 100)}%`, top: `${String(item.y * 100)}%`, background: item.colour }}
              onPointerDown={(event) => {
                onDotDown(at, event);
              }}
              onFocus={() => {
                setChosen(at);
              }}
              onKeyDown={(event) => {
                onDotKey(at, event);
              }}
            />
          ))}
        </div>
        <p id="glow-pad-hint" className="section-hint">
          {fill.glows.length === 0 ? t('section.background.noGlows') : t('section.background.glowPadHint')}
        </p>
      </div>
      {glow && (
        <fieldset className="glow-fields">
          <legend className="field-label">{t('section.background.glow', { number: index + 1 })}</legend>
          <ColourControl label={t('section.background.glowColour')} value={glow.colour} allowAlpha onChange={(colour, gestureId) => { setGlow(index, { colour }, gestureId); }} />
          <div className="field-grid">
            {(['x', 'y'] as const).map((axis) => (
              <PercentField
                key={axis}
                label={t(`section.background.glow.${axis}`)}
                field="position"
                value={glow[axis]}
                slider={false}
                onChange={(value, gestureId) => {
                  setGlow(index, { [axis]: value }, gestureId);
                }}
              />
            ))}
          </div>
          <PercentField label={t('section.background.glowRadius')} field="glowRadius" value={glow.radius} onChange={(radius, gestureId) => { setGlow(index, { radius }, gestureId); }} />
          <PercentField label={t('section.background.glowOpacity')} field="opacity" value={glow.opacity} onChange={(opacity, gestureId) => { setGlow(index, { opacity }, gestureId); }} />
        </fieldset>
      )}
      <div className="background-buttons">
        <button type="button" className="action-button" data-focus-home="background-style-mesh" {...unavailableWhen(fill.glows.length >= ranges.glowCount.max, add)}>
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.background.addGlow')}
        </button>
        <button type="button" className="action-button" {...unavailableWhen(!glow, () => { remove(index); })}>
          <Minus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.background.removeGlow')}
        </button>
      </div>
    </div>
  );
};

type LibraryProps = {
  /** The image in use, shown pressed. */
  current: AssetHash | null;
  images: readonly Asset[];
  nameOf: (asset: Asset) => string;
  onPick: (asset: Asset) => void;
  onAdd: () => void;
  /** The id of the control that takes the focus when the add button goes too. */
  focusHome: string;
  addId?: string;
  disabled?: boolean;
};

const columns = 3;

/** The project's images to pick one from, with a button to add more; one tab stop and arrow keys for the images. */
export const ImageLibrary = ({ current: used, images, nameOf, onPick, onAdd, focusHome, addId, disabled = false }: LibraryProps) => {
  const { t } = useTranslation();
  const label = useId();
  const watch = useNearView();
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const [active, setActive] = useState<string | null>(null);
  const current = images.find((asset) => asset.sha256 === (active ?? used)) ?? images[0];

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!current) return;
    const at = images.indexOf(current);
    const steps: Partial<Record<string, number>> = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: images.length - 1 };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = images[Math.min(images.length - 1, Math.max(0, step))];
    if (!next) return;
    setActive(next.sha256);
    tiles.current.get(next.sha256)?.focus();
  };

  return (
    <>
      <div className="background-library-head">
        <span id={label} className="field-label">
          {t('section.background.library')}
        </span>
        <button type="button" className="action-button" id={addId} data-focus-home={focusHome} {...unavailableWhen(disabled, onAdd)}>
          <ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.background.addImage')}
        </button>
      </div>
      {images.length === 0 ? (
        <p className="section-hint">{t('section.background.noImages')}</p>
      ) : (
        <div className="background-images" role="group" aria-labelledby={label} onKeyDown={onGridKey}>
          {images.map((asset) => (
            <button
              key={asset.sha256}
              ref={(node) => {
                if (node) tiles.current.set(asset.sha256, node);
                else tiles.current.delete(asset.sha256);
              }}
              type="button"
              className="background-image"
              aria-pressed={used === asset.sha256}
              tabIndex={asset === current ? 0 : -1}
              title={nameOf(asset)}
              {...unavailableWhen(disabled, () => {
                setActive(asset.sha256);
                onPick(asset);
              })}
            >
              <Thumbnail hash={asset.sha256} watch={watch} />
              <span className="background-image-name">{nameOf(asset)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
};

type ImageProps = Omit<LibraryProps, 'current' | 'disabled' | 'focusHome' | 'addId'> & { fill: ImageBackground | null; commit: Commit };

export const ImageControls = ({ fill, images, nameOf, onPick, onAdd, commit }: ImageProps) => {
  const { t } = useTranslation();
  const latest = useRef(fill);
  latest.current = fill;
  const set = (patch: Partial<ImageBackground>, gestureId: string): void => {
    if (latest.current) commit({ ...latest.current, ...patch }, gestureId);
  };

  return (
    <div className="background-controls">
      <ImageLibrary current={fill?.asset ?? null} images={images} nameOf={nameOf} onPick={onPick} onAdd={onAdd} focusHome="background-style-image" />
      {!fill && images.length > 0 && <p className="section-hint">{t('section.background.pickImage')}</p>}
      {fill && (
        <>
          <SpokenField
            label={t('section.background.blur')}
            unit={t('unit.px')}
            value={fill.blur}
            range={plainRange('backgroundBlur', 0)}
            defaultValue={ranges.backgroundBlur.default}
            slider
            onChange={(blur, gestureId) => {
              set({ blur }, gestureId);
            }}
          />
          <PercentField label={t('section.background.darken')} field="darken" value={fill.darken} onChange={(darken, gestureId) => { set({ darken }, gestureId); }} />
          <div className="field-grid">
            {(['x', 'y'] as const).map((axis) => (
              <PercentField
                key={axis}
                label={t(`section.background.position.${axis}`)}
                field="position"
                value={fill.position[axis]}
                slider={false}
                onChange={(value, gestureId) => {
                  if (latest.current) set({ position: { ...latest.current.position, [axis]: value } }, gestureId);
                }}
              />
            ))}
          </div>
          <PercentField label={t('section.background.scale')} field="backgroundScale" value={fill.scale} onChange={(scale, gestureId) => { set({ scale }, gestureId); }} />
        </>
      )}
    </div>
  );
};

const patternColours = { dark: ['#262B35', '#C5CAD3'], light: ['#E4E7EE', '#5E6573'] } as const;

export const PatternControls = ({ fill, commit, theme }: { fill: PatternBackground; commit: Commit; theme: 'dark' | 'light' }) => {
  const { t } = useTranslation();
  const latest = useRef(fill);
  latest.current = fill;
  const [ground, marks] = patternColours[theme];
  // Pictures use the theme's colours, not the fill's, so they are drawn once and not again while a colour changes.
  const samples = useMemo(
    () => patternIds.map((patternId): PatternBackground => ({ type: 'pattern', patternId, scale: 1, opacity: 1, colours: [ground, marks] })),
    [ground, marks],
  );
  const setColour = (at: number, colour: Colour, gestureId: string): void => {
    const current = latest.current;
    const colours = [current.colours[0] ?? '#FFFFFF', current.colours[1] ?? '#000000', ...current.colours.slice(2)];
    colours[at] = colour;
    commit({ ...current, colours }, gestureId);
  };
  return (
    <div className="background-controls">
      <div className="pattern-choices" role="radiogroup" aria-label={t('section.background.patterns')}>
        {samples.map((sample) => (
          <label key={sample.patternId} className="pattern-choice">
            <input
              type="radio"
              name="background-pattern"
              checked={fill.patternId === sample.patternId}
              onChange={() => {
                commit({ ...latest.current, patternId: sample.patternId }, crypto.randomUUID());
              }}
            />
            <span className="pattern-choice-face">
              <EnginePicture pictureKey={`pattern ${sample.patternId} ${theme}`} fill={sample} {...patternPicture} />
              <span>{t(`section.background.pattern.${sample.patternId}`, { defaultValue: sample.patternId })}</span>
            </span>
          </label>
        ))}
      </div>
      <SpokenField
        label={t('section.background.patternScale')}
        unit={t('unit.percent')}
        value={toPercent(fill.scale)}
        range={{ min: ranges.patternScale.min * 100, max: ranges.patternScale.max * 100, step: ranges.patternScale.step * 100, precision: 0 }}
        defaultValue={toPercent(ranges.patternScale.default)}
        slider
        onChange={(value, gestureId) => {
          commit({ ...latest.current, scale: fromPercent(value) }, gestureId);
        }}
      />
      <PercentField label={t('section.background.patternOpacity')} field="opacity" value={fill.opacity} onChange={(opacity, gestureId) => { commit({ ...latest.current, opacity }, gestureId); }} />
      <div className="style-row">
        <ColourControl label={t('section.background.ground')} value={fill.colours[0] ?? '#FFFFFF'} onChange={(colour, gestureId) => { setColour(0, colour, gestureId); }} />
        <ColourControl label={t('section.background.marks')} value={fill.colours[1] ?? '#000000'} allowAlpha onChange={(colour, gestureId) => { setColour(1, colour, gestureId); }} />
      </div>
    </div>
  );
};
