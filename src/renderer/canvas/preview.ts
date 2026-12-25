import { renderSlide, type Providers, type RenderWarning } from '../engine/render';
import type { Id, Project } from '../../shared/model/types';
import { slidesToRender } from './dirty';

export type PreviewScene = { project: Project; locale: string; groupId: Id; sizeId: string | undefined };

// stale: the picture no longer matches the slide or its size, and waits until the slide is in view.
type Entry = { canvas: HTMLCanvasElement; width: number; height: number; token: number; renders: number; stale: boolean };

export type Preview = {
  /** Returns a function that detaches the canvas. */
  attach: (slideId: Id, canvas: HTMLCanvasElement) => () => void;
  /** Device pixels the slide should be drawn at; the canvas keeps its old bitmap until the new one is ready. */
  setSize: (slideId: Id, width: number, height: number) => void;
  update: (scene: PreviewScene) => void;
  /** Only these slides are drawn; the others give up their picture, showing the frame's placeholder colour until they come back into view. */
  setVisible: (slideIds: readonly Id[]) => void;
};

/**
 * Draws slides off screen with the same CPU-backed canvas kind as export, then copies the pixels to the visible canvas.
 * Requests made within one animation frame are drawn once, at the next frame, and only for slides in view.
 */
export const createPreview = (providers: Providers, onRendered: (slideId: Id, warnings: RenderWarning[]) => void): Preview => {
  const entries = new Map<Id, Entry>();
  const pending = new Set<Id>();
  let scene: PreviewScene | null = null;
  let visible: ReadonlySet<Id> = new Set();
  let frame: number | null = null;

  const draw = async (slideId: Id, entry: Entry, current: PreviewScene): Promise<void> => {
    entry.stale = false;
    entry.token += 1;
    const token = entry.token;
    const { width, height } = entry;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return;
    const latest = (): boolean => token === entry.token && entries.get(slideId) === entry;
    let warnings: RenderWarning[];
    try {
      warnings = await renderSlide({
        project: current.project,
        slideId,
        locale: current.locale,
        size: { width, height },
        ...(current.sizeId === undefined ? {} : { sizeId: current.sizeId }),
        providers,
        context,
      });
    } catch {
      // The old picture stays; the slide is drawn again on its next change.
      if (latest()) onRendered(slideId, [{ kind: 'render-failed' }]);
      return;
    }
    // A newer request for this slide started while this one waited for fonts.
    if (!latest()) return;
    const { canvas } = entry;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.getContext('2d', { willReadFrequently: true })?.putImageData(context.getImageData(0, 0, width, height), 0, 0);
    entry.renders += 1;
    canvas.dataset['renders'] = String(entry.renders);
    onRendered(slideId, warnings);
  };

  const flush = (): void => {
    frame = null;
    const current = scene;
    if (!current) return;
    for (const slideId of pending) {
      const entry = entries.get(slideId);
      if (entry?.stale && visible.has(slideId) && entry.width > 0 && entry.height > 0) void draw(slideId, entry, current);
    }
    pending.clear();
  };

  const request = (ids: Iterable<Id>): void => {
    for (const id of ids) {
      const entry = entries.get(id);
      if (entry) entry.stale = true;
      pending.add(id);
    }
    if (pending.size > 0 && frame === null) frame = requestAnimationFrame(flush);
  };

  return {
    attach: (slideId, canvas) => {
      const entry: Entry = { canvas, width: 0, height: 0, token: 0, renders: 0, stale: true };
      entries.set(slideId, entry);
      return () => {
        if (entries.get(slideId) === entry) entries.delete(slideId);
      };
    },
    setSize: (slideId, width, height) => {
      const entry = entries.get(slideId);
      if (!entry || (entry.width === width && entry.height === height)) return;
      entry.width = width;
      entry.height = height;
      request([slideId]);
    },
    setVisible: (slideIds) => {
      visible = new Set(slideIds);
      for (const [id, entry] of entries) {
        if (visible.has(id) || entry.canvas.width === 0) continue;
        // A zero-size canvas releases its backing store; the newest draw for it is dropped by the token.
        entry.canvas.width = 0;
        entry.canvas.height = 0;
        entry.token += 1;
        entry.stale = true;
      }
      request(slideIds.filter((id) => entries.get(id)?.stale === true));
    },
    update: (next) => {
      const previous = scene;
      scene = next;
      const same = previous?.locale === next.locale && previous.groupId === next.groupId && previous.sizeId === next.sizeId;
      request(slidesToRender(same ? previous.project : null, next.project, next.groupId));
    },
  };
};
