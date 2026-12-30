import { groupedIds } from '../engine/strip';
import { placePoint, rotatedBounds, unplacePoint } from '../engine/geometry';
import { getDevice } from '../../shared/devices/devices';
import { checkIntegrity } from '../../shared/model/integrity';
import { getSize } from '../../shared/model/sizes';
import projectSchema from '../../shared/model/project.schema.json';
import type { Asset, AssetHash, Background, GroupLayer, Id, Layer, LayerBase, PanoramaFill, Project, SizeGroup, Slide } from '../../shared/model/types';
import { backgroundInRange, layerInRange } from '../../shared/ranges';
import type { EditorDeps, EditorState } from './editor';
import { panoramaRun } from './backgrounds';
import { placeScreenshots } from './screenshots';
import {
  ancestorsOf,
  boundsOfPoints,
  boxOf,
  descendantsOf,
  enterGroup,
  frameVector,
  leaveGroup,
  liftOut,
  normaliseRotation,
  parentOf,
  pruneGroups,
  refitGroups,
  remapIds,
  rootsOf,
  subtreesOnSlide,
  translate,
} from './tree';

export type LayerMove = { id: Id; dx: number; dy: number };

type Editable<L> = Partial<Omit<L, 'id' | 'type' | 'children' | 'x' | 'y' | 'w' | 'h' | 'rotation'>>;

/** Without `type` a patch sets shared fields on every layer; with it, only layers of that type change. */
export type LayerPatch = Editable<LayerBase> | { [T in Layer['type']]: Editable<Extract<Layer, { type: T }>> & { type: T } }[Layer['type']];

type OptionalKeys<L> = { [K in keyof L]-?: object extends Pick<L, K> ? K : never }[keyof L];

/** Optional layer fields a patch can remove; required fields cannot be listed. */
export type UnsetKey = Layer extends infer L ? (L extends Layer ? OptionalKeys<L> : never) : never;

export type ReorderTarget = 'forward' | 'backward' | 'front' | 'back' | number;

/** Commands that change the project; each is one undo step. Layer commands act on the current slide. */
export type EditCommand =
  | { type: 'addLayer'; layer: Exclude<Layer, GroupLayer> }
  | { type: 'deleteLayers'; layerIds: Id[] }
  | { type: 'duplicateLayers'; layerIds: Id[] }
  | { type: 'moveLayers'; moves: LayerMove[] }
  | { type: 'resizeLayer'; layerId: Id; x: number; y: number; w: number; h: number }
  | { type: 'rotateLayers'; layerIds: Id[]; rotation: number }
  | { type: 'setLayerProps'; layerIds: Id[]; patch: LayerPatch; unset?: UnsetKey[] }
  | { type: 'reorderLayer'; layerId: Id; to: ReorderTarget }
  /** The listed layers fill the slide-list slots they hold now, bottom first in the order given; every other layer keeps its slot. */
  | { type: 'permuteLayers'; layerIds: Id[] }
  /** Puts a layer among the children of `parentId` (null: the slide) at `index`, counted from the bottom among the other children. */
  | { type: 'moveLayer'; layerId: Id; parentId: Id | null; index: number }
  /** Adds copies of the layers on top of the current slide; group children must be listed with their group. */
  | { type: 'pasteLayers'; layers: Layer[] }
  | { type: 'groupLayers'; layerIds: Id[]; name: string }
  | { type: 'ungroupLayer'; layerId: Id }
  | { type: 'copyLayersToSlide'; layerIds: Id[]; slideId: Id }
  | { type: 'addSlide'; name: string }
  | { type: 'addSizeGroup'; group: Omit<SizeGroup, 'id'>; slideName: string }
  | { type: 'duplicateSlide'; slideId: Id; name: string }
  | { type: 'deleteSlide'; slideId: Id }
  | { type: 'reorderSlide'; slideId: Id; index: number }
  | { type: 'renameSlide'; slideId: Id; name: string }
  | { type: 'renameProject'; name: string }
  | { type: 'setSlideNotes'; slideId: Id; notes: string }
  | { type: 'setSlideBackground'; slideId: Id; background: Background }
  | { type: 'setSlidesBackground'; slideIds: Id[]; background: PanoramaFill }
  /** The slides must be two or more neighbours in their size group's strip; they leave any panorama they were in. */
  | { type: 'createPanorama'; slideIds: Id[]; background: PanoramaFill }
  | { type: 'setPanoramaBackground'; panoramaId: Id; background: PanoramaFill }
  /** The slide keeps a copy of the panorama's fill as its own background. */
  | { type: 'leavePanorama'; slideId: Id }
  /** Every slide of the project, in the new order. */
  | { type: 'setSlideOrder'; slideIds: Id[] }
  /** The asset's bytes must already be in the asset store. */
  | { type: 'addAsset'; asset: Asset }
  /** Removes the asset and every use of it: image layers go, device screenshots empty, image backgrounds turn white. */
  | { type: 'removeAsset'; sha256: AssetHash }
  /** Adds the asset if the project lacks it and shows it wherever `sha256` was shown. `sha256` stays in the library. */
  | { type: 'replaceAsset'; sha256: AssetHash; asset: Asset }
  /**
   * Adds the assets the project lacks and puts screenshot i on slide i of the current size group (see placeScreenshots); `slideNames`
   * name the slides added for screenshots past the last one. The bytes must already be in the asset store.
   */
  | { type: 'importScreenshots'; screenshots: { asset: Asset; deviceId: string }[]; slideNames: string[] };

export type ViewCommand =
  | { type: 'select'; layerIds: Id[] }
  | { type: 'addToSelection'; layerIds: Id[] }
  | { type: 'toggleSelection'; layerId: Id }
  | { type: 'clearSelection' }
  | { type: 'selectAll' }
  | { type: 'setCurrentSlide'; slideId: Id }
  | { type: 'setLocale'; code: string }
  | { type: 'setSizeGroup'; groupId: Id };

/** Edits that share a `gestureId` merge into one undo step; `label` is a catalog key that names the step instead of the command type's. */
export type Command = (EditCommand | ViewCommand) & { gestureId?: string; label?: string };

/** String catalog key naming each kind of undo step. */
export const historyLabels: Record<EditCommand['type'], string> = {
  addLayer: 'history.addLayer',
  deleteLayers: 'history.deleteLayers',
  duplicateLayers: 'history.duplicateLayers',
  moveLayers: 'history.moveLayers',
  resizeLayer: 'history.resizeLayer',
  rotateLayers: 'history.rotateLayers',
  setLayerProps: 'history.setLayerProps',
  reorderLayer: 'history.reorderLayer',
  permuteLayers: 'history.reorderLayer',
  moveLayer: 'history.reorderLayer',
  pasteLayers: 'history.pasteLayers',
  groupLayers: 'history.groupLayers',
  ungroupLayer: 'history.ungroupLayer',
  copyLayersToSlide: 'history.copyLayersToSlide',
  addSlide: 'history.addSlide',
  addSizeGroup: 'history.addSizeGroup',
  duplicateSlide: 'history.duplicateSlide',
  deleteSlide: 'history.deleteSlide',
  reorderSlide: 'history.reorderSlide',
  renameSlide: 'history.renameSlide',
  renameProject: 'history.renameProject',
  setSlideNotes: 'history.setSlideNotes',
  setSlideBackground: 'history.setSlideBackground',
  setSlidesBackground: 'history.setSlideBackground',
  createPanorama: 'history.createPanorama',
  setPanoramaBackground: 'history.setSlideBackground',
  leavePanorama: 'history.leavePanorama',
  setSlideOrder: 'history.reorderSlide',
  addAsset: 'history.addAsset',
  removeAsset: 'history.removeAsset',
  replaceAsset: 'history.replaceAsset',
  importScreenshots: 'history.importScreenshots',
};

const offsetOnDuplicate = 20;
const maxSlides = 200;
const maxLayers = 500;
const maxAssets = 5000;
const coordinateLimit = 100_000;

const between = (value: number, low: number, high: number): boolean => value >= low && value <= high;
const nameOk = (name: string): boolean => between(name.length, 1, 200);

const layerOk = (layer: Layer): boolean =>
  nameOk(layer.name) &&
  between(layer.x, -coordinateLimit, coordinateLimit) &&
  between(layer.y, -coordinateLimit, coordinateLimit) &&
  between(layer.w, 0, coordinateLimit) &&
  between(layer.h, 0, coordinateLimit) &&
  layerInRange(layer) &&
  (layer.type !== 'group' || between(layer.children.length, 1, maxLayers));

// Only slides the command replaced need checking; untouched ones passed before.
const withinLimits = (before: Project, after: Project): boolean => {
  const old = new Set(before.slides);
  return (
    after.slides.length <= maxSlides &&
    after.slides.every(
      (slide) => old.has(slide) || (nameOk(slide.name) && (slide.notes ?? '').length <= 20_000 && slide.layers.length <= maxLayers && slide.layers.every(layerOk)),
    )
  );
};

const slideOf = (project: Project, id: Id): Slide | undefined => project.slides.find((slide) => slide.id === id);

const layerIn = (layers: readonly Layer[], id: Id): Layer | undefined => layers.find((layer) => layer.id === id);

const replaceSlide = (project: Project, slide: Slide): Project => ({ ...project, slides: project.slides.map((candidate) => (candidate.id === slide.id ? slide : candidate)) });

const insertAt = <T>(items: readonly T[], index: number, ...added: T[]): T[] => [...items.slice(0, index), ...added, ...items.slice(index)];

/** What an edit produced: null when it changes nothing. */
type Edit = { project: Project; slideId?: Id; selection?: Id[] } | null;

const editLayers = (project: Project, slideId: Id, change: (layers: Layer[]) => Layer[] | null): Project | null => {
  const slide = slideOf(project, slideId);
  const layers = slide && change(slide.layers);
  return slide && layers ? replaceSlide(project, { ...slide, layers }) : null;
};

const editSlide = (project: Project, slideId: Id, change: (slide: Slide) => Slide): Project | null => {
  const slide = slideOf(project, slideId);
  const next = slide && change(slide);
  return next && next !== slide ? replaceSlide(project, next) : null;
};

const withProject = (project: Project | null, rest: Omit<NonNullable<Edit>, 'project'> = {}): Edit => (project ? { project, ...rest } : null);

const unlocked = (layers: readonly Layer[], ids: readonly Id[]): Id[] => ids.filter((id) => layerIn(layers, id)?.locked === false);

const deleteLayers = (layers: Layer[], ids: readonly Id[]): Layer[] | null => {
  const targets = unlocked(layers, ids);
  if (targets.length === 0) return null;
  const gone = new Set(targets.flatMap((id) => [id, ...descendantsOf(layers, id)]));
  return pruneGroups(layers.filter((layer) => !gone.has(layer.id)));
};

// A layer and what it holds, in slide order, under new ids and shifted by `offset`.
const cloneTree = (layers: readonly Layer[], rootId: Id, newId: () => Id, offset: number): { layers: Layer[]; rootId: Id } => {
  const inside = new Set([rootId, ...descendantsOf(layers, rootId)]);
  const subtree = layers.filter((layer) => inside.has(layer.id));
  const copies = remapIds(subtree, newId).map((layer) => translate(layer, offset, offset));
  return { layers: copies, rootId: copies[subtree.findIndex((layer) => layer.id === rootId)]?.id ?? rootId };
};

const duplicateLayers = (layers: Layer[], ids: readonly Id[], newId: () => Id): { layers: Layer[]; copies: Id[] } | null => {
  const roots = rootsOf(layers, ids);
  if (roots.length === 0) return null;
  let next = layers;
  const copies: Id[] = [];
  for (const root of roots) {
    const clone = cloneTree(layers, root, newId, offsetOnDuplicate);
    next = insertAt(next, next.findIndex((layer) => layer.id === root) + 1, ...clone.layers);
    const parent = parentOf(next, root);
    if (parent) {
      const children = insertAt(parent.children, parent.children.indexOf(root) + 1, clone.rootId);
      next = next.map((layer) => (layer === parent ? { ...parent, children } : layer));
    }
    copies.push(clone.rootId);
  }
  return { layers: next, copies };
};

const moveLayers = (layers: Layer[], moves: readonly LayerMove[]): Layer[] | null => {
  const moved = new Set(moves.map((move) => move.id));
  const updates = new Map<Id, Layer>();
  for (const move of moves) {
    const layer = layerIn(layers, move.id);
    if (!layer || layer.locked || (move.dx === 0 && move.dy === 0)) continue;
    // A group carries its children, so a child moved alongside its group would move twice.
    if (ancestorsOf(layers, layer.id).some((group) => moved.has(group.id))) continue;
    const { x, y } = frameVector(layers, layer.id, { x: move.dx, y: move.dy });
    for (const id of [layer.id, ...descendantsOf(layers, layer.id)]) {
      const current = updates.get(id) ?? layerIn(layers, id);
      if (current) updates.set(id, translate(current, x, y));
    }
  }
  return updates.size === 0 ? null : layers.map((layer) => updates.get(layer.id) ?? layer);
};

const resizeLayer = (layers: Layer[], command: Extract<EditCommand, { type: 'resizeLayer' }>): Layer[] | null => {
  const layer = layerIn(layers, command.layerId);
  const { x, y, w, h } = command;
  if (!layer || layer.locked || (layer.x === x && layer.y === y && layer.w === w && layer.h === h)) return null;
  const scaleX = layer.w === 0 ? 1 : w / layer.w;
  const scaleY = layer.h === 0 ? 1 : h / layer.h;
  // shortcut: children keep their own rotation, so a rotated child under a non-uniform scale is approximated by its scaled box.
  const inside = new Set(descendantsOf(layers, layer.id));
  return layers.map((current) => {
    if (current === layer) return { ...layer, x, y, w, h };
    if (!inside.has(current.id)) return current;
    return { ...current, x: x + (current.x - layer.x) * scaleX, y: y + (current.y - layer.y) * scaleY, w: current.w * scaleX, h: current.h * scaleY };
  });
};

const rotateLayers = (layers: Layer[], ids: readonly Id[], rotation: number): Layer[] | null => {
  const degrees = normaliseRotation(rotation);
  const targets = new Set(unlocked(layers, ids).filter((id) => layerIn(layers, id)?.rotation !== degrees));
  // The engine draws a group's children turned with the group, so they need no rewrite.
  return targets.size === 0 ? null : layers.map((layer) => (targets.has(layer.id) ? { ...layer, rotation: degrees } : layer));
};

const without = <T extends object>(value: T, keys: readonly string[]): T =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as T;

type LayerDef = { required: readonly string[]; properties: object };
const layerDefs = projectSchema.$defs as unknown as Record<`${Layer['type']}Layer`, LayerDef>;
const isOptionalKey = (type: Layer['type'], key: string): boolean => {
  const def = layerDefs[`${type}Layer`];
  return Object.hasOwn(def.properties, key) && !def.required.includes(key);
};

// The unset list is checked at runtime too, so a caller without the types cannot clear a required field.
const unsetFor = (layer: Layer, unset: readonly string[]): string[] => unset.filter((key) => isOptionalKey(layer.type, key) && key in layer);

const patchApplies = (layer: Layer, patch: LayerPatch, unset: readonly UnsetKey[]): boolean =>
  ('type' in patch ? patch.type === layer.type : true) &&
  (Object.entries(patch).some(([key, value]) => !Object.is((layer as Record<string, unknown>)[key], value)) || unsetFor(layer, unset).length > 0);

// A locked layer keeps its look and place; only its name, visibility and the lock itself still change.
const allowedWhenLocked = new Set(['name', 'hidden', 'locked']);
const changesLocked = (patch: LayerPatch, unset: readonly UnsetKey[]): boolean =>
  unset.length === 0 && Object.keys(patch).every((key) => allowedWhenLocked.has(key));

const setLayerProps = (layers: Layer[], ids: readonly Id[], patch: LayerPatch, unset: readonly UnsetKey[]): Layer[] | null => {
  const reachable = changesLocked(patch, unset) ? ids : unlocked(layers, ids);
  const targets = new Set(reachable.filter((id) => {
    const layer = layerIn(layers, id);
    return layer !== undefined && patchApplies(layer, patch, unset);
  }));
  if (targets.size === 0) return null;
  return layers.map((layer) => {
    if (!targets.has(layer.id)) return layer;
    // patchApplies checked the type, so the spread keeps the layer's own variant.
    return without({ ...layer, ...patch } as Layer, unsetFor(layer, unset));
  });
};

const reorderLayer = (layers: Layer[], id: Id, to: ReorderTarget): Layer[] | null => {
  const layer = layerIn(layers, id);
  if (!layer) return null;
  const parent = parentOf(layers, id);
  const grouped = groupedIds(layers);
  const siblings = layers.filter((candidate) => (parent ? parent.children.includes(candidate.id) : !grouped.has(candidate.id)));
  const from = siblings.indexOf(layer);
  const last = siblings.length - 1;
  const target = to === 'forward' ? from + 1 : to === 'backward' ? from - 1 : to === 'front' ? last : to === 'back' ? 0 : Math.min(Math.max(Math.trunc(to), 0), last);
  if (target === from || target < 0 || target > last) return null;
  const order = insertAt(siblings.filter((candidate) => candidate !== layer), target, layer);
  // Siblings keep the slots they held in the slide list; only which sibling fills each slot changes.
  const slots = new Set(siblings);
  let next = 0;
  return layers.map((candidate) => (slots.has(candidate) ? (order[next++] ?? candidate) : candidate));
};

const permuteLayers = (layers: Layer[], ids: readonly Id[]): Layer[] | null => {
  const wanted = new Set(ids);
  const slots = layers.filter((layer) => wanted.has(layer.id));
  if (wanted.size !== ids.length || slots.length !== ids.length || slots.every((layer, index) => layer.id === ids[index])) return null;
  const byId = new Map(slots.map((layer) => [layer.id, layer]));
  let next = 0;
  return layers.map((layer) => (wanted.has(layer.id) ? (byId.get(ids[next++] ?? '') ?? layer) : layer));
};

// A layer keeps its place and look on the slide when it changes parent: it is taken out through each old group and in through each new one.
const reparent = (layers: Layer[], layer: Layer, target: GroupLayer | undefined): Layer[] => {
  const from = ancestorsOf(layers, layer.id);
  const to = target ? [target, ...ancestorsOf(layers, target.id)] : [];
  const centre = { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2 };
  const onSlide = from.reduce((point, group) => placePoint(point, group), centre);
  const landed = [...to].reverse().reduce((point, group) => unplacePoint(point, group), onSlide);
  const dx = landed.x - centre.x;
  const dy = landed.y - centre.y;
  const inside = new Set(descendantsOf(layers, layer.id));
  return layers.map((current) => {
    if (current === layer) return [...to].reverse().reduce(enterGroup, from.reduce(leaveGroup, translate(layer, dx, dy)));
    return inside.has(current.id) ? translate(current, dx, dy) : current;
  });
};

const moveLayer = (layers: Layer[], id: Id, parentId: Id | null, index: number): Layer[] | null => {
  const layer = layerIn(layers, id);
  const found = parentId === null ? undefined : layerIn(layers, parentId);
  const target = found?.type === 'group' ? found : undefined;
  if (!layer || (parentId !== null && (!target || parentId === id || descendantsOf(layers, id).includes(parentId)))) return null;
  const moving = new Set([id, ...descendantsOf(layers, id)]);
  const sameParent = (parentOf(layers, id)?.id ?? null) === parentId;
  const placed = sameParent ? layers : reparent(layers, layer, target);
  const subtree = placed.filter((current) => moving.has(current.id));
  let rest = placed.filter((current) => !moving.has(current.id));
  // The old parent forgets the moved layer, and goes if that leaves it empty.
  if (!sameParent) rest = pruneGroups(rest);
  const parent = target && rest.find((current): current is GroupLayer => current.id === target.id && current.type === 'group');
  const grouped = groupedIds(rest);
  const siblings = rest.filter((current) => (parent ? parent.children.includes(current.id) : !grouped.has(current.id)));
  const before = siblings[Math.min(Math.max(Math.trunc(index), 0), siblings.length)];
  const last = siblings.at(-1);
  const slot = before ? rest.indexOf(before) : last ? rest.indexOf(last) + 1 : parent ? rest.indexOf(parent) : rest.length;
  let next = insertAt(rest, slot, ...subtree);
  if (!sameParent && parent) next = next.map((current) => (current === parent ? { ...parent, children: [...parent.children, id] } : current));
  return next.length === layers.length && next.every((current, at) => current === layers[at]) ? null : next;
};

const groupLayers = (layers: Layer[], ids: readonly Id[], name: string, id: Id): Layer[] | null => {
  const wanted = new Set(ids);
  const members = layers.filter((layer) => wanted.has(layer.id));
  const parents = new Set(members.map((layer) => parentOf(layers, layer.id)));
  const [parent] = parents;
  const top = members.at(-1);
  if (!top || parents.size !== 1) return null;
  const bounds = boundsOfPoints(
    members.flatMap((layer) => {
      const box = rotatedBounds(boxOf(layer), layer.rotation);
      return [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }];
    }),
  );
  const children = members.map((layer) => layer.id);
  const created: GroupLayer = { id, name, x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height, rotation: 0, opacity: 1, locked: false, hidden: false, type: 'group', children };
  const next = insertAt(layers, layers.indexOf(top) + 1, created);
  return parent ? next.map((layer) => (layer === parent ? { ...parent, children: [...parent.children.filter((child) => !wanted.has(child)), id] } : layer)) : next;
};

const ungroupLayer = (layers: Layer[], id: Id): Layer[] | null => {
  const group = layerIn(layers, id);
  if (group?.type !== 'group') return null;
  const lifted = new Map(group.children.flatMap((child) => [...liftOut(layers, child, group)]));
  const parent = parentOf(layers, id);
  return layers.flatMap((layer): Layer[] => {
    if (layer === group) return [];
    if (layer === parent) return [{ ...parent, children: parent.children.flatMap((child) => (child === id ? group.children : [child])) }];
    return [lifted.get(layer.id) ?? layer];
  });
};

const hashOk = (asset: Asset): boolean => /^[0-9a-f]{64}$/.test(asset.sha256) && (asset.name === undefined || nameOk(asset.name));

const imageOk = (asset: Asset): boolean =>
  hashOk(asset) &&
  asset.kind === 'image' &&
  ['png', 'jpg', 'webp', 'avif'].includes(asset.ext) &&
  [asset.width, asset.height].every((side) => Number.isInteger(side) && between(side ?? 0, 1, coordinateLimit));

const fontOk = (asset: Asset): boolean =>
  hashOk(asset) && asset.kind === 'font' && ['ttf', 'otf', 'woff', 'woff2'].includes(asset.ext) && asset.width === undefined && asset.height === undefined;

// New assets keep their own fields; one the project has keeps its first name.
const withAssets = (project: Project, assets: readonly Asset[]): Project | null => {
  const known = new Set(project.assets.map((asset) => asset.sha256));
  const added: Asset[] = [];
  for (const asset of assets) {
    if (known.has(asset.sha256)) continue;
    known.add(asset.sha256);
    added.push({ ...asset });
  }
  return assets.every(imageOk) && project.assets.length + added.length <= maxAssets ? { ...project, assets: [...project.assets, ...added] } : null;
};

const white: PanoramaFill = { type: 'solid', colour: '#FFFFFF' };

const withoutAsset = (project: Project, hash: AssetHash): Project => {
  const clearFill = <B extends Background>(fill: B): B | PanoramaFill => (fill.type === 'image' && fill.asset === hash ? white : fill);
  const slides = project.slides.map((slide) => {
    const layers = pruneGroups(
      slide.layers.flatMap((layer): Layer[] => {
        if (layer.type === 'image' && layer.asset === hash) return [];
        return layer.type === 'device' && layer.screenshotAsset === hash ? [{ ...layer, screenshotAsset: null }] : [layer];
      }),
    );
    const background = clearFill(slide.background);
    const same = background === slide.background && layers.length === slide.layers.length && layers.every((layer, index) => layer === slide.layers[index]);
    return same ? slide : { ...slide, background, layers };
  });
  const brand = project.brand?.icon === hash ? without(project.brand, ['icon']) : project.brand;
  return {
    ...project,
    ...(brand ? { brand } : {}),
    assets: project.assets.filter((asset) => asset.sha256 !== hash),
    slides,
    panoramas: project.panoramas.map((panorama) => ({ ...panorama, background: clearFill(panorama.background) })),
  };
};

const withReplacedAsset = (project: Project, from: AssetHash, to: AssetHash): Project => {
  const swapFill = <B extends Background>(fill: B): B => (fill.type === 'image' && fill.asset === from ? { ...fill, asset: to } : fill);
  const swapLayer = (layer: Layer): Layer => {
    if (layer.type === 'image' && layer.asset === from) return { ...layer, asset: to };
    return layer.type === 'device' && layer.screenshotAsset === from ? { ...layer, screenshotAsset: to } : layer;
  };
  return {
    ...project,
    ...(project.brand?.icon === from ? { brand: { ...project.brand, icon: to } } : {}),
    slides: project.slides.map((slide) => {
      const background = swapFill(slide.background);
      const layers = slide.layers.map(swapLayer);
      return background === slide.background && layers.every((layer, index) => layer === slide.layers[index]) ? slide : { ...slide, background, layers };
    }),
    panoramas: project.panoramas.map((panorama) => ({ ...panorama, background: swapFill(panorama.background) })),
  };
};

const isMember = (slide: Slide, panoramaId: Id): boolean => slide.background.type === 'panorama' && slide.background.panoramaId === panoramaId;

/**
 * Keeps every panorama a run of neighbouring slides of one size group. A panorama split by a move keeps its longest run (the first of
 * equals); every other run of two or more gets a new panorama with the same fill, and a lone slide gets the fill as its own background.
 * A panorama no slide uses is dropped.
 */
const tidyPanoramas = (project: Project, newId: () => Id): Project => {
  if (project.panoramas.length === 0) return project;
  const place = new Map<Id, number>();
  const counts = new Map<Id, number>();
  for (const slide of project.slides) {
    const index = counts.get(slide.groupId) ?? 0;
    place.set(slide.id, index);
    counts.set(slide.groupId, index + 1);
  }
  const neighbours = (a: Slide, b: Slide): boolean => a.groupId === b.groupId && (place.get(b.id) ?? 0) - (place.get(a.id) ?? 0) === 1;
  const backgrounds = new Map<Id, Background>();
  const panoramas: Project['panoramas'] = [];
  for (const panorama of project.panoramas) {
    const runs: Slide[][] = [];
    for (const slide of project.slides.filter((candidate) => isMember(candidate, panorama.id))) {
      const last = runs.at(-1);
      const previous = last?.at(-1);
      if (last && previous && neighbours(previous, slide)) last.push(slide);
      else runs.push([slide]);
    }
    const kept = runs.reduce<Slide[]>((best, candidate) => (candidate.length > best.length ? candidate : best), []);
    for (const members of runs) {
      if (members === kept && members.length > 1) {
        panoramas.push(panorama);
        continue;
      }
      const split: Background = members.length > 1 ? { type: 'panorama', panoramaId: newId() } : panorama.background;
      if (split.type === 'panorama') panoramas.push({ id: split.panoramaId, background: panorama.background });
      for (const slide of members) backgrounds.set(slide.id, split);
    }
  }
  if (backgrounds.size === 0 && panoramas.length === project.panoramas.length) return project;
  return { ...project, panoramas, slides: project.slides.map((slide) => ({ ...slide, background: backgrounds.get(slide.id) ?? slide.background })) };
};

const setBackgrounds = (project: Project, slideIds: readonly Id[], background: Background, newId: () => Id): Project | null => {
  const targets = new Set(slideIds);
  if (targets.size === 0 || ![...targets].every((id) => slideOf(project, id)) || !backgroundInRange(background)) return null;
  const slides = project.slides.map((slide) => (targets.has(slide.id) && slide.background !== background ? { ...slide, background } : slide));
  return slides.every((slide, index) => slide === project.slides[index]) ? null : tidyPanoramas({ ...project, slides }, newId);
};

const createPanorama = (project: Project, slideIds: readonly Id[], background: PanoramaFill, newId: () => Id): Project | null => {
  const groupId = slideOf(project, slideIds[0] ?? '')?.groupId;
  const order = project.slides.filter((slide) => slide.groupId === groupId).map((slide) => slide.id);
  if (!panoramaRun(order, slideIds).ok || !backgroundInRange(background)) return null;
  const id = newId();
  return setBackgrounds({ ...project, panoramas: [...project.panoramas, { id, background }] }, slideIds, { type: 'panorama', panoramaId: id }, newId);
};

const setSlideOrder = (project: Project, slideIds: readonly Id[], newId: () => Id): Project | null => {
  const slides = slideIds.map((id) => slideOf(project, id));
  const complete = slides.length === project.slides.length && new Set(slideIds).size === slideIds.length;
  if (!complete || slides.every((slide, index) => slide === project.slides[index])) return null;
  return tidyPanoramas({ ...project, slides: slides.filter((slide) => slide !== undefined) }, newId);
};

const applyEdit = (state: EditorState, command: EditCommand, deps: EditorDeps): Edit => {
  const { project, slideId } = state;
  const onSlide = (change: (layers: Layer[]) => Layer[] | null): Project | null => editLayers(project, slideId, change);
  switch (command.type) {
    case 'addLayer': {
      const id = deps.newId();
      return withProject(onSlide((layers) => [...layers, { ...command.layer, id }]), { selection: [id] });
    }
    case 'deleteLayers':
      return withProject(onSlide((layers) => deleteLayers(layers, command.layerIds)));
    case 'duplicateLayers': {
      let copies: Id[] = [];
      const next = onSlide((layers) => {
        const result = duplicateLayers(layers, command.layerIds, deps.newId);
        copies = result?.copies ?? [];
        return result?.layers ?? null;
      });
      return withProject(next, { selection: copies });
    }
    case 'moveLayers':
      return withProject(onSlide((layers) => moveLayers(layers, command.moves)));
    case 'resizeLayer':
      return withProject(onSlide((layers) => resizeLayer(layers, command)));
    case 'rotateLayers':
      return withProject(onSlide((layers) => rotateLayers(layers, command.layerIds, command.rotation)));
    case 'setLayerProps':
      return withProject(onSlide((layers) => setLayerProps(layers, command.layerIds, command.patch, command.unset ?? [])));
    case 'reorderLayer':
      return withProject(onSlide((layers) => reorderLayer(layers, command.layerId, command.to)));
    case 'permuteLayers':
      return withProject(onSlide((layers) => permuteLayers(layers, command.layerIds)));
    case 'moveLayer':
      return withProject(onSlide((layers) => moveLayer(layers, command.layerId, command.parentId, command.index)));
    case 'pasteLayers': {
      const copies = remapIds(command.layers, deps.newId);
      const roots = rootsOf(copies, copies.map((copy) => copy.id));
      return copies.length === 0 ? null : withProject(onSlide((layers) => [...layers, ...copies]), { selection: roots });
    }
    case 'groupLayers': {
      const id = deps.newId();
      return withProject(onSlide((layers) => groupLayers(layers, command.layerIds, command.name, id)), { selection: [id] });
    }
    case 'ungroupLayer': {
      const group = layerIn(slideOf(project, slideId)?.layers ?? [], command.layerId);
      return withProject(onSlide((layers) => ungroupLayer(layers, command.layerId)), { selection: group?.type === 'group' ? group.children : [] });
    }
    case 'copyLayersToSlide': {
      // Copies keep their place on the slide.
      const copies = remapIds(subtreesOnSlide(slideOf(project, slideId)?.layers ?? [], command.layerIds), deps.newId);
      return copies.length === 0 ? null : withProject(editLayers(project, command.slideId, (layers) => [...layers, ...copies]));
    }
    case 'addSlide': {
      const current = slideOf(project, slideId);
      if (!current) return null;
      const slide: Slide = { id: deps.newId(), groupId: current.groupId, name: command.name, background: { type: 'solid', colour: '#FFFFFF' }, layers: [] };
      return { project: { ...project, slides: insertAt(project.slides, project.slides.indexOf(current) + 1, slide) }, slideId: slide.id, selection: [] };
    }
    case 'addSizeGroup': {
      const { label, designSpace, targetSizeIds } = command.group;
      const sizeOk = between(designSpace.width, 1, coordinateLimit) && between(designSpace.height, 1, coordinateLimit);
      if (!nameOk(label) || !sizeOk || targetSizeIds.length === 0 || !targetSizeIds.every((id) => getSize(id))) return null;
      const group: SizeGroup = { id: deps.newId(), label, designSpace: { ...designSpace }, targetSizeIds: [...targetSizeIds] };
      const slide: Slide = { id: deps.newId(), groupId: group.id, name: command.slideName, background: { type: 'solid', colour: '#FFFFFF' }, layers: [] };
      return { project: { ...project, sizeGroups: [...project.sizeGroups, group], slides: [...project.slides, slide] }, slideId: slide.id, selection: [] };
    }
    case 'duplicateSlide': {
      const source = slideOf(project, command.slideId);
      if (!source) return null;
      const slide: Slide = { ...source, id: deps.newId(), name: command.name, layers: remapIds(source.layers, deps.newId) };
      return { project: { ...project, slides: insertAt(project.slides, project.slides.indexOf(source) + 1, slide) }, slideId: slide.id, selection: [] };
    }
    case 'deleteSlide': {
      const slide = slideOf(project, command.slideId);
      const siblings = project.slides.filter((candidate) => candidate.groupId === slide?.groupId);
      if (!slide || siblings.length < 2) return null;
      const at = siblings.indexOf(slide);
      const neighbour = siblings[at + 1] ?? siblings[at - 1] ?? slide;
      const next = tidyPanoramas({ ...project, slides: project.slides.filter((candidate) => candidate !== slide) }, deps.newId);
      return slideId === slide.id ? { project: next, slideId: neighbour.id, selection: [] } : { project: next };
    }
    case 'reorderSlide': {
      const slide = slideOf(project, command.slideId);
      const from = slide ? project.slides.indexOf(slide) : -1;
      const index = Math.trunc(command.index);
      if (!slide || index === from || index < 0 || index >= project.slides.length) return null;
      return { project: tidyPanoramas({ ...project, slides: insertAt(project.slides.filter((candidate) => candidate !== slide), index, slide) }, deps.newId) };
    }
    case 'renameSlide':
      return withProject(editSlide(project, command.slideId, (slide) => (slide.name === command.name ? slide : { ...slide, name: command.name })));
    case 'renameProject':
      return command.name === project.name || !nameOk(command.name) ? null : { project: { ...project, name: command.name } };
    case 'setSlideNotes':
      return withProject(editSlide(project, command.slideId, (slide) => {
        if (slide.notes === command.notes || (command.notes === '' && slide.notes === undefined)) return slide;
        return command.notes === '' ? without(slide, ['notes']) : { ...slide, notes: command.notes };
      }));
    case 'setSlideBackground':
      return withProject(setBackgrounds(project, [command.slideId], command.background, deps.newId));
    case 'setSlidesBackground':
      return withProject(setBackgrounds(project, command.slideIds, command.background, deps.newId));
    case 'createPanorama':
      return withProject(createPanorama(project, command.slideIds, command.background, deps.newId));
    case 'setPanoramaBackground': {
      const panorama = project.panoramas.find((candidate) => candidate.id === command.panoramaId);
      if (!panorama || panorama.background === command.background || !backgroundInRange(command.background)) return null;
      const panoramas = project.panoramas.map((candidate) => (candidate === panorama ? { ...panorama, background: command.background } : candidate));
      return { project: { ...project, panoramas } };
    }
    case 'leavePanorama': {
      const background = slideOf(project, command.slideId)?.background;
      const fill = background?.type === 'panorama' ? project.panoramas.find((candidate) => candidate.id === background.panoramaId)?.background : undefined;
      return fill ? withProject(setBackgrounds(project, [command.slideId], fill, deps.newId)) : null;
    }
    case 'setSlideOrder':
      return withProject(setSlideOrder(project, command.slideIds, deps.newId));
    case 'addAsset':
      if (!(imageOk(command.asset) || fontOk(command.asset)) || project.assets.some((asset) => asset.sha256 === command.asset.sha256) || project.assets.length >= maxAssets) return null;
      return { project: { ...project, assets: [...project.assets, { ...command.asset }] } };
    case 'removeAsset':
      return project.assets.some((asset) => asset.sha256 === command.sha256) ? { project: withoutAsset(project, command.sha256) } : null;
    case 'replaceAsset': {
      const added = withAssets(project, [command.asset]);
      return added && command.sha256 !== command.asset.sha256 ? { project: withReplacedAsset(added, command.sha256, command.asset.sha256) } : null;
    }
    case 'importScreenshots': {
      const { screenshots } = command;
      const groupId = slideOf(project, slideId)?.groupId;
      const added = withAssets(project, screenshots.map((shot) => shot.asset));
      if (!added || groupId === undefined || screenshots.length === 0 || !screenshots.every((shot) => getDevice(shot.deviceId))) return null;
      const placed = screenshots.map((shot) => ({ asset: shot.asset.sha256, deviceId: shot.deviceId }));
      return { project: placeScreenshots(added, groupId, placed, command.slideNames, deps.newId, maxSlides) };
    }
  }
};

// Only these edits take references (assets, panoramas, locale text) from the caller.
const checksReferences = new Set<EditCommand['type']>(['addLayer', 'pasteLayers', 'setLayerProps', 'setSlideBackground', 'setSlidesBackground', 'createPanorama', 'setPanoramaBackground', 'addSizeGroup', 'importScreenshots']);

const isEdit = (command: Command): command is EditCommand & { gestureId?: string } => Object.hasOwn(historyLabels, command.type);

const sameIds = (a: readonly Id[], b: readonly Id[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

const withSelection = (state: EditorState, ids: readonly Id[]): EditorState => {
  const layers = slideOf(state.project, state.slideId)?.layers ?? [];
  const selection = [...new Set(ids)].filter((id) => layerIn(layers, id));
  return sameIds(selection, state.selection) ? state : { ...state, selection };
};

const applyView = (state: EditorState, command: ViewCommand): EditorState => {
  switch (command.type) {
    case 'select':
      return withSelection(state, command.layerIds);
    case 'addToSelection':
      return withSelection(state, [...state.selection, ...command.layerIds]);
    case 'toggleSelection':
      return withSelection(
        state,
        state.selection.includes(command.layerId) ? state.selection.filter((id) => id !== command.layerId) : [...state.selection, command.layerId],
      );
    case 'clearSelection':
      return withSelection(state, []);
    case 'selectAll': {
      const layers = slideOf(state.project, state.slideId)?.layers ?? [];
      const grouped = groupedIds(layers);
      return withSelection(state, layers.filter((layer) => !layer.hidden && !grouped.has(layer.id)).map((layer) => layer.id));
    }
    case 'setCurrentSlide': {
      const slide = slideOf(state.project, command.slideId);
      return !slide || slide.id === state.slideId ? state : { ...state, slideId: slide.id, sizeGroupId: slide.groupId, selection: [] };
    }
    case 'setLocale':
      return command.code === state.locale || !state.project.locales.some((locale) => locale.code === command.code) ? state : { ...state, locale: command.code };
    case 'setSizeGroup': {
      const slide = state.project.slides.find((candidate) => candidate.groupId === command.groupId);
      return !slide || command.groupId === state.sizeGroupId ? state : { ...state, slideId: slide.id, sizeGroupId: slide.groupId, selection: [] };
    }
  }
};

const refitChanged = (before: Project, after: Project): Project => {
  const old = new Set(before.slides);
  return {
    ...after,
    slides: after.slides.map((slide) => {
      const previous = before.slides.find((candidate) => candidate.id === slide.id);
      return old.has(slide) || !previous ? slide : { ...slide, layers: refitGroups(previous.layers, slide.layers) };
    }),
  };
};

/** Pure: returns the same state object when the command changes nothing or would break a schema limit. */
export const applyCommand = (state: EditorState, command: Command, deps: EditorDeps): EditorState => {
  if (!isEdit(command)) return applyView(state, command);
  const applied = applyEdit(state, command, deps);
  const edit = applied && { ...applied, project: refitChanged(state.project, applied.project) };
  if (!edit || edit.project === state.project || !withinLimits(state.project, edit.project)) return state;
  if (checksReferences.has(command.type) && checkIntegrity(edit.project).length > 0) return state;
  const slideId = edit.slideId ?? state.slideId;
  const slide = slideOf(edit.project, slideId);
  if (!slide) return state;
  const layers = new Set(slide.layers.map((layer) => layer.id));
  const selection = (edit.selection ?? state.selection).filter((id) => layers.has(id));
  return { ...state, project: edit.project, slideId, sizeGroupId: slide.groupId, selection, dirty: true };
};
