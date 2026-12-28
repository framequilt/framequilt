import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { BadgeLayer } from '../shared/model/types';
import { ColourControl } from './ColourControl';
import { useEditorState, useEditorStore } from './editor';
import { defaultLocale, LayerPicture, LockedNote, useSelected, type AddLayer } from './ElementControls';
import { badgeChoices, newBadgeLayer } from './layers';
import { SaveElement } from './SaveElement';
import { shared } from './TextPanel';
import { useTypedHistory } from './typed-history';

const design = { width: 1320, height: 2868 };
const variants = ['filled', 'outline'] as const;
// Longer than any badge can show; a file may hold more.
const textLimit = 1000;

const TextLine = ({ layer, part, code }: { layer: BadgeLayer; part: 'value' | 'label'; code: string }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const id = useId();
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const { typing, endBurst, onHistoryKey } = useTypedHistory(field);
  // A quote runs over several lines; every other text is one.
  const quote = part === 'value' && layer.badgeType === 'review';
  const Field = quote ? 'textarea' : 'input';
  return (
    <div className="text-field">
      <label className="field-label" htmlFor={id}>
        {t(quote ? 'section.elements.badgeQuote' : part === 'value' ? 'section.elements.badgeValue' : 'section.elements.badgeLabel')}
      </label>
      <Field
        id={id}
        ref={field}
        className={quote ? 'text-wording' : 'text-input'}
        value={layer[part][code] ?? ''}
        dir="auto"
        maxLength={textLimit}
        spellCheck={quote}
        readOnly={layer.locked}
        onFocus={endBurst}
        onBlur={endBurst}
        onKeyDown={onHistoryKey}
        onChange={(event) => {
          store.dispatch({
            type: 'setLayerProps',
            layerIds: [layer.id],
            patch: { type: 'badge', [part]: { ...layer[part], [code]: event.target.value } },
            label: 'history.badgeText',
            gestureId: typing(),
          });
        }}
      />
    </div>
  );
};

const BadgeFields = ({ code }: { code: string }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { layers, unlocked, shown, ids, disabled, locked } = useSelected('badge');
  const [first] = layers;
  if (!first) return null;
  // Any other variant of a file draws filled.
  const variant = shared(shown.map((layer) => (layer.variant === 'outline' ? 'outline' : 'filled')));

  return (
    <section className="background-group" aria-labelledby="badge-selected-label">
      <h3 id="badge-selected-label" className="section-subhead">
        {t('section.elements.selectedBadge', { count: layers.length })}
      </h3>
      <LockedNote count={locked} />
      {layers.length === 1 && (['value', 'label'] as const).map((part) => <TextLine key={`${first.id} ${part}`} layer={first} part={part} code={code} />)}
      <div className="text-field">
        <span id="badge-style-label" className="field-label">
          {t('section.elements.badgeStyle')}
        </span>
        <div className="segmented badge-styles" role="radiogroup" aria-labelledby="badge-style-label">
          {variants.map((option) => (
            <label key={option} className="segment">
              <input
                type="radio"
                name="badge-style"
                checked={variant === option}
                disabled={disabled}
                onChange={() => {
                  store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'badge', variant: option }, label: 'history.badgeStyle' });
                }}
              />
              <span>{t(`section.elements.badgeStyle.${option}`)}</span>
            </label>
          ))}
        </div>
      </div>
      {(['foreground', 'background'] as const).map((part) => (
        <ColourControl
          key={part}
          label={t(`section.elements.badge.${part}`)}
          value={shared(shown.map((layer) => layer.colours[part].toUpperCase()))}
          allowAlpha
          disabled={disabled}
          unavailableHint={part === 'background' && variant === 'outline' ? 'badge-outline-hint' : undefined}
          onChange={(colour, gestureId) => {
            for (const layer of unlocked)
              store.dispatch({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'badge', colours: { ...layer.colours, [part]: colour } }, label: 'history.badgeColours', gestureId });
          }}
        />
      ))}
      {variant === 'outline' && <p id="badge-outline-hint" className="section-hint">{t('section.elements.outlineHint')}</p>}
      <SaveElement />
    </section>
  );
};

export const BadgesTab = ({ add }: { add: AddLayer }) => {
  const { t } = useTranslation();
  const { project } = useEditorState();
  const code = defaultLocale(project);
  return (
    <>
      <div className="badge-grid" role="group" aria-label={t('section.elements.badges')}>
        {badgeChoices.map((type) => {
          const texts = { name: t(`badge.${type}.name`), value: t(`badge.${type}.value`), label: t(`badge.${type}.label`) };
          return (
            <button
              key={type}
              type="button"
              className="model-tile"
              onClick={() => {
                add((size) => newBadgeLayer(size, type, code, texts));
              }}
            >
              <span className="badge-picture">
                <LayerPicture layer={newBadgeLayer(design, type, 'en', texts)} pictureKey={`badge ${type}`} width={120} height={60} />
              </span>
              <span className="model-name">{texts.name}</span>
            </button>
          );
        })}
      </div>
      <p className="section-hint">{t('section.elements.addHint')}</p>
      <BadgeFields code={code} />
    </>
  );
};
