import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorStore } from './editor';

export const ProjectTitle = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const { project, dirty } = useEditorState();
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (): void => {
    const name = draft?.trim();
    if (name) store.dispatch({ type: 'renameProject', name });
    setDraft(null);
  };

  return (
    <div className="project-title">
      <input
        className="project-name"
        aria-label={t('project.nameLabel')}
        maxLength={200}
        spellCheck={false}
        value={draft ?? project.name}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            setDraft(null);
            // Blur after the reset lands, so the commit sees no draft.
            const input = event.currentTarget;
            queueMicrotask(() => {
              input.blur();
            });
          }
        }}
      />
      <p className="save-state" role="status" data-dirty={dirty}>
        {t(dirty ? 'project.unsaved' : 'project.noChanges')}
      </p>
    </div>
  );
};
