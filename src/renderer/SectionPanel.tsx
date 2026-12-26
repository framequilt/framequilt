import { Circle, FolderOpen, Image, Layers, Palette, Plus, Shapes, Smartphone, Square, Type, Upload, type LucideIcon } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Layer } from '../shared/model/types';
import { BackgroundPanel } from './BackgroundPanel';
import { useEditorState, useEditorStore } from './editor';
import { EmptyState } from './EmptyState';
import { LayersPanel } from './LayersPanel';
import { newShapeLayer, newTextLayer } from './layers';
import { UploadsPanel } from './UploadsPanel';

const sections = [
  { id: 'themes', icon: Palette },
  { id: 'text', icon: Type },
  { id: 'background', icon: Image },
  { id: 'device', icon: Smartphone },
  { id: 'elements', icon: Shapes },
  { id: 'uploads', icon: Upload },
  { id: 'layers', icon: Layers },
  { id: 'project', icon: FolderOpen },
] as const satisfies readonly { id: string; icon: LucideIcon }[];

type SectionId = (typeof sections)[number]['id'];

const keyStep: Partial<Record<string, (index: number) => number>> = {
  ArrowDown: (index) => (index + 1) % sections.length,
  ArrowUp: (index) => (index - 1 + sections.length) % sections.length,
  Home: () => 0,
  End: () => sections.length - 1,
};

const AddContent = ({ section }: { section: 'text' | 'elements' }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, sizeGroupId } = useEditorState();
  const design = project.sizeGroups.find((group) => group.id === sizeGroupId)?.designSpace ?? { width: 1320, height: 2868 };
  const add = (layer: Exclude<Layer, { type: 'group' }>): void => {
    store.dispatch({ type: 'addLayer', layer });
  };
  if (section === 'text') {
    return (
      <div className="section-actions">
        <button
          type="button"
          className="action-button"
          onClick={() => {
            add(newTextLayer(project, design, t('layer.textName'), t('layer.textPlaceholder')));
          }}
        >
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.text.add')}
        </button>
        <p className="section-hint">{t('section.text.addHint')}</p>
      </div>
    );
  }
  return (
    <div className="section-actions">
      <h3 className="section-subhead">{t('section.elements.shapes')}</h3>
      <div className="shape-buttons">
        <button
          type="button"
          className="action-button"
          onClick={() => {
            add(newShapeLayer(design, 'rect', t('layer.rectangleName')));
          }}
        >
          <Square size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.elements.rectangle')}
        </button>
        <button
          type="button"
          className="action-button"
          onClick={() => {
            add(newShapeLayer(design, 'ellipse', t('layer.ellipseName')));
          }}
        >
          <Circle size={16} strokeWidth={1.75} aria-hidden="true" />
          {t('section.elements.ellipse')}
        </button>
      </div>
      <p className="section-hint">{t('section.elements.addHint')}</p>
    </div>
  );
};

export const SectionPanel = () => {
  const { t } = useTranslation();
  const [active, setActive] = useState<SectionId>('themes');
  const tabs = useRef(new Map<SectionId, HTMLButtonElement>());
  const current = sections.find((section) => section.id === active) ?? sections[0];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = keyStep[event.key];
    if (!step) return;
    event.preventDefault();
    const next = sections[step(sections.indexOf(current))] ?? current;
    setActive(next.id);
    tabs.current.get(next.id)?.focus();
  };

  return (
    <div className="section-panel">
      <div className="section-tabs" role="tablist" aria-orientation="vertical" aria-label={t('shell.sections')} onKeyDown={onKeyDown}>
        {sections.map(({ id, icon: Icon }) => (
          <button
            key={id}
            ref={(node) => {
              if (node) tabs.current.set(id, node);
              else tabs.current.delete(id);
            }}
            id={`tab-${id}`}
            type="button"
            role="tab"
            className="section-tab"
            aria-selected={id === active}
            // Only the selected panel is rendered, so only its tab may point at it.
            aria-controls={id === active ? `panel-${id}` : undefined}
            tabIndex={id === active ? 0 : -1}
            onClick={() => {
              setActive(id);
            }}
          >
            <Icon size={20} strokeWidth={1.75} />
            <span>{t(`section.${id}.label`)}</span>
          </button>
        ))}
      </div>
      <section id={`panel-${active}`} className="section-body" role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={0}>
        <h2 className="section-label">{t(`section.${active}.label`)}</h2>
        {active === 'text' || active === 'elements' ? (
          <AddContent section={active} />
        ) : active === 'layers' ? (
          <LayersPanel />
        ) : active === 'uploads' ? (
          <UploadsPanel />
        ) : active === 'background' ? (
          <BackgroundPanel />
        ) : (
          <EmptyState icon={current.icon} title={t(`section.${active}.emptyTitle`)} body={t(`section.${active}.emptyBody`)} />
        )}
      </section>
    </div>
  );
};
