import { Check, FileUp, TriangleAlert, X } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Asset } from '../shared/model/types';
import { announce, joinSentences } from './announce';
import { bundledFonts, fontCategories } from './assets/fonts/fonts';
import { provideFont } from './canvas/providers';
import { useEditorState, useEditorStore } from './editor';
import { focusAfterRemoval } from './focus-after-removal';
import { fold } from '../shared/fold';
import { filterFonts, userFontName, type CategoryFilter } from './font-picker';
import { assetName, readFiles, type Refusal } from './import-files';
import { Popover } from './Popover';
import { useRecents } from './recents';
import { fontFileLimit, isUserFontId, userFontId, userFonts, type FontError } from './user-fonts';

type FontPickerProps = {
  label: string;
  /** A bundled or imported font id, or null when the selected layers differ; a pick then sets it on all of them. */
  value: string | null;
  disabled?: boolean;
  onChange: (fontId: string) => void;
};

/** What the list shows of a family; an imported font has no sample. */
type PickerFont = { id: string; name: string; sample?: { text: string; lang: string } };

const fontsById = new Map(bundledFonts.map((font) => [font.id, font]));
const categories: readonly CategoryFilter[] = ['all', ...fontCategories];
const faceOf = (fontId: string): { fontFamily: string } => ({ fontFamily: `"${fontId}", var(--font-ui)` });
const fontAccept = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

/** The imported fonts of the project, in the order they were added. */
export const projectFonts = (assets: readonly Asset[], unnamed: string): PickerFont[] =>
  assets.filter((asset) => asset.kind === 'font').map((asset) => ({ id: userFontId(asset.sha256), name: userFontName(asset, unnamed) }));

/** The name a font id shows: a bundled family's, an imported file's, or null when the project has neither. */
export const fontName = (fontId: string, assets: readonly Asset[], unnamed: string): string | null =>
  fontsById.get(fontId)?.name ?? projectFonts(assets, unnamed).find((font) => font.id === fontId)?.name ?? null;

/** A sentence with `name` in its own direction run, so a right-to-left name cannot reorder the words around it. */
export const isolateName = (sentence: (name: string) => string, name: string): ReactNode => {
  const [before = '', after = ''] = sentence('\uFFFC').split('\uFFFC');
  return (
    <>
      {before}
      <bdi>{name}</bdi>
      {after}
    </>
  );
};

// The name is in Latin letters, so a list row of a family without them also shows a word in its own script; the name stays the accessible name.
const Sample = ({ font }: { font: PickerFont }) =>
  font.sample ? (
    <span className="font-sample" lang={font.sample.lang} style={faceOf(font.id)} aria-hidden="true">
      {font.sample.text}
    </span>
  ) : null;

type Option = { key: string; font: PickerFont };

type FontOptionProps = { optionId: string; font: PickerFont; selected: boolean; active: boolean; onPick: (fontId: string) => void };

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
      <span className="font-option-name" dir="auto" style={faceOf(font.id)} title={font.name}>
        {font.name}
      </span>
      <Sample font={font} />
      {selected && <Check className="font-option-check" size={14} strokeWidth={2.5} aria-hidden="true" />}
    </div>
  );
});

type FontListProps = { value: string | null; yours: readonly PickerFont[]; onPick: (fontId: string) => void };

/** Reads chosen font files into the session's font store and adds the new ones to the project; resolves with the ids accepted. */
const useFontImport = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const [refused, setRefused] = useState<Refusal<FontError>[]>([]);
  const run = useCallback(
    async (files: readonly File[]): Promise<string[]> => {
      const result = await readFiles(files, userFonts.add, () => undefined, fontFileLimit).catch(() => ({
        assets: [],
        refused: files.map((file) => ({ name: assetName(file.name) ?? '', error: 'unreadable' as const })),
      }));
      const known = new Set(store.getState().project.assets.map((asset) => asset.sha256));
      const fresh = result.assets.filter((asset) => !known.has(asset.sha256));
      const gestureId = crypto.randomUUID();
      for (const asset of fresh) store.dispatch({ type: 'addAsset', asset, label: 'history.addFont', gestureId });
      setRefused(result.refused);
      const parts = [
        ...(fresh.length > 0 ? [t('announce.fontsAdded', { count: fresh.length })] : []),
        ...(result.assets.length > fresh.length ? [t('announce.fontsKnown', { count: result.assets.length - fresh.length })] : []),
        ...(result.refused.length > 0 ? [t('font.refused', { count: result.refused.length })] : []),
      ];
      if (parts.length > 0) announce(joinSentences(t, parts));
      return result.assets.map((asset) => userFontId(asset.sha256));
    },
    [store, t],
  );
  return { refused, dismiss: () => { setRefused([]); }, run };
};

/** The search field is a combobox over the listbox: arrows move the active row, Enter picks it, typing filters. */
const FontList = ({ value, yours, onPick }: FontListProps) => {
  const { t } = useTranslation();
  const id = useId();
  const recents = useRecents();
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const store = useEditorStore();
  const chooser = useRef<HTMLInputElement>(null);
  const fontImport = useFontImport();
  const browsing = query.trim() === '' && category === 'all';
  const recent = browsing ? recents.fonts.flatMap((fontId) => fontsById.get(fontId) ?? []) : [];
  const own = category === 'all' ? yours.filter((font) => fold(font.name).includes(fold(query.trim()))) : [];
  const matches = filterFonts(bundledFonts, query, category);
  const options: Option[] = [
    ...recent.map((font) => ({ key: `recent-${font.id}`, font })),
    ...own.map((font) => ({ key: font.id, font })),
    ...matches.map((font) => ({ key: font.id, font })),
  ];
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

  const onChosen = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    void fontImport.run(files).then((ids) => {
      const [first] = ids;
      if (first === undefined) return;
      setQuery('');
      setCategory('all');
      setActive(recent.length + Math.max(0, projectFonts(store.getState().project.assets, t('font.unnamed')).findIndex((font) => font.id === first)));
    });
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
        {own.length > 0 && (
          <div role="group" aria-labelledby={`${id}-yours`}>
            <div id={`${id}-yours`} className="font-group-label" role="presentation">
              {t('font.yours')}
            </div>
            {options.slice(recent.length, recent.length + own.length).map((option, index) => renderOption(option, index + recent.length))}
          </div>
        )}
        {matches.length > 0 && (
          <div role="group" aria-labelledby={`${id}-all`}>
            <div id={`${id}-all`} className="font-group-label" role="presentation">
              {t(browsing ? 'font.all' : 'font.results')}
            </div>
            {options.slice(recent.length + own.length).map((option, index) => renderOption(option, index + recent.length + own.length))}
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
      <div className="font-import">
        <button type="button" className="action-button" aria-describedby={`${id}-import-hint`} onClick={() => chooser.current?.click()}>
          <FileUp size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('font.import')}
        </button>
        <span id={`${id}-import-hint`} className="font-import-hint">
          {t('font.importHint')}
        </span>
        <input ref={chooser} type="file" accept={fontAccept} multiple hidden data-testid="import-font" onChange={onChosen} />
      </div>
      {fontImport.refused.length > 0 && (
        <section className="uploads-refused font-refused" aria-labelledby={`${id}-refused`}>
          <header>
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
            <h3 id={`${id}-refused`}>{t('font.refused', { count: fontImport.refused.length })}</h3>
            <button type="button" className="icon-button" aria-label={t('font.dismissRefused')} onClick={() => { focusAfterRemoval(fontImport.dismiss); }}>
              <X size={16} strokeWidth={2} />
            </button>
          </header>
          <ul tabIndex={0} aria-labelledby={`${id}-refused`}>
            {fontImport.refused.map((refusal, index) => (
              <li key={`${String(index)} ${refusal.name}`}>
                <span className="uploads-refused-name">{refusal.name === '' ? t('section.uploads.unnamedFile') : refusal.name}</span>
                <span className="uploads-refused-error">{t(`font-error.${refusal.error}`)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
};

/** A button showing the current family in its own face; it opens a searchable list of the bundled families. */
export const FontPicker = ({ label, value, disabled = false, onChange }: FontPickerProps) => {
  const { t } = useTranslation();
  const recents = useRecents();
  const { project } = useEditorState();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const yours = useMemo(() => projectFonts(project.assets, t('font.unnamed')), [project.assets, t]);
  const known = value === null ? null : fontName(value, project.assets, t('font.unnamed'));
  const name = value === null ? t('field.mixed') : (known ?? t('font.unknown'));

  useEffect(() => {
    if (value !== null && known !== null) void provideFont(value);
  }, [value, known]);

  // A selection that becomes locked while the list is open closes it.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const { addFont } = recents;
  const pick = useCallback(
    (fontId: string) => {
      setOpen(false);
      // Recent fonts are kept in the settings, which hold bundled ids only.
      if (!isUserFontId(fontId)) addFont(fontId);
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
        <span className="font-trigger-name" dir="auto" style={value !== null && known !== null ? faceOf(value) : undefined} title={name}>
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
          <FontList value={value} yours={yours} onPick={pick} />
        </Popover>
      )}
    </div>
  );
};
