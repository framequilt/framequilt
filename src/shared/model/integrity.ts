import type { Background, Project, Slide } from './types';

export type IntegrityProblemKind =
  | 'missing-group'
  | 'missing-child'
  | 'group-cycle'
  | 'missing-asset'
  | 'missing-panorama'
  | 'default-locale'
  | 'duplicate-id'
  | 'missing-default-text';

/** `path` is a JSON Pointer to the offending value. */
export type IntegrityProblem = { kind: IntegrityProblemKind; path: string };

// Tarjan's strongly connected components: one depth-first pass, linear in groups plus child links.
// A group is on a cycle when its component has more than one group or it lists itself.
const groupCycles = (slide: Slide, slidePath: string): IntegrityProblem[] => {
  const children = new Map<string, readonly string[]>();
  for (const layer of slide.layers) if (layer.type === 'group') children.set(layer.id, layer.children);
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cyclic = new Set<string>();
  const visit = (id: string): void => {
    const own = order.size;
    order.set(id, own);
    low.set(id, own);
    stack.push(id);
    onStack.add(id);
    for (const child of children.get(id) ?? []) {
      if (child === id) cyclic.add(id);
      if (!children.has(child)) continue;
      if (!order.has(child)) visit(child);
      if (onStack.has(child)) low.set(id, Math.min(low.get(id) ?? own, low.get(child) ?? own));
    }
    if (low.get(id) !== own) return;
    const component = stack.splice(stack.lastIndexOf(id));
    for (const member of component) onStack.delete(member);
    if (component.length > 1) for (const member of component) cyclic.add(member);
  };
  for (const id of children.keys()) if (!order.has(id)) visit(id);
  return slide.layers.flatMap((layer, index) =>
    layer.type === 'group' && cyclic.has(layer.id) ? [{ kind: 'group-cycle' as const, path: `${slidePath}/layers/${String(index)}` }] : [],
  );
};

/** Never throws: callers run it on projects that passed the schema but may still be inconsistent. Gives the first `limit` problems, and
 * stops soon after it has them. */
export const checkIntegrity = (project: Project, limit = Infinity): IntegrityProblem[] => {
  const problems: IntegrityProblem[] = [];
  const report = (kind: IntegrityProblemKind, path: string): void => {
    problems.push({ kind, path });
  };
  const assetHashes = new Set(project.assets.map((asset) => asset.sha256));
  const panoramaIds = new Set(project.panoramas.map((panorama) => panorama.id));
  const groupIds = new Set(project.sizeGroups.map((group) => group.id));
  const checkAsset = (hash: string | null | undefined, path: string): void => {
    if (typeof hash === 'string' && !assetHashes.has(hash)) report('missing-asset', path);
  };
  const checkBackground = (background: Background, path: string): void => {
    if (background.type === 'image') checkAsset(background.asset, `${path}/asset`);
    if (background.type === 'panorama' && !panoramaIds.has(background.panoramaId)) report('missing-panorama', `${path}/panoramaId`);
  };

  const seen = new Set<string>();
  const unique = (id: string, path: string): void => {
    if (seen.has(id)) report('duplicate-id', path);
    seen.add(id);
  };
  unique(project.id, '/id');
  project.locales.forEach((locale, index) => { unique(`locale:${locale.code}`, `/locales/${String(index)}/code`); });
  project.sizeGroups.forEach((group, index) => { unique(group.id, `/sizeGroups/${String(index)}/id`); });
  project.panoramas.forEach((panorama, index) => { unique(panorama.id, `/panoramas/${String(index)}/id`); });
  project.assets.forEach((asset, index) => { unique(`asset:${asset.sha256}`, `/assets/${String(index)}/sha256`); });

  const defaults = project.locales.filter((locale) => locale.isDefault);
  if (defaults.length !== 1) report('default-locale', '/locales');
  const defaultCode = defaults.length === 1 ? defaults[0]?.code : undefined;

  checkAsset(project.brand?.icon, '/brand/icon');
  project.panoramas.forEach((panorama, index) => { checkBackground(panorama.background, `/panoramas/${String(index)}/background`); });

  project.slides.forEach((slide, slideIndex) => {
    if (problems.length >= limit) return;
    const slidePath = `/slides/${String(slideIndex)}`;
    unique(slide.id, `${slidePath}/id`);
    if (!groupIds.has(slide.groupId)) report('missing-group', `${slidePath}/groupId`);
    checkBackground(slide.background, `${slidePath}/background`);
    const layerIds = new Set(slide.layers.map((layer) => layer.id));
    slide.layers.forEach((layer, layerIndex) => {
      if (problems.length >= limit) return;
      const path = `${slidePath}/layers/${String(layerIndex)}`;
      unique(layer.id, `${path}/id`);
      if (layer.type === 'device') checkAsset(layer.screenshotAsset, `${path}/screenshotAsset`);
      if (layer.type === 'image') checkAsset(layer.asset, `${path}/asset`);
      const texts = layer.type === 'text' ? { content: layer.content } : layer.type === 'badge' ? { label: layer.label, value: layer.value } : {};
      for (const [field, text] of Object.entries(texts)) {
        if (defaultCode !== undefined && !Object.hasOwn(text, defaultCode)) report('missing-default-text', `${path}/${field}`);
      }
      if (layer.type === 'group') {
        layer.children.forEach((child, childIndex) => {
          if (!layerIds.has(child)) report('missing-child', `${path}/children/${String(childIndex)}`);
        });
      }
    });
    if (problems.length < limit) problems.push(...groupCycles(slide, slidePath));
  });
  return problems.slice(0, limit);
};
