import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import type { Id, Point, Slide } from '../../shared/model/types';
import type { Rect } from '../engine/geometry';
import type { Insets, Size } from '../engine/mapping';
import { followPointer } from '../pointer';
import type { EditorState } from '../state/editor';
import { selectionBounds } from '../state/selection';
import type { EditorStore } from '../state/store';
import { boundsOfPoints, normaliseRotation, parentOf, slideCorners } from '../state/tree';
import { moveCommands, resizeCommands, rotateCommands, startFrames, type StartFrame } from './gesture';
import { hitTest, marqueeHits, scopeLayers } from './hit';
import { originsOf, slideLayers, snapLines, snappedMove, snapTargets, snapThresholdAt, snapValue, type Origin, type SnapTargets } from './snap';
import { angleAt, frameRect, rectFrame, resizeFrame, snapAngle, type Frame, type Handle } from './transform';
import { slideBox, type View } from './view';

type Args = {
  store: EditorStore;
  viewport: RefObject<HTMLDivElement | null>;
  view: View | null;
  design: Size;
  slides: readonly Slide[];
  insets: Insets;
  snap: boolean;
  onFocusSlide: (slideId: Id) => void;
  onMenu: (at: Point, onLayer: boolean) => void;
};

/** What the overlay shows while a gesture runs: snap lines and the marquee in design units, the angle beside the pointer in viewport px. */
export type GestureOverlay = { lines: SnapTargets; marquee: Rect | null; angle: { at: Point; degrees: number } | null };

type Common = { pointerId: number; slide: number; start: Point };
type Gesture =
  | (Common & { kind: 'move'; id: string; client: Point; frames: StartFrame[]; origins: Origin[]; bounds: Rect | null; targets: SnapTargets; started: boolean; clicked: Id })
  | (Common & { kind: 'resize'; id: string; frames: StartFrame[]; from: Frame; handle: Handle; grip: Point; targets: SnapTargets })
  | (Common & { kind: 'rotate'; id: string; frames: StartFrame[]; from: Frame; single: boolean; startAngle: number })
  | (Common & { kind: 'marquee'; base: Id[]; scope: Id | null });

const idle: GestureOverlay = { lines: { x: [], y: [] }, marquee: null, angle: null };
// CSS px the pointer must travel before a press on a layer becomes a drag.
const dragSlop = 3;

/** The group whose children clicks pick: the parent of the selection after a double-click entered a group. */
export const scopeOf = (state: EditorState): Id | null => {
  const first = state.selection[0];
  return first === undefined ? null : (parentOf(slideLayers(state), first)?.id ?? null);
};

const shifted = (rect: Rect, delta: Point): Rect => ({ ...rect, x: rect.x + delta.x, y: rect.y + delta.y });

const frameAt = (frame: Frame, handle: Handle): Point => {
  const radians = (frame.rotation * Math.PI) / 180;
  const x = (handle.x * frame.w) / 2;
  const y = (handle.y * frame.h) / 2;
  return { x: frame.cx + x * Math.cos(radians) - y * Math.sin(radians), y: frame.cy + x * Math.sin(radians) + y * Math.cos(radians) };
};

/** Pointer gestures on the slides: select, marquee, move, duplicate-move, resize and rotate, each edit one undo step. */
export const useLayerGestures = ({ store, viewport, view, design, slides, insets, snap, onFocusSlide, onMenu }: Args) => {
  const gesture = useRef<Gesture | null>(null);
  const [overlay, setOverlay] = useState<GestureOverlay>(idle);

  const scale = slideBox(design, 0).width / design.width;
  const local = (event: { clientX: number; clientY: number }): Point => {
    const rect = viewport.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const designAt = (event: { clientX: number; clientY: number }, slide: number): Point => {
    const at = local(event);
    const box = slideBox(design, slide);
    const zoom = view?.zoom ?? 1;
    return { x: ((at.x - (view?.x ?? 0)) / zoom - box.x) / scale, y: ((at.y - (view?.y ?? 0)) / zoom - box.y) / scale };
  };
  // Index of the slide under the pointer, or -1 between and around the slides.
  const slideAt = (event: { clientX: number; clientY: number }): number => {
    const at = local(event);
    const zoom = view?.zoom ?? 1;
    const world = { x: (at.x - (view?.x ?? 0)) / zoom, y: (at.y - (view?.y ?? 0)) / zoom };
    return slides.findIndex((_, index) => {
      const box = slideBox(design, index);
      return world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height;
    });
  };

  const targetsFor = (state: EditorState): SnapTargets => {
    const layers = slideLayers(state);
    const others = scopeLayers(layers, scopeOf(state)).filter((layer) => !layer.hidden && !state.selection.includes(layer.id));
    return snapTargets(design, insets, others.map((layer) => boundsOfPoints(slideCorners(layers, layer))));
  };

  const run = (commands: ReturnType<typeof moveCommands>, id: string): void => {
    for (const command of commands) store.dispatch({ ...command, gestureId: id });
  };

  const stopFollowing = useRef<(() => void) | null>(null);
  const finish = (): void => {
    const current = gesture.current;
    gesture.current = null;
    stopFollowing.current?.();
    stopFollowing.current = null;
    if (current && viewport.current?.hasPointerCapture(current.pointerId)) viewport.current.releasePointerCapture(current.pointerId);
    setOverlay(idle);
  };

  /** Ends the running gesture and puts back what it changed, leaving no undo step; false when nothing was running. */
  const cancel = (): boolean => {
    const current = gesture.current;
    if (!current) return false;
    if (current.kind === 'marquee') store.dispatch({ type: 'select', layerIds: current.base });
    else store.cancelGesture(current.id);
    finish();
    return true;
  };

  useEffect(() => {
    // Capture phase, so the canvas keys never see the Escape that cancels a drag.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && cancel()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  });

  // Picks the slide under the pointer, making it current; null off the slides.
  const enter = (event: { clientX: number; clientY: number }): { slide: number; state: EditorState } | null => {
    const slide = slideAt(event);
    const target = slides[slide];
    if (!target) return null;
    store.dispatch({ type: 'setCurrentSlide', slideId: target.id });
    onFocusSlide(target.id);
    return { slide, state: store.getState() };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const entered = enter(event);
    if (!entered) {
      if (!event.shiftKey) store.dispatch({ type: 'clearSelection' });
      return;
    }
    const { slide, state } = entered;
    const start = designAt(event, slide);
    const scope = scopeOf(state);
    const hit = hitTest(slideLayers(state), start, scope);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (hit === null) {
      if (!event.shiftKey) store.dispatch({ type: 'clearSelection' });
      gesture.current = { kind: 'marquee', pointerId: event.pointerId, slide, start, base: event.shiftKey ? state.selection : [], scope };
      follow(event.pointerId);
      return;
    }
    if (event.shiftKey) {
      store.dispatch({ type: 'toggleSelection', layerId: hit });
      return;
    }
    if (!state.selection.includes(hit)) store.dispatch({ type: 'select', layerIds: [hit] });
    const selected = store.getState();
    gesture.current = {
      kind: 'move',
      id: crypto.randomUUID(),
      pointerId: event.pointerId,
      slide,
      start,
      client: { x: event.clientX, y: event.clientY },
      frames: startFrames(selected),
      origins: originsOf(selected),
      bounds: selectionBounds(selected),
      targets: targetsFor(selected),
      started: false,
      clicked: hit,
    };
    follow(event.pointerId);
  };

  const onHandleDown = (handle: Handle | 'rotate', event: PointerEvent<SVGElement>): void => {
    if (event.button !== 0 || !viewport.current) return;
    event.stopPropagation();
    const state = store.getState();
    const slide = slides.findIndex((candidate) => candidate.id === state.slideId);
    const frames = startFrames(state);
    const bounds = selectionBounds(state);
    const first = frames[0];
    if (!first || !bounds) return;
    viewport.current.setPointerCapture(event.pointerId);
    const from = frames.length === 1 ? first.frame : rectFrame(bounds);
    const start = designAt(event, slide);
    const common = { id: crypto.randomUUID(), pointerId: event.pointerId, slide, start, frames, from };
    gesture.current =
      handle === 'rotate'
        ? { ...common, kind: 'rotate', single: frames.length === 1, startAngle: angleAt({ x: from.cx, y: from.cy }, start) }
        : { ...common, kind: 'resize', handle, grip: frameAt(from, handle), targets: targetsFor(state) };
    follow(event.pointerId);
  };

  const onPointerMove = (event: globalThis.PointerEvent): void => {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    const point = designAt(event, current.slide);
    const delta = { x: point.x - current.start.x, y: point.y - current.start.y };
    const snapping = snap && !(event.ctrlKey || event.metaKey);
    const snapThreshold = snapThresholdAt((view?.zoom ?? 1) * scale);
    switch (current.kind) {
      case 'move': {
        if (!current.started) {
          if (Math.hypot(event.clientX - current.client.x, event.clientY - current.client.y) < dragSlop) return;
          current.started = true;
          if (event.altKey) store.dispatch({ type: 'duplicateLayers', layerIds: store.getState().selection, gestureId: current.id });
        }
        const state = store.getState();
        if (!snapping || !current.bounds) {
          run(moveCommands(state, current.frames, delta), current.id);
          setOverlay(idle);
          return;
        }
        const { commands, moved } = snappedMove(state, { ...current, bounds: current.bounds }, delta, snapThreshold);
        run(commands, current.id);
        const lines = snapLines(shifted(current.bounds, moved), current.targets);
        setOverlay({ ...idle, lines });
        return;
      }
      case 'resize': {
        const grip = { x: current.grip.x + delta.x, y: current.grip.y + delta.y };
        // Snapping works on the slide's axes, so it applies only to a frame that is not turned.
        const square = snapping && normaliseRotation(current.from.rotation) % 180 === 0;
        if (square && current.handle.x !== 0) grip.x = snapValue(grip.x, current.targets.x, snapThreshold);
        if (square && current.handle.y !== 0) grip.y = snapValue(grip.y, current.targets.y, snapThreshold);
        const to = resizeFrame(current.from, current.handle, grip, { keepAspect: event.shiftKey, fromCentre: event.altKey });
        run(resizeCommands(store.getState(), current.frames, current.from, to), current.id);
        setOverlay({ ...idle, lines: square ? snapLines(frameRect(to), current.targets) : idle.lines });
        return;
      }
      case 'rotate': {
        const raw = angleAt({ x: current.from.cx, y: current.from.cy }, point) - current.startAngle;
        const degrees = !event.shiftKey ? raw : current.single ? snapAngle(current.from.rotation + raw) - current.from.rotation : snapAngle(raw);
        run(rotateCommands(store.getState(), current.frames, { x: current.from.cx, y: current.from.cy }, degrees), current.id);
        setOverlay({ ...idle, angle: { at: local(event), degrees: normaliseRotation(current.single ? current.from.rotation + degrees : degrees) } });
        return;
      }
      case 'marquee': {
        const area = {
          x: Math.min(current.start.x, point.x),
          y: Math.min(current.start.y, point.y),
          width: Math.abs(delta.x),
          height: Math.abs(delta.y),
        };
        const hits = marqueeHits(slideLayers(store.getState()), area, current.scope);
        store.dispatch({ type: 'select', layerIds: [...current.base, ...hits] });
        setOverlay({ ...idle, marquee: area });
        return;
      }
    }
  };

  const onPointerUp = (event: globalThis.PointerEvent): void => {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    // A plain click on one layer of several selected ones leaves that layer selected.
    if (current.kind === 'move' && !current.started && store.getState().selection.length > 1) store.dispatch({ type: 'select', layerIds: [current.clicked] });
    finish();
  };

  // The window listeners outlive the render that added them, so they call the latest handlers, which see the latest view.
  const handlers = useRef({ onPointerMove, onPointerUp, cancel });
  handlers.current = { onPointerMove, onPointerUp, cancel };
  const follow = (pointerId: number): void => {
    stopFollowing.current?.();
    stopFollowing.current = followPointer(pointerId, {
      move: (event) => {
        handlers.current.onPointerMove(event);
      },
      end: (event, released) => {
        if (released) handlers.current.onPointerUp(event);
        else handlers.current.cancel();
      },
    });
  };
  useEffect(
    () => () => {
      stopFollowing.current?.();
    },
    [],
  );

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    const state = store.getState();
    const slide = slides.findIndex((candidate) => candidate.id === state.slideId);
    if (slideAt(event) !== slide) return;
    const layers = slideLayers(state);
    const only = state.selection.length === 1 ? layers.find((layer) => layer.id === state.selection[0]) : undefined;
    const scope = only?.type === 'group' ? only.id : scopeOf(state);
    const hit = hitTest(layers, designAt(event, slide), scope);
    if (hit !== null) store.dispatch({ type: 'select', layerIds: [hit] });
  };

  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const entered = enter(event);
    const state = entered?.state ?? store.getState();
    const hit = entered ? hitTest(slideLayers(state), designAt(event, entered.slide), scopeOf(state)) : null;
    if (hit === null) store.dispatch({ type: 'clearSelection' });
    else if (!state.selection.includes(hit)) store.dispatch({ type: 'select', layerIds: [hit] });
    onMenu({ x: event.clientX, y: event.clientY }, hit !== null);
  };

  return { overlay, onPointerDown, onHandleDown, onDoubleClick, onContextMenu, cancel, slideAt, designAt };
};
