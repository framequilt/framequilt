import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIntegrity } from '../../../../src/shared/model/integrity';
import type { GroupLayer, Project, TextLayer } from '../../../../src/shared/model/types';

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('fixture is missing an expected entry');
  return value;
};

const full = (): Project =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../../../fixtures/projects/v1/full.json'), 'utf8')) as Project;

const layerOf = <T extends Project['slides'][number]['layers'][number]['type']>(project: Project, slide: number, type: T) => {
  const layer = project.slides[slide]?.layers.find((candidate) => candidate.type === type);
  if (!layer) throw new Error(`fixture has no ${type} layer on slide ${String(slide)}`);
  return layer as Extract<Project['slides'][number]['layers'][number], { type: T }>;
};

describe('checkIntegrity', () => {
  it('finds nothing wrong in a sound project', () => {
    expect(checkIntegrity(full())).toEqual([]);
  });

  it('reports a slide whose group does not exist', () => {
    const project = full();
    must(project.slides.at(-1)).groupId = '00000000-0000-4000-8000-000000000001';
    expect(checkIntegrity(project)).toEqual([{ kind: 'missing-group', path: '/slides/7/groupId' }]);
  });

  it('reports a group child that is not in the slide', () => {
    const project = full();
    const group: GroupLayer = layerOf(project, 3, 'group');
    group.children.push(must(must(project.slides[0]).layers[0]).id);
    expect(checkIntegrity(project)).toEqual([{ kind: 'missing-child', path: `/slides/3/layers/${String(must(project.slides[3]).layers.indexOf(group))}/children/3` }]);
  });

  it('reports every group in a cycle of groups', () => {
    const project = full();
    const slide = must(project.slides[3]);
    const outer = layerOf(project, 3, 'group');
    const inner: GroupLayer = { ...outer, id: '00000000-0000-4000-8000-000000000002', name: 'Inner', children: [outer.id] };
    outer.children.push(inner.id);
    slide.layers.push(inner);
    expect(checkIntegrity(project)).toEqual(
      [outer, inner].map((group) => ({ kind: 'group-cycle', path: `/slides/3/layers/${String(slide.layers.indexOf(group))}` })),
    );
  });

  it('reports a group that contains itself', () => {
    const project = full();
    const group = layerOf(project, 3, 'group');
    group.children.push(group.id);
    expect(checkIntegrity(project)).toEqual([{ kind: 'group-cycle', path: `/slides/3/layers/${String(must(project.slides[3]).layers.indexOf(group))}` }]);
  });

  it.each([
    ['a device screenshot', (project: Project) => { layerOf(project, 0, 'device').screenshotAsset = 'f'.repeat(64); }, '/slides/0/layers/1/screenshotAsset'],
    ['an image layer', (project: Project) => { layerOf(project, 4, 'image').asset = 'f'.repeat(64); }, '/slides/4/layers/0/asset'],
    ['an image background', (project: Project) => { project.assets = project.assets.filter((asset) => asset.sha256 !== '4'.repeat(64)); }, '/slides/6/background/asset'],
    ['the brand icon', (project: Project) => { must(project.brand).icon = 'f'.repeat(64); }, '/brand/icon'],
    ['a panorama image', (project: Project) => {
      must(project.panoramas[0]).background = { type: 'image', asset: 'f'.repeat(64), blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 };
    }, '/panoramas/0/background/asset'],
  ])('reports a missing asset used by %s', (_name, breakIt, path) => {
    const project = full();
    breakIt(project);
    expect(checkIntegrity(project)).toEqual([{ kind: 'missing-asset', path }]);
  });

  it('reports a panorama that does not exist', () => {
    const project = full();
    project.panoramas = [];
    expect(checkIntegrity(project)).toEqual([0, 1, 2].map((slide) => ({ kind: 'missing-panorama', path: `/slides/${String(slide)}/background/panoramaId` })));
  });

  it('reports a project with no default locale', () => {
    const project = full();
    must(project.locales[0]).isDefault = false;
    expect(checkIntegrity(project)).toEqual([{ kind: 'default-locale', path: '/locales' }]);
  });

  it('reports a project with two default locales', () => {
    const project = full();
    must(project.locales[1]).isDefault = true;
    expect(checkIntegrity(project)).toEqual([{ kind: 'default-locale', path: '/locales' }]);
  });

  it.each([
    ['a layer id', (project: Project) => { must(must(project.slides[1]).layers[0]).id = must(must(project.slides[0]).layers[0]).id; }, '/slides/1/layers/0/id'],
    ['a slide id', (project: Project) => { must(project.slides[1]).id = must(project.slides[0]).id; }, '/slides/1/id'],
    ['an asset hash', (project: Project) => { must(project.assets[1]).sha256 = must(project.assets[0]).sha256; }, '/assets/1/sha256'],
    ['a locale code', (project: Project) => { must(project.locales[2]).code = 'ar'; }, '/locales/2/code'],
  ])('reports a duplicate %s', (_name, breakIt, path) => {
    const project = full();
    breakIt(project);
    expect(checkIntegrity(project)).toContainEqual({ kind: 'duplicate-id', path });
  });

  it('reports a text layer with no default-locale text', () => {
    const project = full();
    const text: TextLayer = layerOf(project, 2, 'text');
    delete text.content.en;
    expect(checkIntegrity(project)).toEqual([{ kind: 'missing-default-text', path: '/slides/2/layers/0/content' }]);
  });

  it.each(['label', 'value'] as const)('reports a badge with no default-locale %s', (field) => {
    const project = full();
    delete layerOf(project, 2, 'badge')[field].en;
    expect(checkIntegrity(project)).toEqual([{ kind: 'missing-default-text', path: `/slides/2/layers/1/${field}` }]);
  });

  it('checks the largest allowed slides of densely linked groups in linear work', () => {
    const project = full();
    const template = layerOf(project, 3, 'group');
    const groupsPerSlide = 500;
    const fanOut = 10;
    let links = 0;
    let reads = 0;
    // Each group links to the next ten and the last links back to the first, so every group is on one long cycle.
    project.slides = Array.from({ length: 200 }, (_, slideIndex) => {
      const id = (index: number) => `group-${String(slideIndex)}-${String(index)}`;
      const layers = Array.from({ length: groupsPerSlide }, (_unused, index): GroupLayer => {
        const children = index === groupsPerSlide - 1 ? [id(0)] : Array.from({ length: Math.min(fanOut, groupsPerSlide - 1 - index) }, (_c, step) => id(index + 1 + step));
        links += children.length;
        const counted = new Proxy(children, {
          get: (target, key, receiver) => {
            if (typeof key === 'string' && /^\d+$/.test(key) && ++reads > budget()) throw new Error('integrity check went over its work budget');
            return Reflect.get(target, key, receiver) as unknown;
          },
        });
        return { ...template, id: id(index), children: counted };
      });
      return { ...must(project.slides[3]), id: `slide-${String(slideIndex)}`, background: { type: 'solid', colour: '#000000' }, layers };
    });
    const budget = () => 4 * (200 * groupsPerSlide + links);
    const problems = checkIntegrity(project);
    expect(problems).toHaveLength(200 * groupsPerSlide);
    expect(problems.every((problem) => problem.kind === 'group-cycle')).toBe(true);
    expect(reads).toBeLessThanOrEqual(budget());
  });

  it('stops at the number of problems that the caller wants', () => {
    const project = full();
    const group = layerOf(project, 3, 'group');
    let reads = 0;
    const children = new Proxy(Array.from({ length: 500 }, () => 'nobody'), {
      get: (target, key, receiver) => {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    must(project.slides[3]).layers = Array.from({ length: 500 }, (_, index) => ({ ...group, id: `group-${String(index)}`, children }));
    const first = checkIntegrity(project, 20);
    expect(reads).toBeLessThanOrEqual(1000);
    expect(first).toEqual(checkIntegrity(project).slice(0, 20));
    expect(first).toHaveLength(20);
  });

  it('does not throw on a cyclic group in a project with other faults', () => {
    const project = full();
    project.locales = [];
    layerOf(project, 3, 'group').children.push(layerOf(project, 3, 'group').id);
    expect(() => checkIntegrity(project)).not.toThrow();
  });
});
