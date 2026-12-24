import { Plus } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { useTranslation } from 'react-i18next';
import { getSize } from '../../shared/model/sizes';
import type { Id } from '../../shared/model/types';
import { pageShortcut } from '../../shared/menu';
import { safeAreaFor, type Size } from '../engine/mapping';
import type { RenderWarning } from '../engine/render';
import { useEditorState, useEditorStore } from '../editor';
import { alignCommand, distributeCommand, nudgeCommand, selectionBounds, type NudgeDirection } from '../state/selection';
import { slideCorners } from '../state/tree';
import { actionCommands, canAct, type LayerAction } from './actions';
import { AlignToolbar } from './AlignToolbar';
import { CanvasControls } from './CanvasControls';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { scopeLayers } from './hit';
import { SelectionOverlay, type OverlayLine } from './SelectionOverlay';
import { layerFrame, rectFrame, type Frame } from './transform';
import { scopeOf, useLayerGestures } from './useLayerGestures';
import { placeholderColour } from './dirty';
import { createPreview } from './preview';
import { previewProviders } from './providers';
import { rulerSize, Rulers } from './Rulers';
import { SlideView } from './SlideView';
import { fitView, pixelSize, slideBox, slidesInView, stepZoom, zoomAbout, type View } from './view';
import { Warnings } from './Warnings';

export type CanvasHandle = {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomFit: () => void;
  toggleGuides: () => void;
  toggleSnap: () => void;
  act: (action: LayerAction) => void;
};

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
const isMac = navigator.userAgent.includes('Macintosh');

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

export const Canvas = ({ ref }: { ref?: Ref<CanvasHandle> }) => {
  const { t } = useTranslation();
  const store = useEditorStore();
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
  const [announcement, setAnnouncement] = useState('');
  const nudgeRun = useRef<{ id: string; at: number } | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const panned = useRef(false);

  const preview = useMemo(
    () =>
      createPreview(previewProviders, (id, list) => {
        setWarnings((current) => new Map(current).set(id, list));
      }),
    [],
  );

  const group = project.sizeGroups.find((candidate) => candidate.id === sizeGroupId);
  const design = group?.designSpace ?? { width: 1, height: 1 };
  const sizeId = group?.targetSizeIds[0];
  const slides = project.slides.filter((slide) => slide.groupId === sizeGroupId);
  const currentIndex = Math.max(0, slides.findIndex((slide) => slide.id === slideId));
  const currentBox = slideBox(design, currentIndex);

  useEffect(() => {
    preview.update({ project, locale, groupId: sizeGroupId, sizeId });
  }, [preview, project, locale, sizeGroupId, sizeId]);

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

  // Keep the current slide on screen when it changes from the keyboard or after adding a slide; a layout effect, so the
  // slides in view are known before the next frame draws any picture.
  useLayoutEffect(() => {
    if (!size) return;
    setView((current) => {
      if (!current) return current;
      const left = current.x + current.zoom * currentBox.x;
      const right = left + current.zoom * currentBox.width;
      if (left >= rulerSize && right <= size.width) return current;
      return { ...current, x: (size.width + rulerSize) / 2 - current.zoom * (currentBox.x + currentBox.width / 2) };
    });
    // Only a change of the current slide moves the view, not zoom or resizing, so the box and size are read but not listed.
  }, [slideId]);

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
      for (const command of actionCommands(store.getState(), action, t('layer.groupName'))) store.dispatch(command);
    },
    [store, t],
  );
  useImperativeHandle(ref, () => ({ zoomIn, zoomOut, zoomFit, toggleGuides, toggleSnap, act }), [zoomIn, zoomOut, zoomFit, toggleGuides, toggleSnap, act]);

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
  const focusSlide = useCallback((id: Id) => {
    options.current.get(id)?.focus({ preventScroll: true });
  }, []);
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
          ? t('selection.one', { name: layer.name, kind: t(`layer.kind.${layer.type}`) })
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
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (gestures.onPointerMove(event)) return;
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    drag.current = { ...start, x: event.clientX, y: event.clientY, moved: start.moved || dx !== 0 || dy !== 0 };
    setView((current) => current && { ...current, x: current.x + dx, y: current.y + dy });
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (gestures.onPointerUp(event)) return;
    if (drag.current?.pointerId !== event.pointerId) return;
    panned.current = drag.current.moved;
    drag.current = null;
  };

  const select = (id: Id): void => {
    store.dispatch({ type: 'setCurrentSlide', slideId: id });
  };

  const nudge = (direction: NudgeDirection, large: boolean): void => {
    const command = nudgeCommand(store.getState(), direction, large);
    if (!command) return;
    const now = performance.now();
    const run = nudgeRun.current && now - nudgeRun.current.at < nudgeRunMs ? nudgeRun.current.id : crypto.randomUUID();
    nudgeRun.current = { id: run, at: now };
    store.dispatch({ ...command, gestureId: run });
  };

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
    const shortcut = pageShortcut({ key: event.key, control: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey }, isMac);
    if (shortcut === 'delete' || ((event.key === '[' || event.key === ']') && !event.metaKey && !event.ctrlKey && !event.altKey)) {
      event.preventDefault();
      act(shortcut === 'delete' ? 'delete' : event.key === ']' ? 'forward' : 'backward');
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
    if (!step) return;
    event.preventDefault();
    const next = slides[step(currentIndex, slides.length)];
    if (!next) return;
    select(next.id);
    options.current.get(next.id)?.focus();
  };

  const addSlide = (): void => {
    store.dispatch({ type: 'addSlide', name: t('slide.defaultName', { number: slides.length + 1 }) });
  };

  const safeArea = guides
    ? { top: insets.top / design.height, right: insets.right / design.width, bottom: insets.bottom / design.height, left: insets.left / design.width }
    : null;
  const currentWarnings = warnings.get(slideId) ?? [];
  const currentSlide = slides[currentIndex];

  return (
    <main className="canvas" aria-label={t('canvas.label')}>
      <div
        ref={viewport}
        className="canvas-viewport"
        data-pan={panReady ? 'ready' : undefined}
        data-guides={guides ? 'on' : 'off'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => {
          if (!gestures.cancel()) onPointerUp(event);
        }}
        onDoubleClick={gestures.onDoubleClick}
        onContextMenu={gestures.onContextMenu}
        onClickCapture={(event) => {
          // The click that ends a pan must not also pick a slide.
          if (panned.current) event.stopPropagation();
        }}
      >
        {view && (
          <div className="strip" data-testid="strip" data-zoom={view.zoom} style={{ transform: `translate(${String(view.x)}px, ${String(view.y)}px)` }}>
            <div className="strip-slides" role="listbox" aria-label={t('strip.label')} aria-orientation="horizontal" onKeyDown={onStripKeyDown}>
              {slides.map((slide, index) => {
                const box = slideBox(design, index);
                const picture = pixelSize(design, renderZoom ?? view.zoom, dpr);
                const current = slide.id === slideId;
                return (
                  <div
                    key={slide.id}
                    ref={(node) => {
                      if (node) options.current.set(slide.id, node);
                      else options.current.delete(slide.id);
                    }}
                    className="strip-slide"
                    role="option"
                    aria-selected={current}
                    aria-label={t('strip.slideName', { name: slide.name, number: index + 1, total: slides.length })}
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
                    <div className="slide-caption" aria-hidden="true">
                      <span className="slide-number">{index + 1}</span>
                      <span className="slide-name">{slide.name}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="add-slide"
              style={{
                left: slideBox(design, slides.length).x * view.zoom,
                height: currentBox.height * view.zoom,
                width: Math.max(44, currentBox.width * view.zoom * 0.4),
              }}
              onClick={addSlide}
            >
              <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>{t('strip.addSlide')}</span>
            </button>
            {currentWarnings.length > 0 && currentSlide && (
              <div className="warnings-anchor" style={{ left: currentBox.x * view.zoom, top: currentBox.height * view.zoom + captionSpace - 12 }}>
                <Warnings warnings={currentWarnings} layers={currentSlide.layers} />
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
              ? layerMenu.map(({ id, separatorBefore }): MenuItem => {
                  const flag = id === 'lock' ? 'locked' : id === 'hide' ? 'hidden' : null;
                  const undo = flag !== null && selectedLayers.length > 0 && selectedLayers.every((layer) => layer[flag]);
                  const name = !undo ? id : id === 'lock' ? 'unlock' : 'unhide';
                  return { id, label: t(`contextMenu.${name}`), disabled: !canAct(state, id), ...(separatorBefore ? { separatorBefore } : {}) };
                })
              : [
                  { id: 'paste', label: t('contextMenu.paste'), disabled: true },
                  { id: 'selectAll', label: t('contextMenu.selectAll') },
                ]
          }
          onSelect={(id) => {
            setMenu(null);
            focusSlide(slideId);
            if (id === 'selectAll') store.dispatch({ type: 'selectAll' });
            else if (id !== 'paste') act(id as LayerAction);
          }}
          onClose={closeMenu}
        />
      )}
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
