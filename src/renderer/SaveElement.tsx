import { BookmarkPlus } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorStore } from './editor';
import { saveElement, saveProblem } from './my-elements';
import { unavailableWhen } from './unavailable';

/** Saves the selected layer as an element of the user's own, or says why it cannot. `compact` shows the icon alone. */
export const SaveElement = ({ compact = false, home = false }: { compact?: boolean; home?: boolean }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const problem = saveProblem(useEditorState());
  const reason = useId();
  const name = t('section.elements.save');
  return (
    <>
      <button
        type="button"
        className={compact ? 'icon-button' : 'action-button save-element'}
        aria-label={compact ? name : undefined}
        title={compact ? (problem === null ? name : t(problem)) : undefined}
        aria-describedby={problem === null ? undefined : reason}
        data-focus-home={home ? true : undefined}
        {...unavailableWhen(problem !== null, () => {
          void saveElement(store, t);
        })}
      >
        <BookmarkPlus size={compact ? 18 : 16} strokeWidth={1.75} aria-hidden="true" />
        {!compact && name}
      </button>
      {problem !== null && (
        <p id={reason} className={compact ? 'visually-hidden' : 'section-hint'}>
          {t(problem)}
        </p>
      )}
    </>
  );
};
