import { Check, Pipette } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { contrastRatio, formatHex, hslToRgb, parseColour, readHex, rgbToHsl, type Hsl, type Rgba } from '../shared/colour';
import type { Colour } from '../shared/model/types';
import { useEditorState } from './editor';
import { NumberField } from './NumberField';
import type { NumberRange } from './number-field';
import { Popover } from './Popover';
import { useRecents } from './recents';
import { unavailableWhen } from './unavailable';

type ColourControlProps = {
  /** Id of the button, for a control that hands its focus over to it. */
  triggerId?: string;
  label: string;
  /** Null when the selected layers differ; the first change then sets it on all of them. */
  value: Colour | null;
  /** Shows the alpha slider and accepts eight-digit hex. */
  allowAlpha?: boolean;
  disabled?: boolean;
  /** The id of a text that says why no colour can be chosen now; the button then does nothing but keeps the focus. */
  unavailableHint?: string | undefined;
  /** Calls sharing a gesture id belong to one slider drag, wheel run or key run, so the caller makes them one undo step. */
  onChange: (colour: Colour, gestureId: string) => void;
};

// Eight neutrals, then eight hues spaced round the wheel (closer through orange and yellow) at a light, a middle and a deep step.
const swatches = [
  '#FFFFFF', '#E8EAEE', '#C5CAD3', '#9097A4', '#5E6573', '#3A3F4A', '#1F2229', '#000000',
  '#F8B5B9', '#F8D0B5', '#F8E8B5', '#B5F8CD', '#B5F8F5', '#B5CDF8', '#CDB5F8', '#F8B5DB',
  '#DA2F3A', '#DA732F', '#DAB22F', '#2FDA6E', '#2FDAD5', '#2F6EDA', '#6E2FDA', '#DA2F90',
  '#7F1A21', '#7F421A', '#7F671A', '#1A7F3F', '#1A7F7C', '#1A3F7F', '#3F1A7F', '#7F1A53',
];
const columns = 8;

const byte: NumberRange = { min: 0, max: 255, step: 1, precision: 0 };
const hue: NumberRange = { min: 0, max: 360, step: 1, precision: 0 };
const percent: NumberRange = { min: 0, max: 100, step: 1, precision: 0 };
// Shown under see-through colours so their alpha is visible.
const checker = 'repeating-conic-gradient(#c5cad3 0 25%, #ffffff 0 50%) 0 0 / 8px 8px';

const toRgba = (colour: string): Rgba | null => {
  const parsed = parseColour(colour);
  return parsed.ok ? parsed.value : null;
};
const solid = (colour: string): string => `linear-gradient(${colour}, ${colour}), ${checker}`;
const rgbCss = ({ r, g, b }: { r: number; g: number; b: number }, a = 1): string => `rgb(${String(r)} ${String(g)} ${String(b)} / ${String(a)})`;
const hslCss = ({ h, s, l }: Hsl): string => `hsl(${String(h)} ${String(s)}% ${String(l)}%)`;
const sameRgb = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): boolean => a.r === b.r && a.g === b.g && a.b === b.b;
// The check mark takes whichever of black and white stands out more on the swatch.
const markTone = (colour: string): 'dark' | 'light' => {
  const rgb = toRgba(colour) ?? { r: 0, g: 0, b: 0 };
  return contrastRatio(rgb, { r: 0, g: 0, b: 0 }) >= contrastRatio(rgb, { r: 255, g: 255, b: 255 }) ? 'dark' : 'light';
};

type SwatchGridProps = { label: string; colours: readonly string[]; current: string | null; onPick: (colour: string) => void };

const gridKeys: Partial<Record<string, (index: number, last: number) => number>> = {
  ArrowRight: (index) => index + 1,
  ArrowLeft: (index) => index - 1,
  ArrowDown: (index) => index + columns,
  ArrowUp: (index) => index - columns,
  Home: () => 0,
  End: (_index, last) => last,
};

/** One tab stop for the whole grid; the arrow keys, Home and End move between swatches, Enter or Space picks one. */
const SwatchGrid = ({ label, colours, current, onPick }: SwatchGridProps) => {
  const { t } = useTranslation();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(() => Math.max(0, current === null ? 0 : colours.indexOf(current)));
  const stop = Math.min(active, colours.length - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const move = gridKeys[event.key];
    if (!move) return;
    event.preventDefault();
    const next = Math.min(colours.length - 1, Math.max(0, move(stop, colours.length - 1)));
    setActive(next);
    buttons.current[next]?.focus();
  };
  return (
    <div className="swatch-grid" role="group" aria-label={label} onKeyDown={onKeyDown}>
      {colours.map((colour, index) => {
        const chosen = colour === current;
        return (
          <button
            key={colour}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            className="swatch"
            tabIndex={index === stop ? 0 : -1}
            aria-label={t('colour.swatch', { hex: colour })}
            aria-pressed={chosen}
            data-tone={markTone(colour)}
            style={{ background: solid(colour) }}
            onFocus={() => {
              setActive(index);
            }}
            onClick={() => {
              onPick(colour);
            }}
          >
            {chosen && <Check size={14} strokeWidth={3} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
};

/** A swatch button showing the colour; it opens a popover with swatches, hex, RGB or HSL sliders, alpha, an eyedropper, recent and brand colours. */
export const ColourControl = ({ triggerId, label, value, allowAlpha = false, disabled = false, unavailableHint, onChange }: ColourControlProps) => {
  const { t } = useTranslation();
  const id = useId();
  const recents = useRecents();
  const palette = useEditorState().project.brand?.palette ?? [];
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'rgb' | 'hsl'>('rgb');
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [hexError, setHexError] = useState<string | null>(null);
  const [dropFailed, setDropFailed] = useState(false);
  // False from the moment a close starts: the hex field's blur that the close causes must not commit or report its draft again.
  const live = useRef(false);
  const [kept, setKept] = useState<Hsl | null>(null);
  const opened = useRef<Rgba | null>(null);
  const picked = useRef<string | null>(null);

  const rgba = value === null ? null : toRgba(value);
  const hex = rgba ? formatHex(rgba) : null;
  // The palette is user data: one swatch per distinct colour, and none for a value that does not parse.
  const brand = [...new Set(palette.flatMap((colour) => {
    const parsed = toRgba(colour);
    return parsed ? [formatHex(parsed)] : [];
  }))];
  // Hue and saturation stay as set while lightness or saturation reach a point where the colour alone cannot hold them.
  const hsl = rgba ? (kept && sameRgb(hslToRgb(kept), rgba) ? kept : rgbToHsl(rgba)) : null;

  const set = (colour: Rgba, gestureId: string): void => {
    const next = formatHex(allowAlpha ? colour : { ...colour, a: 1 });
    picked.current = next;
    setHexDraft(null);
    setHexError(null);
    setDropFailed(false);
    onChange(next, gestureId);
  };
  const pick = (colour: string): void => {
    const next = toRgba(colour);
    if (next) set(next, crypto.randomUUID());
  };

  const remember = (): void => {
    if (picked.current) recents.addColour(picked.current);
    picked.current = null;
  };
  const rememberRef = useRef(remember);
  rememberRef.current = remember;
  useEffect(
    () => () => {
      rememberRef.current();
    },
    [],
  );

  // Like a number field's blur, a close applies valid typed text, unless it was Escape; invalid text is dropped without a message.
  const close = (cancelled = false): void => {
    if (!cancelled) commitHex(false);
    live.current = false;
    remember();
    setOpen(false);
    setHexDraft(null);
    setHexError(null);
    setDropFailed(false);
  };

  // A selection that becomes locked while the popover is open closes it, dropping typed text.
  const closeLatest = useRef(close);
  closeLatest.current = close;
  useEffect(() => {
    if ((disabled || unavailableHint !== undefined) && open) closeLatest.current(true);
  }, [disabled, unavailableHint, open]);

  const commitHex = (report = true): void => {
    if (hexDraft === null || !live.current) return;
    const read = readHex(hexDraft, allowAlpha);
    if (!read.ok) {
      if (report) setHexError(t(read.reason === 'alpha' ? 'colour.hexError.alpha' : allowAlpha ? 'colour.hexError.formatAlpha' : 'colour.hexError.format'));
      return;
    }
    if (formatHex(read.value) === hex) {
      setHexDraft(null);
      setHexError(null);
    } else set(read.value, crypto.randomUUID());
  };

  const dropper = async (): Promise<void> => {
    const Dropper = globalThis.EyeDropper;
    if (!Dropper) return;
    try {
      const { sRGBHex } = await new Dropper().open();
      const read = readHex(sRGBHex, false);
      if (read.ok) set({ ...read.value, a: rgba?.a ?? 1 }, crypto.randomUUID());
    } catch (error) {
      // Escape or a click away cancels the pick; that changes nothing and is not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('The eyedropper failed', error);
      setDropFailed(true);
    }
  };

  const base = rgba ?? { r: 0, g: 0, b: 0, a: 1 };
  const start = opened.current ?? base;
  const startHsl = rgbToHsl(start);
  const channels =
    mode === 'rgb'
      ? (['r', 'g', 'b'] as const).map((key) => ({
          key,
          range: byte,
          unit: '',
          value: rgba ? rgba[key] : ('mixed' as const),
          reset: start[key],
          track: `linear-gradient(var(--track-direction), ${rgbCss({ ...base, [key]: 0 })}, ${rgbCss({ ...base, [key]: 255 })})`,
          change: (next: number, gestureId: string) => {
            set({ ...base, [key]: next }, gestureId);
          },
        }))
      : (['h', 's', 'l'] as const).map((key) => {
          const current = hsl ?? { h: 0, s: 0, l: 0 };
          const stops = key === 'h' ? [0, 60, 120, 180, 240, 300, 360] : key === 's' ? [0, 100] : [0, 50, 100];
          return {
            key,
            range: key === 'h' ? hue : percent,
            unit: key === 'h' ? t('unit.degrees') : t('unit.percent'),
            value: hsl ? hsl[key] : ('mixed' as const),
            reset: startHsl[key],
            track: `linear-gradient(var(--track-direction), ${stops.map((stop) => hslCss({ ...current, [key]: stop })).join(', ')})`,
            change: (next: number, gestureId: string) => {
              const nextHsl = { ...current, [key]: next };
              setKept(nextHsl);
              set({ ...hslToRgb(nextHsl), a: base.a }, gestureId);
            },
          };
        });

  const canDrop = globalThis.EyeDropper !== undefined;
  const shownValue = hex ?? t('field.mixed');

  return (
    <div className="colour-control" data-disabled={disabled ? 'true' : undefined}>
      <span className="field-label" aria-hidden="true">
        {label}
      </span>
      <button
        ref={anchor}
        id={triggerId}
        type="button"
        className="colour-trigger"
        aria-label={t('colour.trigger', { name: label, value: shownValue })}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        aria-describedby={unavailableHint}
        {...unavailableWhen(unavailableHint !== undefined, () => {
          if (open) {
            close();
            return;
          }
          opened.current = rgba;
          live.current = true;
          setKept(null);
          setOpen(true);
        })}
      >
        <span className="colour-chip" data-mixed={hex ? undefined : 'true'} style={hex ? { background: solid(hex) } : undefined} />
        <span className="colour-value">{shownValue}</span>
      </button>
      {open && (
        <Popover anchor={anchor} label={label} className="colour-popover" onClose={close}>
          <SwatchGrid label={t('colour.swatches')} colours={swatches} current={hex} onPick={pick} />
          <div className="hex-row">
            <label className="field-label" htmlFor={`${id}-hex`}>
              {t('colour.hex')}
            </label>
            <input
              id={`${id}-hex`}
              className="text-input hex-input"
              spellCheck={false}
              autoComplete="off"
              maxLength={12}
              value={hexDraft ?? hex ?? ''}
              placeholder={hex ? undefined : t('field.mixed')}
              aria-invalid={hexError ? 'true' : undefined}
              aria-describedby={hexError ? `${id}-hex-error` : undefined}
              onChange={(event) => {
                setHexDraft(event.target.value);
                setHexError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitHex();
                }
              }}
              onBlur={() => {
                commitHex();
              }}
            />
            {canDrop && (
              <button
                type="button"
                className="icon-button eyedropper"
                aria-label={t('colour.eyedropper')}
                title={t('colour.eyedropper')}
                onClick={() => {
                  void dropper();
                }}
              >
                <Pipette size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
          <p id={`${id}-hex-error`} className="hex-error" aria-live="polite">
            {hexError ?? (dropFailed ? t('colour.eyedropperFailed') : null)}
          </p>
          <div className="segmented colour-mode" role="radiogroup" aria-label={t('colour.mode')}>
            {(['rgb', 'hsl'] as const).map((option) => (
              <label key={option} className="segment">
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={mode === option}
                  onChange={() => {
                    setMode(option);
                  }}
                />
                <span>{t(`colour.mode.${option}`)}</span>
              </label>
            ))}
          </div>
          <div className="colour-channels">
            {channels.map((channel) => (
              <NumberField
                key={channel.key}
                label={t(`colour.${channel.key}.short`)}
                name={t(`colour.${channel.key}`)}
                unit={channel.unit}
                value={channel.value}
                range={channel.range}
                defaultValue={channel.reset}
                slider
                track={channel.track}
                onChange={channel.change}
              />
            ))}
            {allowAlpha && (
              <NumberField
                label={t('colour.a.short')}
                name={t('colour.a')}
                unit={t('unit.percent')}
                value={rgba ? Math.round(rgba.a * 100) : 'mixed'}
                range={percent}
                defaultValue={Math.round(start.a * 100)}
                slider
                track={`linear-gradient(var(--track-direction), ${rgbCss(base, 0)}, ${rgbCss(base)}), ${checker}`}
                onChange={(next, gestureId) => {
                  set({ ...base, a: next / 100 }, gestureId);
                }}
              />
            )}
          </div>
          {recents.colours.length > 0 && (
            <div className="swatch-section">
              <span className="field-label">{t('colour.recent')}</span>
              <SwatchGrid label={t('colour.recent')} colours={recents.colours} current={hex} onPick={pick} />
            </div>
          )}
          {brand.length > 0 && (
            <div className="swatch-section">
              <span className="field-label">{t('colour.brand')}</span>
              <SwatchGrid label={t('colour.brand')} colours={brand} current={hex} onPick={pick} />
            </div>
          )}
        </Popover>
      )}
    </div>
  );
};
