import type { Layer } from '../shared/model/types';
import type { Command } from './state/commands';
import type { EditorState } from './state/editor';
import { rootsOf, subtreesOnSlide, translate } from './state/tree';

const pasteOffset = 20;
// Enough for any run of pastes a person makes; past it the copies stack.
const maxOffsets = 100;

const layersHere = (state: EditorState): Layer[] => state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];

/** What a copy of the selection holds: each selected layer with what it holds, placed on the slide as it shows now. */
export const clipOf = (state: EditorState): Layer[] => subtreesOnSlide(layersHere(state), state.selection);

/** Pastes the clip on the current slide, moved down and right while a copy would sit exactly on a layer already there. */
export const pasteCommand = (state: EditorState, clip: readonly Layer[]): Extract<Command, { type: 'pasteLayers' }> => {
  const here = layersHere(state);
  const roots = rootsOf(clip, clip.map((layer) => layer.id)).flatMap((id) => clip.filter((layer) => layer.id === id));
  const covered = (offset: number): boolean =>
    roots.some((root) => here.some((layer) => layer.x === root.x + offset && layer.y === root.y + offset && layer.w === root.w && layer.h === root.h));
  let offset = 0;
  for (let tries = 0; tries < maxOffsets && covered(offset); tries += 1) offset += pasteOffset;
  return { type: 'pasteLayers', layers: offset === 0 ? [...clip] : clip.map((layer) => translate(layer, offset, offset)) };
};
