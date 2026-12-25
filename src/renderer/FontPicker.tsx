import { Check } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { bundledFonts, fontCategories, type BundledFont } from './assets/fonts/fonts';
import { provideFont } from './canvas/providers';
import { filterFonts, type CategoryFilter } from './font-picker';
import { Popover } from './Popover';
import { useRecents } from './recents';

type FontPickerProps = {
  label: string;
  /** A bundled font id, or null when the selected layers differ; a pick then sets it on all of them. */
  value: string | null;
  disabled?: boolean;
  onChange: (fontId: string) => void;
};

const fontsById = new Map(bundledFonts.map((font) => [font.id, font]));
const categories: readonly CategoryFilter[] = ['all', ...fontCategories];
const faceOf = (fontId: string): { fontFamily: string } => ({ fontFamily: `"${fontId}", var(--font-ui)` });

// The name is in Latin letters, so a list row of a family without them also shows a word in its own script; the name stays the accessible name.
const Sample = ({ font }: { font: BundledFont }) =>
  font.sample ? (
    <span className="font-sample" lang={font.sample.lang} style={faceOf(font.id)} aria-hidden="true">
      {font.sample.text}
    </span>
  ) : null;

type Option = { key: string; font: BundledFont };

type FontOptionProps = { optionId: string; font: BundledFont; selected: boolean; active: boolean; onPick: (fontId: string) => void };

const FontOption = memo(function FontOption({ optionId, font, selected, active, onPick }: FontOptionProps) {
  return (
    <div
      id={optionId}
      role="option"
      className="font-option"
      aria-selected={selected}
      data-active={active ? 'true' : undefined}
      data-font={font.id}
      onPointerDown={(event) => {
        // Keeps focus in the search field, which owns the list's keyboard.
        event.preventDefault();
      }}
      onClick={() => {
        onPick(font.id);
      }}
    >
      <span className="font-option-name" style={faceOf(font.id)}>
        {font.name}
      </span>
      <Sample font={font} />
      {selected && <Check className="font-option-check" size={14} strokeWidth={2.5} aria-hidden="true" />}
    </div>
  );
});

type FontListProps = { value: string | null; onPick: (fontId: string) => void };

/** The search field is a combobox over the listbox: arrows move the active row, Enter picks it, typing filters. */
const FontList = ({ value, onPick }: FontListProps) => {
  const { t } = useTranslation();
  const id = useId();
  const recents = useRecents();
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const browsing = query.trim() === '' && category === 'all';
  const recent = browsing ? recents.fonts.flatMap((fontId) => fontsById.get(fontId) ?? []) : [];
  const matches = filterFonts(bundledFonts, query, category);
  const options: Option[] = [...recent.map((font) => ({ key: `recent-${font.id}`, font })), ...matches.map((font) => ({ key: font.id, font }))];
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((option) => option.font.id === value)));
  const current = options.length === 0 ? -1 : Math.min(active, options.length - 1);
  const activeKey = options[current]?.key;

  useEffect(() => {
    if (activeKey !== undefined) document.getElementById(`${id}-${activeKey}`)?.scrollIntoView({ block: 'nearest' });
  }, [id, activeKey]);

  // Each face loads from the app's files once its row comes into view, not all at once.
  const shown = options.map((option) => option.key).join(' ');
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const fontId = entry.target instanceof HTMLElement ? entry.target.dataset['font'] : undefined;
          if (!entry.isIntersecting || fontId === undefined) continue;
          observer.unobserve(entry.target);
          void provideFont(fontId);
        }
      },
      { root },
    );
    for (const row of root.querySelectorAll('[data-font]')) observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [shown]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const last = options.length - 1;
    const moves: Partial<Record<string, number>> = { ArrowDown: current + 1, ArrowUp: current - 1, PageDown: current + 5, PageUp: current - 5 };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      if (last >= 0) setActive(Math.min(last, Math.max(0, next)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = options[current];
      if (option) onPick(option.font.id);
    }
  };

  const renderOption = (option: Option, index: number) => (
    <FontOption key={option.key} optionId={`${id}-${option.key}`} font={option.font} selected={option.font.id === value} active={index === current} onPick={onPick} />
  );

  return (
    <>
      <input
        ref={search}
        className="text-input font-search"
        role="combobox"
        aria-label={t('font.search')}
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={activeKey === undefined ? undefined : `${id}-${activeKey}`}
        placeholder={t('font.search')}
        spellCheck={false}
        autoComplete="off"
        maxLength={60}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="font-categories" role="group" aria-label={t('font.categories')}>
        {categories.map((option) => (
          <button
            key={option}
            type="button"
            className="font-chip"
            aria-pressed={category === option}
            onClick={() => {
              setCategory(option);
              setActive(0);
            }}
          >
            {t(`font.category.${option}`)}
          </button>
        ))}
      </div>
      <div ref={list} id={`${id}-list`} className="font-list" role="listbox" aria-label={t('font.list')} hidden={options.length === 0}>
        {recent.length > 0 && (
          <div role="group" aria-labelledby={`${id}-recent`}>
            <div id={`${id}-recent`} className="font-group-label" role="presentation">
              {t('font.recent')}
            </div>
            {options.slice(0, recent.length).map(renderOption)}
          </div>
        )}
        {matches.length > 0 && (
          <div role="group" aria-labelledby={`${id}-all`}>
            <div id={`${id}-all`} className="font-group-label" role="presentation">
              {t(browsing ? 'font.all' : 'font.results')}
            </div>
            {options.slice(recent.length).map((option, index) => renderOption(option, index + recent.length))}
          </div>
        )}
      </div>
      {options.length === 0 && (
        <div className="font-empty">
          <p role="status">{t('font.empty', { query: query.trim() })}</p>
          <button
            type="button"
            className="action-button"
            onClick={() => {
              setQuery('');
              setCategory('all');
              search.current?.focus();
            }}
          >
            {t('font.clearSearch')}
          </button>
        </div>
      )}
    </>
  );
};

/** A button showing the current family in its own face; it opens a searchable list of the bundled families. */
export const FontPicker = ({ label, value, disabled = false, onChange }: FontPickerProps) => {
  const { t } = useTranslation();
  const recents = useRecents();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const font = value === null ? undefined : fontsById.get(value);
  const name = font?.name ?? value ?? t('field.mixed');

  useEffect(() => {
    if (font) void provideFont(font.id);
  }, [font]);

  // A selection that becomes locked while the list is open closes it.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const { addFont } = recents;
  const pick = useCallback(
    (fontId: string) => {
      setOpen(false);
      addFont(fontId);
      if (fontId !== value) onChange(fontId);
    },
    [addFont, onChange, value],
  );

  return (
    <div className="font-picker" data-disabled={disabled ? 'true' : undefined}>
      <span className="field-label" aria-hidden="true">
        {label}
      </span>
      <button
        ref={anchor}
        type="button"
        className="font-trigger"
        aria-label={t('font.trigger', { name: label, value: name })}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setOpen((shown) => !shown);
        }}
      >
        <span className="font-trigger-name" style={font ? faceOf(font.id) : undefined}>
          {name}
        </span>
      </button>
      {open && (
        <Popover
          anchor={anchor}
          label={label}
          className="font-popover"
          onClose={() => {
            setOpen(false);
          }}
        >
          <FontList value={value} onPick={pick} />
        </Popover>
      )}
    </div>
  );
};
