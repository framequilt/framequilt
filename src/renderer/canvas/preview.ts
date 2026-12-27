import type { Draft } from '../engine/device';
import { renderSlide, type BackgroundCache, type Providers, type RenderWarning } from '../engine/render';
import type { Id, Project } from '../../shared/model/types';
import { slidesToRender } from './dirty';

export type PreviewScene = { project: Project; locale: string; groupId: Id; sizeId: string | undefined };

// stale: the picture no longer matches the slide or its size, and waits until the slide is in view.
type Entry = { canvas: HTMLCanvasElement; width: number; height: number; token: number; renders: number; stale: boolean; draft: boolean; background: BackgroundCache };

export type Preview = {
  /** Returns a function that detaches the canvas. */
  attach: (slideId: Id, canvas: HTMLCanvasElement) => () => void;
  /** Device pixels the slide should be drawn at; the canvas keeps its old bitmap until the new one is ready. */
  setSize: (slideId: Id, width: number, height: number) => void;
  update: (scene: PreviewScene) => void;
  /** Only these slides are drawn; the others give up their picture, showing the frame's placeholder colour until they come back into view. */
  setVisible: (slideIds: readonly Id[]) => void;
  /** While set, slides are drawn as drafts; `undefined` draws each slide last drawn as a draft again in full. */
  setDraft: (draft: Draft | undefined) => void;
};

/**
 * Draws slides off screen with the same CPU-backed canvas kind as export, then copies the pixels to the visible canvas.
 * Requests made within one animation frame are drawn once, from the next frame, and only for slides in view. Slides are drawn one
 * at a time, so only one slide's full-size images need to be decoded at once.
 * `onIdle` runs after each draw, when no draw holds an image from the providers, and once more after a quiet spell with no draw,
 * so images the last draws asked for can go once the slides keep them as cached pictures.
 */
// Long enough that the frames of a drag never leave this much time between draws.
const quietMs = 300;

export const createPreview = (providers: Providers, onRendered: (slideId: Id, warnings: RenderWarning[]) => void, onIdle: () => void = () => undefined): Preview => {
  const entries = new Map<Id, Entry>();
  const pending = new Set<Id>();
  let scene: PreviewScene | null = null;
  let visible: ReadonlySet<Id> = new Set();
  let frame: number | null = null;
  let draft: Draft | undefined;
  let drawing = 0;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const draw = async (slideId: Id, entry: Entry, current: PreviewScene): Promise<void> => {
    entry.stale = false;
    entry.draft = draft !== undefined;
    entry.token += 1;
    const token = entry.token;
    const { width, height } = entry;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return;
    const latest = (): boolean => token === entry.token && entries.get(slideId) === entry;
    const warnings = await renderSlide({
      project: current.project,
      slideId,
      locale: current.locale,
      size: { width, height },
      ...(current.sizeId === undefined ? {} : { sizeId: current.sizeId }),
      providers,
      context,
      backgroundCache: entry.background,
      ...(draft && { draft }),
    });
    // A newer request for this slide started while this one waited for fonts.
    if (!latest()) return;
    const { canvas } = entry;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const shown = canvas.getContext('2d', { willReadFrequently: true });
    if (shown) {
      // 'copy' replaces the old pixels, transparent ones included, without reading the picture back into script.
      shown.globalCompositeOperation = 'copy';
      shown.drawImage(context.canvas, 0, 0);
    }
    entry.renders += 1;
    canvas.dataset['renders'] = String(entry.renders);
    onRendered(slideId, warnings);
  };

  // Runs when its turn comes, with the scene as it is then; a slide drawn since it was queued is not drawn again.
  const turn = async (slideId: Id): Promise<void> => {
    const entry = entries.get(slideId);
    const current = scene;
    if (entry?.stale && current && visible.has(slideId) && entry.width > 0 && entry.height > 0) await draw(slideId, entry, current);
  };

  // A throwing hook must not reject the queue either, or no later draw would run.
  const idle = (): void => {
    try {
      onIdle();
    } catch (error: unknown) {
      console.error('Freeing images after a draw failed', error);
    }
  };

  const flush = (): void => {
    frame = null;
    if (!scene) return;
    for (const slideId of pending) {
      drawing += 1;
      clearTimeout(quiet);
      queue = queue
        .then(() => turn(slideId))
        // A failed step must not reject the queue, or no later step would run; the slide keeps its old picture.
        .catch((error: unknown) => {
          console.error('Drawing a slide failed', error);
          if (entries.has(slideId)) onRendered(slideId, [{ kind: 'render-failed' }]);
        })
        .finally(() => {
          drawing -= 1;
          idle();
          if (drawing > 0) return;
          clearTimeout(quiet);
          quiet = setTimeout(() => {
            if (drawing === 0) idle();
          }, quietMs);
        });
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
      const entry: Entry = { canvas, width: 0, height: 0, token: 0, renders: 0, stale: true, draft: false, background: { current: null } };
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
        entry.background.current = null;
        entry.token += 1;
        entry.stale = true;
      }
      request(slideIds.filter((id) => entries.get(id)?.stale === true));
    },
    setDraft: (next) => {
      draft = next;
      if (!next) request([...entries].filter(([, entry]) => entry.draft).map(([id]) => id));
    },
    update: (next) => {
      const previous = scene;
      scene = next;
      const same = previous?.locale === next.locale && previous.groupId === next.groupId && previous.sizeId === next.sizeId;
      request(slidesToRender(same ? previous.project : null, next.project, next.groupId));
    },
  };
};
