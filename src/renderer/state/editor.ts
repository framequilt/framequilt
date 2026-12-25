import type { AssetHash, Id, Project } from '../../shared/model/types';

/** Selection holds layer ids of the current slide in the order they were selected. */
export type EditorState = {
  project: Project;
  slideId: Id;
  selection: Id[];
  locale: string;
  sizeGroupId: Id;
  /** True when the project differs from the last saved one. */
  dirty: boolean;
};

/** `assetBytes` gives the encoded size of an image, so undo can limit the bytes it keeps alive. */
export type EditorDeps = { newId: () => Id; assetBytes: (hash: AssetHash) => number };

/** Throws when the project has no slide; a valid project always has one. */
export const createEditorState = (project: Project): EditorState => {
  const slide = project.slides[0];
  if (!slide) throw new Error('A project needs at least one slide.');
  const locale = project.locales.find((candidate) => candidate.isDefault) ?? project.locales[0];
  return { project, slideId: slide.id, selection: [], locale: locale?.code ?? '', sizeGroupId: slide.groupId, dirty: false };
};
