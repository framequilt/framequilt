import { FolderOpen, Image, Layers, Palette, Shapes, Smartphone, Type, Upload, type LucideIcon } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from './EmptyState';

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
        <EmptyState icon={current.icon} title={t(`section.${active}.emptyTitle`)} body={t(`section.${active}.emptyBody`)} />
      </section>
    </div>
  );
};
