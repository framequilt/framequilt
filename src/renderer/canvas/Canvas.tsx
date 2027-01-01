import { Plus, StickyNote } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../shared/locales/format';
import { getSize } from '../../shared/model/sizes';
import type { Id } from '../../shared/model/types';
import { safeAreaFor, type Size } from '../engine/mapping';
import type { RenderWarning } from '../engine/render';
import { announce, Notice } from '../announce';
import { useAssetStore, useEditorState, useEditorStore } from '../editor';
import { runLayerAction } from '../layer-actions';
import { saveElement, saveMenuItem } from '../my-elements';
import { followPointer } from '../pointer';
import { copyName, dropSlot, reorderedSlides } from '../slide-order';
import { alignCommand, distributeCommand, nudgeCommand, selectionBounds, type NudgeDirection } from '../state/selection';
import { slideCorners } from '../state/tree';
import { canAct, type LayerAction } from './actions';
import { AlignToolbar } from './AlignToolbar';
import { CanvasControls } from './CanvasControls';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { deviceAt, scopeLayers } from './hit';
import { SelectionOverlay, type OverlayLine } from './SelectionOverlay';
import { NotesPopover } from './NotesPopover';
import { layerFrame, rectFrame, type Frame } from './transform';
import { scopeOf, useLayerGestures } from './useLayerGestures';
import { placeholderColour } from './dirty';
import { listenToDraft } from './draft';
import { createPreview } from './preview';
import { previewProviders } from './providers';
import { publishWarnings } from './slide-warnings';
import { rulerSize, Rulers } from './Rulers';
import { SlideView } from './SlideView';
import { fitView, pixelSize, slideBox, slidesInView, stepZoom, zoomAbout, type View } from './view';
import { Warnings } from './Warnings';
import { assetDragType, carriesImages, transferredFiles } from '../import-files';
import { addToLibrary, placeImages, setScreenshot } from '../upload-actions';
import { useUploads } from '../uploads';
import { chosenSlides, useSlidePick } from '../slide-pick';

export type CanvasHandle = {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomFit: () => void;
  toggleGuides: () => void;
  toggleSnap: () => void;
  act: (action: LayerAction) => void;
  nudge: (direction: NudgeDirection, large: boolean) => void;
  focusCurrentSlide: () => void;
};

type Props = { ref?: Ref<CanvasHandle>; canPaste: boolean; onPaste: () => void };

type SlideMenuItem = 'paste' | 'selectAll' | 'addSlide' | 'duplicateSlides' | 'renameSlide' | 'slideNotes' | 'moveLeft' | 'moveRight' | 'deleteSlides';

// CSS px kept clear below the slides for their captions and the floating controls when fitting.
const captionSpace = 44;
const controlsSpace = 56;
const fitPadding = 24;
// Pictures are redrawn at a new zoom only after it has been still this long; until then they are scaled.
const zoomSettleMs = 120;

const isTextEntry = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName));

const nudgeKeys: Partial<Record<string, NudgeDirection>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
// Nudges closer together than this fold into one undo step.
const nudgeRunMs = 500;
// CSS px a caption must be dragged before it becomes a slide reorder.
const slideDragSlop = 4;

// Half the world gap between two slides, where the drop line sits.
const slideGapHalf = (design: Size): number => (slideBox(design, 1).x - slideBox(design, 0).width) / 2;

const layerMenu: { id: LayerAction; separatorBefore?: boolean }[] = [
  { id: 'duplicate' },
  { id: 'delete' },
  { id: 'forward', separatorBefore: true },
  { id: 'backward' },
  { id: 'front' },
  { id: 'back' },
  { id: 'group', separatorBefore: true },
  { id: 'ungroup' },
  { id: 'lock', separatorBefore: true },
  { id: 'hide' },
];

const stepKeys: Partial<Record<string, (index: number, count: number) => number>> = {
  ArrowRight: (index, count) => Math.min(count - 1, index + 1),
  ArrowDown: (index, count) => Math.min(count - 1, index + 1),
  ArrowLeft: (index) => Math.max(0, index - 1),
  ArrowUp: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: (_index, count) => count - 1,
};

export const Canvas = ({ ref, canPaste, onPaste }: Props) => {
  const { t, i18n } = useTranslation();
  const store = useEditorStore();
  const assets = useAssetStore();
  const state = useEditorState();
  const { project, locale, sizeGroupId, slideId, selection } = state;
  const viewport = useRef<HTMLDivElement>(null);
  const options = useRef(new Map<Id, HTMLDivElement>());
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [guides, setGuides] = useState(true);
  const [warnings, setWarnings] = useState<ReadonlyMap<Id, RenderWarning[]>>(new Map());
  const [panReady, setPanReady] = useState(false);
  const [renderZoom, setRenderZoom] = useState<number | null>(null);
  const [dpr, setDpr] = useState(window.devicePixelRatio);
  const [snap, setSnap] = useState(true);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; onLayer: boolean } | null>(null);
  const [picked, setPicked] = useSlidePick();
  const [renaming, setRenaming] = useState<Id | null>(null);
  const [notesFor, setNotesFor] = useState<{ id: Id; at: { x: number; y: number } } | null>(null);
  const [slideDrop, setSlideDrop] = useState<number | null>(null);
  // The slide, and the device on it, that a dragged image would land on.
  const [imageDrop, setImageDrop] = useState<{ slideId: Id; layerId: Id | null } | null>(null);
  const uploads = useUploads();
  const slideDrag = useRef<{ pointerId: number; x: number; id: Id; ids: Id[]; started: boolean } | null>(null);
  const stopSlideDrag = useRef<(() => void) | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const nudgeRun = useRef<{ id: string; at: number } | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const stopPan = useRef<(() => void) | null>(null);
  const panned = useRef(false);

  const preview = useMemo(
    () =>
      createPreview(
        previewProviders(assets),
        (id, list) => {
          setWarnings((current) => new Map(current).set(id, list));
          publishWarnings(id, list);
        },
        assets.trim,
      ),
    [assets],
  );

  const group = project.sizeGroups.find((candidate) => candidate.id === sizeGroupId);
  const design = group?.designSpace ?? { width: 1, height: 1 };
  const sizeId = group?.targetSizeIds[0];
  const slides = project.slides.filter((slide) => slide.groupId === sizeGroupId);
  const currentIndex = Math.max(0, slides.findIndex((slide) => slide.id === slideId));
  const currentBox = slideBox(design, currentIndex);
  const addSlideWidth = (zoom: number): number => Math.max(44, currentBox.width * zoom * 0.4);
  // The slides acted on together; the current slide is always one of them.
  const slideIds = slides.map((slide) => slide.id);
  const chosen = chosenSlides(slideIds, picked, slideId);

  useEffect(() => {
    preview.update({ project, locale, groupId: sizeGroupId, sizeId });
  }, [preview, project, locale, sizeGroupId, sizeId]);

  useEffect(() => listenToDraft(preview.setDraft), [preview]);

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  const zoom = view?.zoom;
  useEffect(() => {
    if (zoom === undefined || zoom === renderZoom) return;
    if (renderZoom === null) {
      setRenderZoom(zoom);
      return;
    }
    const timer = setTimeout(() => {
      setRenderZoom(zoom);
    }, zoomSettleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [zoom, renderZoom]);

  // A resolution query matches only the current ratio, so it fires when the window moves to a display with another one.
  useEffect(() => {
    const query = window.matchMedia(`(resolution: ${String(dpr)}dppx)`);
    const onChange = (): void => {
      setDpr(window.devicePixelRatio);
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, [dpr]);

  const inView = view && size ? slidesInView(view, size.width, design, slides.length) : [];
  const visibleKey = inView.map((index) => slides[index]?.id ?? '').join(' ');
  useEffect(() => {
    preview.setVisible(visibleKey === '' ? [] : visibleKey.split(' '));
  }, [preview, visibleKey]);

  const fit = useCallback(
    (viewportSize: Size): View => {
      const region = { width: viewportSize.width - rulerSize, height: viewportSize.height - rulerSize - captionSpace - controlsSpace };
      const fitted = fitView(currentBox, region, fitPadding);
      return { ...fitted, x: fitted.x + rulerSize, y: fitted.y + rulerSize };
    },
    [currentBox],
  );

  // The view the last fit produced; while it is still the current view, a change of the canvas size fits again.
  const fitted = useRef<View | null>(null);
  const fitTo = useCallback(
    (viewportSize: Size): void => {
      const next = fit(viewportSize);
      fitted.current = next;
      setView(next);
    },
    [fit],
  );

  useLayoutEffect(() => {
    if (size && (!view || view === fitted.current)) fitTo(size);
    // Only a new canvas size or the first layout fits; the view and fit are read, not listened to.
  }, [size]);

  // Brings the current slide on screen. After a slide is added at the end, Add slide comes too, panned only as far as its
  // right edge plus the fit padding, so the button stays under the pointer for the next click.
  const reveal = (added: boolean): void => {
    if (!size) return;
    setView((current) => {
      if (!current) return current;
      const left = current.x + current.zoom * currentBox.x;
      const right = left + current.zoom * currentBox.width;
      const withButton = added && currentIndex === slides.length - 1;
      const end = withButton ? current.x + current.zoom * slideBox(design, slides.length).x + addSlideWidth(current.zoom) + fitPadding : right;
      const shift = size.width - end;
      if (left >= rulerSize && shift >= 0) return current;
      if (withButton && shift < 0 && left + shift >= rulerSize) return { ...current, x: current.x + shift };
      return { ...current, x: (size.width + rulerSize) / 2 - current.zoom * (currentBox.x + currentBox.width / 2) };
    });
  };
  // The view never moves under a pressed pointer, or a drag would move the layer by the pan as well; a slide that becomes
  // current during a press is brought on screen when the pointer is released.
  const pressed = useRef(false);
  const pendingReveal = useRef<boolean | null>(null);
  const shownCount = useRef(slides.length);
  const latestReveal = useRef(reveal);
  // A layout effect, so the slides in view are known before the next frame draws any picture.
  useLayoutEffect(() => {
    const added = slides.length > shownCount.current;
    if (pressed.current) pendingReveal.current = added;
    else reveal(added);
    // Only a change of the current slide moves the view, not zoom or resizing, so the box and size are read but not listed.
  }, [slideId]);
  // Declared after the effect above, so that effect still sees the slide count of the previous render.
  useLayoutEffect(() => {
    shownCount.current = slides.length;
    latestReveal.current = reveal;
  });
  useEffect(() => {
    const release = (): void => {
      pressed.current = false;
      // On the next task, as a drag still reads its last place from this event after this listener; a new press by then keeps it waiting.
      setTimeout(() => {
        const added = pendingReveal.current;
        if (pressed.current || added === null) return;
        pendingReveal.current = null;
        latestReveal.current(added);
      });
    };
    // On the window and in the capture phase, so a release outside the canvas or under a handler that stops it still counts.
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);

  const centre = useCallback(() => ({ x: (size?.width ?? 0) / 2, y: (size?.height ?? 0) / 2 }), [size]);
  const zoomIn = useCallback(() => {
    setView((current) => current && stepZoom(current, 1, centre()));
  }, [centre]);
  const zoomOut = useCallback(() => {
    setView((current) => current && stepZoom(current, -1, centre()));
  }, [centre]);
  const zoomFit = useCallback(() => {
    if (size) fitTo(size);
  }, [size, fitTo]);
  const toggleGuides = useCallback(() => {
    setGuides((value) => !value);
  }, []);
  const toggleSnap = useCallback(() => {
    setSnap((value) => !value);
  }, []);
  const act = useCallback(
    (action: LayerAction) => {
      runLayerAction(store, action, t);
    },
    [store, t],
  );
  const nudge = useCallback(
    (direction: NudgeDirection, large: boolean): void => {
      const command = nudgeCommand(store.getState(), direction, large);
      if (!command) return;
      const now = performance.now();
      const run = nudgeRun.current && now - nudgeRun.current.at < nudgeRunMs ? nudgeRun.current.id : crypto.randomUUID();
      nudgeRun.current = { id: run, at: now };
      store.dispatch({ ...command, gestureId: run });
    },
    [store],
  );
  const focusSlide = useCallback((id: Id) => {
    options.current.get(id)?.focus({ preventScroll: true });
  }, []);
  const focusCurrentSlide = useCallback(() => {
    focusSlide(store.getState().slideId);
  }, [store, focusSlide]);
  useImperativeHandle(
    ref,
    () => ({ zoomIn, zoomOut, zoomFit, toggleGuides, toggleSnap, act, nudge, focusCurrentSlide }),
    [zoomIn, zoomOut, zoomFit, toggleGuides, toggleSnap, act, nudge, focusCurrentSlide],
  );

  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    // React's wheel listener is passive, and Ctrl+wheel must not zoom the whole page.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const rect = node.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setView((current) => {
        if (!current) return current;
        // Chromium reports a trackpad pinch as a wheel event with ctrlKey set.
        if (event.ctrlKey || event.metaKey) return zoomAbout(current, current.zoom * Math.exp(-event.deltaY * unit * 0.01), point);
        const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
        const dy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
        return { ...current, x: current.x - dx * unit, y: current.y - dy * unit };
      });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.code !== 'Space' || isTextEntry(event.target)) return;
      event.preventDefault();
      setPanReady(true);
    };
    const onKeyUp = (event: globalThis.KeyboardEvent): void => {
      if (event.code === 'Space') setPanReady(false);
    };
    const onBlur = (): void => {
      setPanReady(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const spec = sizeId === undefined ? undefined : getSize(sizeId);
  const insets = safeAreaFor(spec, design);
  const closeMenu = useCallback(() => {
    setMenu(null);
    focusSlide(slideId);
  }, [focusSlide, slideId]);
  const openMenu = useCallback((at: { x: number; y: number }, onLayer: boolean) => {
    setMenu({ at, onLayer });
  }, []);
  const gestures = useLayerGestures({ store, viewport, view, design, slides, insets, snap, onFocusSlide: focusSlide, onMenu: openMenu });

  const layersHere = project.slides.find((slide) => slide.id === slideId)?.layers ?? [];
  const selectedLayers = layersHere.filter((layer) => selection.includes(layer.id));
  const single = selectedLayers.length === 1 ? selectedLayers[0] : undefined;
  const bounds = selectionBounds(state);
  const designFrame: Frame | null = single ? layerFrame(layersHere, single) : bounds && rectFrame(bounds);
  const unitPx = (view?.zoom ?? 1) * (currentBox.width / design.width);
  const toScreen = (point: { x: number; y: number }) =>
    view ? { x: view.x + view.zoom * currentBox.x + point.x * unitPx, y: view.y + view.zoom * currentBox.y + point.y * unitPx } : point;
  const selectionFrame: Frame | null = designFrame && {
    ...designFrame,
    cx: toScreen({ x: designFrame.cx, y: designFrame.cy }).x,
    cy: toScreen({ x: designFrame.cx, y: designFrame.cy }).y,
    w: designFrame.w * unitPx,
    h: designFrame.h * unitPx,
  };

  const selectionKey = selection.join(' ');
  const announced = useRef('');
  useEffect(() => {
    if (selectionKey === announced.current) return;
    const ids = selectionKey === '' ? [] : selectionKey.split(' ');
    const layer = layersHere.find((candidate) => candidate.id === ids[0]);
    setAnnouncement(
      ids.length === 0
        ? t('selection.cleared')
        : ids.length === 1 && layer
          ? t(`selection.one.${layer.type}`, { name: layer.name })
          : t('selection.many', { count: ids.length }),
    );
    announced.current = selectionKey;
    // Announced once per change of the selected ids; the layer list is read, not listened to.
  }, [selectionKey, t]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    panned.current = false;
    if (event.button === 0 && !panReady) {
      gestures.onPointerDown(event);
      return;
    }
    if (event.button !== 1 && !(event.button === 0 && panReady)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    stopPan.current?.();
    stopPan.current = followPointer(event, { move: panBy, end: endPan });
  };
  const panBy = (event: globalThis.PointerEvent): void => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    drag.current = { ...start, x: event.clientX, y: event.clientY, moved: start.moved || dx !== 0 || dy !== 0 };
    setView((current) => current && { ...current, x: current.x + dx, y: current.y + dy });
  };
  const endPan = (): void => {
    panned.current = drag.current?.moved ?? false;
    drag.current = null;
    stopPan.current = null;
  };
  useEffect(
    () => () => {
      stopPan.current?.();
      stopSlideDrag.current?.();
    },
    [],
  );

  const select = (id: Id): void => {
    store.dispatch({ type: 'setCurrentSlide', slideId: id });
  };

  const groupOrder = (): Id[] => {
    const current = store.getState();
    return current.project.slides.filter((slide) => slide.groupId === current.sizeGroupId).map((slide) => slide.id);
  };

  // One command for the whole move, so a panorama moved as a block is never split on the way.
  const moveSlides = (ids: readonly Id[], slot: number): void => {
    const before = store.getState().project;
    store.dispatch({ type: 'setSlideOrder', slideIds: reorderedSlides(before.slides.map((slide) => slide.id), groupOrder(), ids, slot) });
    if (store.getState().project === before) return;
    const after = groupOrder();
    const [only] = ids;
    announce(ids.length === 1 && only !== undefined ? t('announce.slideMoved', { position: after.indexOf(only) + 1, total: after.length }) : t('announce.slidesMoved', { count: ids.length }));
  };

  const moveSlidesBy = (ids: readonly Id[], step: -1 | 1): void => {
    const group = groupOrder();
    const at = ids.map((id) => group.indexOf(id));
    const slot = step < 0 ? Math.min(...at) - 1 : Math.max(...at) + 2;
    if (slot < 0 || slot > group.length) return;
    moveSlides(ids, slot);
  };

  const duplicateSlides = (ids: readonly Id[]): void => {
    const gestureId = crypto.randomUUID();
    const format = (name: string, number: number): string => (number === 1 ? t('slide.copyName', { name }) : t('slide.copyNameNumbered', { name, number }));
    for (const id of ids) {
      const all = store.getState().project.slides;
      const source = all.find((slide) => slide.id === id)?.name ?? '';
      const name = copyName(source, all.map((slide) => slide.name), format, 200);
      store.dispatch({ type: 'duplicateSlide', slideId: id, name, gestureId });
    }
    setPicked([]);
  };

  const deleteSlides = (ids: readonly Id[]): void => {
    const names = ids.map((id) => slides.find((slide) => slide.id === id)?.name ?? '');
    const before = store.getState().project;
    const gestureId = crypto.randomUUID();
    for (const id of ids) store.dispatch({ type: 'deleteSlide', slideId: id, gestureId });
    setPicked([]);
    if (store.getState().project === before) return;
    announce(t('announce.slidesDeleted', { count: ids.length, name: names[0] ?? '' }));
    focusSlide(store.getState().slideId);
  };

  const renameSlide = (id: Id, name: string | null): void => {
    if (renaming !== id) return;
    setRenaming(null);
    const trimmed = name?.trim() ?? '';
    if (trimmed !== '' && trimmed.length <= 200) store.dispatch({ type: 'renameSlide', slideId: id, name: trimmed });
    focusSlide(id);
  };

  const openNotes = (id: Id): void => {
    const caption = options.current.get(id)?.querySelector('.slide-caption')?.getBoundingClientRect();
    setNotesFor({ id, at: { x: caption?.left ?? 0, y: (caption?.bottom ?? 0) + 6 } });
  };

  // Shift picks the run from the current slide; Ctrl or Cmd adds or removes one slide.
  const pickSlide = (id: Id, mode: 'only' | 'range' | 'toggle'): void => {
    if (mode === 'range') {
      const [from, to] = [slideIds.indexOf(slideId), slideIds.indexOf(id)].sort((a, b) => a - b);
      setPicked(slideIds.slice(from, (to ?? 0) + 1));
      return;
    }
    if (mode === 'toggle') {
      const adding = !chosen.includes(id);
      const next = adding ? [...chosen, id] : chosen.filter((candidate) => candidate !== id);
      const last = next.at(-1);
      if (last === undefined) return;
      setPicked(next);
      if (adding) select(id);
      else if (id === slideId) select(last);
      return;
    }
    setPicked([id]);
    select(id);
  };

  const onCaptionPointerDown = (id: Id, event: PointerEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    if (event.button !== 0 || renaming === id) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    slideDrag.current = { pointerId: event.pointerId, x: event.clientX, id, ids: chosen.includes(id) ? chosen : [id], started: false };
    stopSlideDrag.current?.();
    stopSlideDrag.current = followPointer(event, {
      move: (moved) => {
        caption.current.move(moved);
      },
      end: (ended, released) => {
        stopSlideDrag.current = null;
        caption.current.end(ended, released);
      },
    });
  };
  const slotAt = (clientX: number): number => {
    const rect = viewport.current?.getBoundingClientRect();
    const world = (clientX - (rect?.left ?? 0) - (view?.x ?? 0)) / (view?.zoom ?? 1);
    return dropSlot(world, slides.map((_, index) => slideBox(design, index)));
  };
  const onCaptionPointerMove = (event: globalThis.PointerEvent): void => {
    const current = slideDrag.current;
    if (!current) return;
    if (!current.started && Math.abs(event.clientX - current.x) < slideDragSlop) return;
    current.started = true;
    setSlideDrop(slotAt(event.clientX));
  };
  const onCaptionPointerEnd = (event: globalThis.PointerEvent, released: boolean): void => {
    const current = slideDrag.current;
    if (!current) return;
    slideDrag.current = null;
    setSlideDrop(null);
    if (!released) return;
    if (current.started) moveSlides(current.ids, slotAt(event.clientX));
    else pickSlide(current.id, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'only');
    focusSlide(store.getState().slideId);
  };
  // The window listeners outlive the render that added them, so they call the latest handlers, which see the latest view.
  const caption = useRef({ move: onCaptionPointerMove, end: onCaptionPointerEnd });
  caption.current = { move: onCaptionPointerMove, end: onCaptionPointerEnd };

  // Tab walks the layers of the slide, or of the entered group, in stacking order; past either end focus leaves the canvas.
  const cycle = (back: boolean): boolean => {
    const current = store.getState();
    const layers = scopeLayers(current.project.slides.find((slide) => slide.id === current.slideId)?.layers ?? [], scopeOf(current));
    const at = layers.findIndex((layer) => layer.id === current.selection[0]);
    const next = layers[at === -1 ? (back ? -1 : 0) : at + (back ? -1 : 1)];
    if (at === -1 && back) return false;
    if (!next) {
      store.dispatch({ type: 'clearSelection' });
      return back;
    }
    store.dispatch({ type: 'select', layerIds: [next.id] });
    return true;
  };

  const onStripKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Escape can have ended something in the panel already.
    if (event.defaultPrevented) return;
    const hasSelection = store.getState().selection.length > 0;
    const direction = nudgeKeys[event.key];
    if (direction && hasSelection && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      nudge(direction, event.shiftKey);
      return;
    }
    if (event.key === 'Tab' && !event.altKey && !event.metaKey && !event.ctrlKey) {
      if (cycle(event.shiftKey)) event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && hasSelection) {
      event.preventDefault();
      store.dispatch({ type: 'clearSelection' });
      return;
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      moveSlidesBy(chosen, event.key === 'ArrowLeft' ? -1 : 1);
      focusSlide(store.getState().slideId);
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      setRenaming(slideId);
      return;
    }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const rect = (options.current.get(slideId)?.querySelector('.slide-frame') ?? event.currentTarget).getBoundingClientRect();
      const frame = selectionFrame && viewport.current ? viewport.current.getBoundingClientRect() : null;
      const at = frame && selectionFrame ? { x: frame.left + selectionFrame.cx, y: frame.top + selectionFrame.cy } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      setMenu({ at, onLayer: hasSelection });
      return;
    }
    const step = stepKeys[event.key];
    if (!step || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const next = slides[step(currentIndex, slides.length)];
    if (!next) return;
    // Shift extends the picked slides; a plain step picks only the slide it lands on.
    setPicked(event.shiftKey ? [...chosen, next.id] : [next.id]);
    select(next.id);
    options.current.get(next.id)?.focus();
  };

  const addSlide = (): void => {
    store.dispatch({ type: 'addSlide', name: t('slide.defaultName', { number: slides.length + 1 }) });
  };

  const slideMenu = (): MenuItem[] => {
    const count = chosen.length;
    const at = chosen.map((id) => slideIds.indexOf(id));
    return [
      { id: 'paste', label: t('contextMenu.paste'), disabled: !canPaste },
      { id: 'selectAll', label: t('contextMenu.selectAll') },
      { id: 'addSlide', label: t('slideMenu.add'), separatorBefore: true },
      { id: 'duplicateSlides', label: t('slideMenu.duplicate', { count }) },
      { id: 'renameSlide', label: t('slideMenu.rename'), disabled: count !== 1 },
      { id: 'slideNotes', label: t('slideMenu.notes'), disabled: count !== 1 },
      { id: 'moveLeft', label: t('slideMenu.moveLeft', { count }), disabled: Math.min(...at) <= 0, separatorBefore: true },
      { id: 'moveRight', label: t('slideMenu.moveRight', { count }), disabled: Math.max(...at) >= slideIds.length - 1 },
      { id: 'deleteSlides', label: t('slideMenu.delete', { count }), disabled: count >= slideIds.length, separatorBefore: true },
    ];
  };

  const runSlideMenu = (id: SlideMenuItem): void => {
    switch (id) {
      case 'paste':
        onPaste();
        return;
      case 'selectAll':
        store.dispatch({ type: 'selectAll' });
        return;
      case 'addSlide':
        addSlide();
        return;
      case 'duplicateSlides':
        duplicateSlides(chosen);
        return;
      case 'renameSlide':
        setRenaming(slideId);
        return;
      case 'slideNotes':
        openNotes(slideId);
        return;
      case 'moveLeft':
      case 'moveRight':
        moveSlidesBy(chosen, id === 'moveLeft' ? -1 : 1);
        return;
      case 'deleteSlides':
        deleteSlides(chosen);
        return;
    }
  };

  const safeArea = guides
    ? { top: insets.top / design.height, right: insets.right / design.width, bottom: insets.bottom / design.height, left: insets.left / design.width }
    : null;
  const currentWarnings = warnings.get(slideId) ?? [];
  const currentSlide = slides[currentIndex];

  const imageTarget = (event: { clientX: number; clientY: number }) => {
    const index = gestures.slideAt(event);
    const slide = slides[index];
    if (!slide) return null;
    const point = gestures.designAt(event, index);
    return { slide, point, layerId: deviceAt(slide.layers, point) };
  };

  // Stopped here, so the window's own drop handling, which only adds to the library, leaves these drags alone.
  const onImageDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesImages(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    const target = imageTarget(event);
    const files = event.dataTransfer.types.includes('Files');
    event.dataTransfer.dropEffect = target || files ? 'copy' : 'none';
    const next = target && { slideId: target.slide.id, layerId: target.layerId };
    setImageDrop((now) => (now?.slideId === next?.slideId && now?.layerId === next?.layerId ? now : next));
    uploads.setDropHint(target ? (target.layerId === null ? 'slide' : 'device') : files ? 'library' : null);
  };

  const onImageDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesImages(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setImageDrop(null);
    const target = imageTarget(event);
    const hash = event.dataTransfer.getData(assetDragType);
    const known = project.assets.find((asset) => asset.sha256 === hash);
    // The files can be read only while the drop event runs.
    const pending = known ? Promise.resolve([known]) : uploads.read(transferredFiles(event.dataTransfer));
    void pending.then((assets) => {
      if (!target) addToLibrary(store, assets);
      else if (target.layerId !== null) setScreenshot(store, assets, target.slide.id, [target.layerId]);
      else placeImages(store, assets, target.slide.id, (asset) => asset.name ?? t('layer.imageName'), target.point);
    });
  };

  const dropSlideIndex = imageDrop ? slides.findIndex((slide) => slide.id === imageDrop.slideId) : -1;
  const dropLayers = slides[dropSlideIndex]?.layers ?? [];
  const dropDevice = dropLayers.find((layer) => layer.id === imageDrop?.layerId);
  const deviceOutline = (() => {
    if (!view || !dropDevice) return null;
    const box = slideBox(design, dropSlideIndex);
    const scale = box.width / design.width;
    const [a, b, c, d] = slideCorners(dropLayers, dropDevice);
    return [a, b, d, c]
      .flatMap((corner) => (corner ? [`${String(view.x + view.zoom * (box.x + corner.x * scale))},${String(view.y + view.zoom * (box.y + corner.y * scale))}`] : []))
      .join(' ');
  })();

  return (
    <main className="canvas" aria-label={t('canvas.label')}>
      <div
        ref={viewport}
        className="canvas-viewport"
        data-pan={panReady ? 'ready' : undefined}
        data-guides={guides ? 'on' : 'off'}
        onPointerDownCapture={() => {
          pressed.current = true;
        }}
        onPointerDown={onPointerDown}
        onDoubleClick={gestures.onDoubleClick}
        onContextMenu={gestures.onContextMenu}
        onClickCapture={(event) => {
          // The click that ends a pan must not also pick a slide.
          if (panned.current) event.stopPropagation();
        }}
        onDragOver={onImageDragOver}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setImageDrop(null);
        }}
        onDrop={onImageDrop}
      >
        {view && (
          <div className="strip" data-testid="strip" data-zoom={view.zoom} style={{ transform: `translate(${String(view.x)}px, ${String(view.y)}px)` }}>
            <div className="strip-slides" role="listbox" aria-label={t('strip.label')} aria-orientation="horizontal" onKeyDown={onStripKeyDown}>
              {slides.map((slide, index) => {
                const box = slideBox(design, index);
                const picture = pixelSize(design, renderZoom ?? view.zoom, dpr);
                const current = slide.id === slideId;
                const inChoice = chosen.includes(slide.id);
                return (
                  <div
                    key={slide.id}
                    ref={(node) => {
                      if (node) options.current.set(slide.id, node);
                      else options.current.delete(slide.id);
                    }}
                    className="strip-slide"
                    data-image-drop={imageDrop?.slideId === slide.id && imageDrop.layerId === null ? 'true' : undefined}
                    role="option"
                    aria-selected={inChoice}
                    aria-current={current ? 'true' : undefined}
                    aria-label={t('strip.slideName', { name: slide.name, number: index + 1, total: slides.length })}
                    aria-description={group?.label}
                    tabIndex={current ? 0 : -1}
                    style={{ left: box.x * view.zoom }}
                    onClick={() => {
                      select(slide.id);
                    }}
                  >
                    <SlideView
                      preview={preview}
                      slideId={slide.id}
                      width={picture.width}
                      height={picture.height}
                      dpr={dpr}
                      scale={view.zoom / (renderZoom ?? view.zoom)}
                      placeholder={placeholderColour(project, slide)}
                      safeArea={current ? safeArea : null}
                    />
                    {/* The caption is the slide's handle for the pointer; the option itself offers every action to the keyboard. */}
                    <div
                      className="slide-caption"
                      data-testid="slide-caption"
                      style={{ width: box.width * view.zoom }}
                      onPointerDown={(event) => {
                        onCaptionPointerDown(slide.id, event);
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        setRenaming(slide.id);
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!chosen.includes(slide.id)) pickSlide(slide.id, 'only');
                        store.dispatch({ type: 'clearSelection' });
                        setMenu({ at: { x: event.clientX, y: event.clientY }, onLayer: false });
                      }}
                    >
                      <span className="slide-number" aria-hidden="true">{formatNumber(index + 1, i18n.language)}</span>
                      {renaming === slide.id ? (
                        <input
                          className="slide-rename"
                          aria-label={t('strip.renameLabel', { name: slide.name })}
                          defaultValue={slide.name}
                          maxLength={200}
                          // Focus moves into the field as it appears, so typing replaces the name at once.
                          autoFocus
                          onFocus={(event) => {
                            event.target.select();
                          }}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          onKeyDown={(event) => {
                            event.stopPropagation();
                            if (event.key === 'Enter') renameSlide(slide.id, event.currentTarget.value);
                            if (event.key === 'Escape') renameSlide(slide.id, null);
                          }}
                          onBlur={(event) => {
                            renameSlide(slide.id, event.currentTarget.value);
                          }}
                        />
                      ) : (
                        <span className="slide-name" aria-hidden="true">{slide.name}</span>
                      )}
                      {slide.notes !== undefined && (
                        <button
                          type="button"
                          className="slide-notes-mark"
                          tabIndex={-1}
                          aria-label={t('strip.notesFor', { name: slide.name })}
                          title={slide.notes}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            openNotes(slide.id);
                          }}
                        >
                          <StickyNote size={12} strokeWidth={2} aria-hidden="true" />
                        </button>
                      )}
                      <span className="slide-group" aria-hidden="true">{group?.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            {slideDrop !== null && (
              <div
                className="slide-drop-line"
                data-testid="slide-drop-line"
                aria-hidden="true"
                style={{ left: (slideBox(design, slideDrop).x - slideGapHalf(design)) * view.zoom, height: currentBox.height * view.zoom }}
              />
            )}
            <button
              type="button"
              className="add-slide"
              style={{
                left: slideBox(design, slides.length).x * view.zoom,
                height: currentBox.height * view.zoom,
                width: addSlideWidth(view.zoom),
              }}
              onClick={addSlide}
            >
              <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>{t('strip.addSlide')}</span>
            </button>
            {currentWarnings.length > 0 && currentSlide && (
              <div className="warnings-anchor" style={{ left: currentBox.x * view.zoom, top: currentBox.height * view.zoom + captionSpace - 12 }}>
                <Warnings slideId={slideId} warnings={currentWarnings} layers={currentSlide.layers} />
              </div>
            )}
          </div>
        )}
        {view && (
          <SelectionOverlay
            frame={selectionFrame}
            outlines={
              selectedLayers.length > 1
                ? selectedLayers.map((layer) => {
                    const [a, b, c, d] = slideCorners(layersHere, layer);
                    return [a, b, d, c].flatMap((corner) => (corner ? [toScreen(corner)] : []));
                  })
                : []
            }
            handles={selectedLayers.every((layer) => !layer.locked)}
            lines={[
              ...gestures.overlay.lines.x.map((x): OverlayLine => ({ from: toScreen({ x, y: 0 }), to: toScreen({ x, y: design.height }) })),
              ...gestures.overlay.lines.y.map((y): OverlayLine => ({ from: toScreen({ x: 0, y }), to: toScreen({ x: design.width, y }) })),
            ]}
            marquee={
              gestures.overlay.marquee && {
                ...toScreen(gestures.overlay.marquee),
                width: gestures.overlay.marquee.width * unitPx,
                height: gestures.overlay.marquee.height * unitPx,
              }
            }
            angle={gestures.overlay.angle && { at: gestures.overlay.angle.at, text: t('canvas.angle', { degrees: Math.round(gestures.overlay.angle.degrees) }) }}
            box={single ? { x: single.x, y: single.y, w: single.w, h: single.h, rotation: single.rotation } : bounds && { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height, rotation: 0 }}
            onHandleDown={gestures.onHandleDown}
          />
        )}
        {deviceOutline && (
          <svg className="device-drop" data-testid="device-drop" aria-hidden="true">
            <polygon points={deviceOutline} />
          </svg>
        )}
        {view && size && guides && <Rulers view={view} box={currentBox} design={design} viewport={size} />}
      </div>
      {selection.length > 0 && (
        <AlignToolbar
          count={selection.length}
          onAlign={(edge) => {
            const command = alignCommand(store.getState(), edge);
            if (command) store.dispatch(command);
          }}
          onDistribute={(axis) => {
            const command = distributeCommand(store.getState(), axis);
            if (command) store.dispatch(command);
          }}
        />
      )}
      {menu && (
        <ContextMenu
          label={t(menu.onLayer ? 'contextMenu.layer' : 'contextMenu.slide')}
          at={menu.at}
          items={
            menu.onLayer
              ? [...layerMenu.map(({ id, separatorBefore }): MenuItem => {
                  const flag = id === 'lock' ? 'locked' : id === 'hide' ? 'hidden' : null;
                  const undo = flag !== null && selectedLayers.length > 0 && selectedLayers.every((layer) => layer[flag]);
                  const name = !undo ? id : id === 'lock' ? 'unlock' : 'unhide';
                  return { id, label: t(`contextMenu.${name}`), disabled: !canAct(state, id), ...(separatorBefore ? { separatorBefore } : {}) };
                }), { ...saveMenuItem(state, t), separatorBefore: true }]
              : slideMenu()
          }
          onSelect={(id) => {
            setMenu(null);
            focusSlide(slideId);
            if (id === 'saveElement') void saveElement(store, t);
            else if (menu.onLayer) act(id as LayerAction);
            else runSlideMenu(id as SlideMenuItem);
          }}
          onClose={closeMenu}
        />
      )}
      {notesFor && (
        <NotesPopover
          at={notesFor.at}
          name={slides.find((slide) => slide.id === notesFor.id)?.name ?? ''}
          notes={slides.find((slide) => slide.id === notesFor.id)?.notes ?? ''}
          onClose={(notes) => {
            if (notes !== null) store.dispatch({ type: 'setSlideNotes', slideId: notesFor.id, notes: notes.trim() === '' ? '' : notes });
            focusSlide(notesFor.id);
            setNotesFor(null);
          }}
        />
      )}
      <Notice />
      <span className="visually-hidden" role="status" data-testid="selection-status">
        {announcement}
      </span>
      {view && (
        <CanvasControls
          zoom={view.zoom}
          guides={guides}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onZoomReset={() => {
            setView((current) => current && zoomAbout(current, 1, centre()));
          }}
          onZoomFit={zoomFit}
          onToggleGuides={toggleGuides}
          snap={snap}
          onToggleSnap={toggleSnap}
        />
      )}
    </main>
  );
};
