import { ImageOff, Sticker, Trash } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { SavedElement } from '../shared/ipc';
import type { Id } from '../shared/model/types';
import { ConfirmDialog } from './ConfirmDialog';
import { useEditorState } from './editor';
import { defaultLocale, LayerPicture, moveInGrid, type AddLayer } from './ElementControls';
import { EmptyState } from './EmptyState';
import { focusAfterRemoval, spendHeldKey } from './focus-after-removal';
import { removeElement, useSavedElements } from './my-elements';
import { objectOf } from './ObjectsTab';
import { SaveElement } from './SaveElement';
import { unavailableWhen } from './unavailable';

// A project needs every badge text in its default language, which the project the badge came from may not have.
const inLocale = (element: SavedElement, from: string, to = from): SavedElement => {
  if (element.type !== 'badge') return element;
  const { value, label } = element;
  const text = (texts: typeof value) => ({ ...texts, [to]: texts[from] ?? Object.values(texts)[0] ?? '' });
  return { ...element, value: text(value), label: text(label) };
};

const isMissing = (element: SavedElement): boolean => element.type === 'element' && !objectOf(element);

export const StickersTab = ({ add }: { add: AddLayer }) => {
  const { t } = useTranslation();
  const saved = useSavedElements();
  const code = defaultLocale(useEditorState().project);
  const [active, setActive] = useState<Id | null>(null);
  const [asked, setAsked] = useState<SavedElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const elements = saved && 'elements' in saved ? saved.elements : [];
  const stop = Math.max(0, elements.findIndex((element) => element.id === active));

  const ask = (element: SavedElement): void => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsked(element);
  };

  // One tab stop for the tiles, then the Remove button of the tile that has it.
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const element = elements[stop];
    if (element && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      ask(element);
      return;
    }
    moveInGrid(event, [...event.currentTarget.querySelectorAll<HTMLElement>('.model-tile')], stop);
  };

  return (
    <>
      <div className="save-row">
        <SaveElement home />
      </div>
      {saved && 'unreadable' in saved && (
        <p className="background-note" data-kind="refused">
          {t('section.elements.unreadable')}
        </p>
      )}
      {saved && 'elements' in saved && (
        <>
          {saved.skipped > 0 && (
            <p className="background-note" data-kind="refused">
              {t('section.elements.skipped', { count: saved.skipped })}
            </p>
          )}
          {elements.length === 0 ? (
            <EmptyState icon={Sticker} title={t('section.elements.stickersEmpty')} body={t('section.elements.stickersHow')} />
          ) : (
            <>
              <ul className="sticker-grid" aria-label={t('section.elements.mine')} aria-describedby="sticker-grid-hint" onKeyDown={onKeyDown}>
                {elements.map((element, index) => {
                  const missing = isMissing(element);
                  const { id, name } = element;
                  return (
                    <li
                      key={id}
                      id={`sticker-${id}`}
                      onFocus={() => {
                        setActive(id);
                      }}
                    >
                      <button
                        type="button"
                        className="model-tile"
                        title={name}
                        tabIndex={index === stop ? 0 : -1}
                        aria-describedby={missing ? 'sticker-missing-hint' : undefined}
                        {...unavailableWhen(missing, () => {
                          add((design) => ({
                            ...inLocale(element, code),
                            x: Math.round((design.width - element.w) / 2),
                            y: Math.round((design.height - element.h) / 2),
                          }));
                        })}
                      >
                        <span className="sticker-picture">
                          {missing ? (
                            <span className="sticker-missing">
                              <ImageOff size={18} strokeWidth={1.75} aria-hidden="true" />
                              {t('section.elements.missing')}
                            </span>
                          ) : (
                            // Small pictures are drawn in English; the badge shows the text it would add.
                            <LayerPicture layer={inLocale(element, code, 'en')} pictureKey={`saved ${id} ${code}`} width={80} height={60} />
                          )}
                        </span>
                        <span className="model-name">{name}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-button danger-icon sticker-remove"
                        aria-label={t('section.elements.remove', { name })}
                        title={t('section.elements.remove', { name })}
                        tabIndex={index === stop ? 0 : -1}
                        onClick={() => {
                          ask(element);
                        }}
                      >
                        <Trash size={14} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {elements.some(isMissing) && (
                <p id="sticker-missing-hint" className="section-hint">
                  {t('section.elements.missingHint')}
                </p>
              )}
              <p className="section-hint">{t('section.elements.stickersHint')}</p>
              <p id="sticker-grid-hint" className="visually-hidden">
                {t('section.elements.stickersKeys')}
              </p>
            </>
          )}
        </>
      )}
      {asked && (
        <ConfirmDialog
          title={t('section.elements.removeTitle', { name: asked.name })}
          confirm={t('section.elements.removeConfirm')}
          onCancel={() => {
            // The page behind the dialog takes focus again only once it has closed.
            flushSync(() => {
              setAsked(null);
            });
            opener.current?.focus();
            spendHeldKey();
          }}
          onConfirm={() => {
            focusAfterRemoval(() => {
              setAsked(null);
              removeElement(asked, t);
            }, document.getElementById(`sticker-${asked.id}`));
          }}
        >
          <p>{t('section.elements.removeBody')}</p>
        </ConfirmDialog>
      )}
    </>
  );
};
