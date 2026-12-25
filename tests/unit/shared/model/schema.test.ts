import { describe, expect, it } from 'vitest';
import schema from '../../../../src/shared/model/project.schema.json';
import type { Background, Layer, Project, ShapeLayer } from '../../../../src/shared/model/types';

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);
const defs = schema.$defs as Record<string, Node>;

// Unions are closed by their branches, which the walk also visits.
// A key missing from or extra to these objects is a type error, so they track the TypeScript types.
const projectKeys = {
  id: true, name: true, schemaVersion: true, createdAt: true, updatedAt: true, brand: true, themeRef: true,
  locales: true, sizeGroups: true, slides: true, panoramas: true, assets: true, settings: true,
} satisfies Record<keyof Project, true>;
const layerTypes = { text: true, device: true, badge: true, shape: true, element: true, image: true, group: true } satisfies Record<Layer['type'], true>;
const backgroundTypes = { solid: true, gradient: true, mesh: true, image: true, pattern: true, panorama: true } satisfies Record<Background['type'], true>;
const shapeKinds = { rect: true, ellipse: true, line: true, star: true, arrow: true, blob: true, ring: true, burst: true } satisfies Record<ShapeLayer['kind'], true>;

const unionTags = (name: string): string[] =>
  (defs[name]?.oneOf as { $ref: string }[]).map(({ $ref }) => {
    const properties = defs[$ref.replace('#/$defs/', '')]?.properties as Record<string, { const: string } | undefined> | undefined;
    return properties?.type?.const ?? '';
  });

const walk = (node: unknown, path: string, visit: (node: Node, path: string) => void): void => {
  if (Array.isArray(node)) node.forEach((child, index) => { walk(child, `${path}/${String(index)}`, visit); });
  if (!isNode(node)) return;
  visit(node, path);
  for (const [key, child] of Object.entries(node)) walk(child, `${path}/${key}`, visit);
};

describe('project schema', () => {
  it('has the same top-level properties as Project', () => {
    expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(projectKeys).sort());
  });

  it('has the same layer types as Layer', () => {
    expect(unionTags('layer').sort()).toEqual(Object.keys(layerTypes).sort());
  });

  it('has the same background types as Background', () => {
    expect(unionTags('background').sort()).toEqual(Object.keys(backgroundTypes).sort());
  });

  it('has the same shape kinds as ShapeLayer', () => {
    const kind = (defs['shapeLayer']?.properties as Record<string, { enum: string[] }> | undefined)?.['kind'];
    expect([...(kind?.enum ?? [])].sort()).toEqual(Object.keys(shapeKinds).sort());
  });

  it('bounds every string and array and closes every object', () => {
    const gaps: string[] = [];
    walk(schema, '', (node, path) => {
      if (node.type === 'string' && typeof node.maxLength !== 'number') gaps.push(`${path} string without maxLength`);
      if (node.type === 'array' && typeof node.maxItems !== 'number') gaps.push(`${path} array without maxItems`);
      const closed = node.additionalProperties === false || node.unevaluatedProperties === false || isNode(node.additionalProperties) || Array.isArray(node.oneOf);
      if (node.type === 'object' && !closed) gaps.push(`${path} open object`);
      if (isNode(node.additionalProperties) && typeof node.maxProperties !== 'number') gaps.push(`${path} map without maxProperties`);
    });
    expect(gaps).toEqual([]);
  });
});
