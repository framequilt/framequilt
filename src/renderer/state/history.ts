import type { Asset, AssetHash, Id, Project } from '../../shared/model/types';
import { applyCommand, historyLabels, type Command, type EditCommand } from './commands';
import { createEditorState, type EditorDeps, type EditorState } from './editor';

type View = { project: Project; slideId: Id; selection: Id[] };

/** One undo step: the view before the edit, the view right after it, and its catalog label key. */
type Step = { label: string; before: View; after: View };

export type Session = {
  state: EditorState;
  past: Step[];
  future: Step[];
  /** The gesture the newest step belongs to; cleared by undo and redo so a gesture never reopens an older step. */
  gestureId: string | null;
  /** The session as it was before the open gesture's first edit, so the gesture can be cancelled. */
  gestureBase: Session | null;
  saved: Project;
};

export const historyLimit = 200;
/** Encoded image bytes that only undo steps keep alive; past it, the oldest steps go with the images only they need. */
export const undoAssetBytes = 64 * 1024 * 1024;

const viewOf = ({ project, slideId, selection }: EditorState): View => ({ project, slideId, selection });

const restore = (session: Session, view: View): EditorState => {
  const groupId = view.project.slides.find((slide) => slide.id === view.slideId)?.groupId ?? session.state.sizeGroupId;
  return { ...session.state, ...view, sizeGroupId: groupId, dirty: view.project !== session.saved };
};

const hashes = (assets: readonly Asset[]): Set<AssetHash> => new Set(assets.map((asset) => asset.sha256));

// Steps share asset lists until an asset command runs, so each distinct list is read once.
const assetLists = (steps: readonly Step[]): Set<readonly Asset[]> => new Set(steps.flatMap((step) => [step.after.project.assets, step.before.project.assets]));

const limitAssetBytes = (session: Session, assetBytes: (hash: AssetHash) => number): Session => {
  const present = hashes(session.state.project.assets);
  const counted = new Set<AssetHash>();
  const read = new Set<readonly Asset[]>();
  let total = 0;
  for (let index = session.past.length - 1; index >= 0; index -= 1) {
    const step = session.past[index];
    if (!step) break;
    for (const list of [step.after.project.assets, step.before.project.assets]) {
      if (read.has(list)) continue;
      read.add(list);
      for (const { sha256 } of list) {
        if (present.has(sha256) || counted.has(sha256)) continue;
        counted.add(sha256);
        total += assetBytes(sha256);
      }
    }
    if (total > undoAssetBytes) {
      const base = session.gestureBase;
      return { ...session, past: session.past.slice(index + 1), gestureBase: base && { ...base, past: base.past.slice(index + 1) } };
    }
  }
  return session;
};

/** The images of the present project, and those only undo or redo can bring back. */
export const assetsInUse = (session: Session): { present: Set<AssetHash>; kept: Set<AssetHash> } => {
  const present = hashes(session.state.project.assets);
  const kept = new Set<AssetHash>();
  for (const list of assetLists([...session.past, ...session.future])) for (const { sha256 } of list) if (!present.has(sha256)) kept.add(sha256);
  return { present, kept };
};

export const createSession = (project: Project): Session => ({ state: createEditorState(project), past: [], future: [], gestureId: null, gestureBase: null, saved: project });

/** Returns the same session when the command changes nothing. */
export const dispatch = (session: Session, command: Command, deps: EditorDeps): Session => {
  const next = applyCommand(session.state, command, deps);
  if (next === session.state) return session;
  if (next.project === session.state.project) return { ...session, state: next };
  const state = { ...next, dirty: next.project !== session.saved };
  const last = session.past.at(-1);
  if (last && command.gestureId !== undefined && command.gestureId === session.gestureId) {
    return { ...session, state, past: [...session.past.slice(0, -1), { ...last, after: viewOf(state) }], future: [] };
  }
  const step = { label: command.label ?? historyLabels[command.type as EditCommand['type']], before: viewOf(session.state), after: viewOf(state) };
  const gestureId = command.gestureId ?? null;
  // The base drops its own base, so cancelled gestures never chain older sessions past the history limit.
  const gestureBase = gestureId === null ? null : { ...session, gestureBase: null };
  return limitAssetBytes({ ...session, state, past: [...session.past, step].slice(-historyLimit), future: [], gestureId, gestureBase }, deps.assetBytes);
};

export const undo = (session: Session): Session => {
  const step = session.past.at(-1);
  if (!step) return session;
  return { ...session, state: restore(session, step.before), past: session.past.slice(0, -1), future: [...session.future, step], gestureId: null, gestureBase: null };
};

export const redo = (session: Session): Session => {
  const step = session.future.at(-1);
  if (!step) return session;
  return { ...session, state: restore(session, step.after), past: [...session.past, step], future: session.future.slice(0, -1), gestureId: null, gestureBase: null };
};

/** Returns to the session before the gesture's first edit, leaving no step; does nothing unless that gesture is the newest step. */
export const cancelGesture = (session: Session, gestureId: string): Session =>
  session.gestureId === gestureId && session.gestureBase ? session.gestureBase : session;

export const markSaved = (session: Session): Session =>
  session.saved === session.state.project && !session.state.dirty ? session : { ...session, saved: session.state.project, state: { ...session.state, dirty: false } };

export const canUndo = (session: Session): boolean => session.past.length > 0;
export const canRedo = (session: Session): boolean => session.future.length > 0;
export const undoLabel = (session: Session): string | null => session.past.at(-1)?.label ?? null;
export const redoLabel = (session: Session): string | null => session.future.at(-1)?.label ?? null;
