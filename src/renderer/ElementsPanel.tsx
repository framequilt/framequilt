import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Slide } from '../shared/model/types';
import { announce } from './announce';
import { BadgesTab } from './BadgesTab';
import { useEditorState, useEditorStore } from './editor';
import type { AddLayer } from './ElementControls';
import { ObjectsTab } from './ObjectsTab';
import { ShapesTab } from './ShapesTab';
import { StickersTab } from './StickersTab';

const tabs = ['badges', 'shapes', 'objects', 'stickers'] as const;
type Tab = (typeof tabs)[number];
// Outlives the panel, so another section and back finds the same tab.
let lastTab: Tab = 'shapes';

const keyStep: Partial<Record<string, (index: number) => number>> = {
  ArrowRight: (index) => (index + 1) % tabs.length,
  ArrowLeft: (index) => (index - 1 + tabs.length) % tabs.length,
  Home: () => 0,
  End: () => tabs.length - 1,
};

export const ElementsPanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, sizeGroupId, slideId } = useEditorState();
  const [active, setActive] = useState(lastTab);
  const list = useRef<HTMLDivElement>(null);
  const design = project.sizeGroups.find((group) => group.id === sizeGroupId)?.designSpace ?? { width: 1320, height: 2868 };
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  // The slide that refused a layer, as it was then: another slide or an edit of this one takes the note away.
  const [full, setFull] = useState<Slide | null>(null);
  if (full && full !== slide) setFull(null);

  const open = (tab: Tab): void => {
    lastTab = tab;
    setActive(tab);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = keyStep[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[step(tabs.indexOf(active))] ?? active;
    open(next);
    list.current?.querySelector<HTMLElement>(`#elements-tab-${next}`)?.focus();
  };

  // A held Enter presses a button again and again; here each press would add, replace or redraw one more time.
  const ignoreRepeats = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLButtonElement) event.preventDefault();
  };

  const add: AddLayer = (make) => {
    const layer = make(design);
    const before = store.getState().project;
    store.dispatch({ type: 'addLayer', layer });
    // The store refuses a layer past the slide's limit and keeps the project as it was.
    const added = store.getState().project !== before;
    setFull(added ? null : (slide ?? null));
    announce(added ? t('announce.elementAdded', { name: layer.name }) : t('section.elements.addRefused'));
  };

  return (
    <div className="elements-panel" onKeyDown={ignoreRepeats}>
      <div ref={list} className="segmented elements-tabs" role="tablist" aria-label={t('section.elements.tabs')} onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab}
            id={`elements-tab-${tab}`}
            type="button"
            role="tab"
            className="elements-tab"
            aria-selected={tab === active}
            // Only the selected panel is rendered, so only its tab may point at it.
            aria-controls={tab === active ? `elements-panel-${tab}` : undefined}
            tabIndex={tab === active ? 0 : -1}
            onClick={() => {
              open(tab);
            }}
          >
            {t(`section.elements.${tab}`)}
          </button>
        ))}
      </div>
      <div id={`elements-panel-${active}`} className="elements-body" role="tabpanel" aria-labelledby={`elements-tab-${active}`}>
        {full && (
          <p className="background-note" data-kind="refused">
            {t('section.elements.addRefused')}
          </p>
        )}
        {active === 'badges' && <BadgesTab add={add} />}
        {active === 'shapes' && <ShapesTab add={add} />}
        {active === 'objects' && <ObjectsTab add={add} />}
        {active === 'stickers' && <StickersTab add={add} />}
      </div>
    </div>
  );
};
