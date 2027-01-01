import { ChevronDown, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from './canvas/ContextMenu';
import { startEdge } from './direction';
import { useEditorState, useEditorStore } from './editor';

// Store limits differ per store and device type; above this count the project warns and never blocks.
const storeSlideLimit = 10;

export const SizeGroupSwitcher = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, sizeGroupId } = useEditorState();
  const button = useRef<HTMLButtonElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const count = project.slides.filter((slide) => slide.groupId === sizeGroupId).length;
  const over = count > storeSlideLimit;
  const current = project.sizeGroups.find((group) => group.id === sizeGroupId);
  const close = (): void => {
    setMenuAt(null);
    button.current?.focus();
  };
  return (
    <div className="size-group">
      <button
        ref={button}
        type="button"
        className="size-group-button"
        aria-haspopup="menu"
        aria-expanded={menuAt !== null}
        aria-label={t('sizeGroup.button', { label: current?.label ?? '' })}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setMenuAt({ x: startEdge(box), y: box.bottom + 4 });
        }}
      >
        <span>{current?.label}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      <p className="slide-count" data-testid="slide-count" data-over={over ? 'true' : undefined} title={over ? t('slides.overLimit', { limit: storeSlideLimit }) : undefined}>
        {over && <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" />}
        <span>{t('slides.count', { count })}</span>
        {over && <span className="visually-hidden">{t('slides.overLimit', { limit: storeSlideLimit })}</span>}
      </p>
      {menuAt && (
        <ContextMenu
          label={t('sizeGroup.label')}
          at={menuAt}
          items={project.sizeGroups.map((group) => ({ id: group.id, label: group.label, checked: group.id === sizeGroupId }))}
          onSelect={(id) => {
            store.dispatch({ type: 'setSizeGroup', groupId: id });
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
};
