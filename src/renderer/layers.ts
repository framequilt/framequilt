import type { Project, ShapeLayer, TextLayer } from '../shared/model/types';
import { rangeValue } from '../shared/ranges';

type Design = { width: number; height: number };

const base = { rotation: 0, opacity: 1, locked: false, hidden: false };

// The id is replaced by the addLayer command; this one only satisfies the type.
const placeholderId = '00000000-0000-4000-8000-000000000000';

export const newTextLayer = (project: Project, design: Design, name: string, text: string): TextLayer => {
  const locale = project.locales.find((candidate) => candidate.isDefault) ?? project.locales[0];
  const w = Math.round(design.width * 0.8);
  const h = Math.round(design.height * 0.16);
  return {
    ...base,
    id: placeholderId,
    name,
    type: 'text',
    x: Math.round((design.width - w) / 2),
    y: Math.round((design.height - h) / 2),
    w,
    h,
    content: { [locale?.code ?? 'en']: text },
    fontId: 'inter',
    weight: 700,
    size: rangeValue(Math.round(design.width * 0.09), 'textSize'),
    lineHeight: 1.15,
    letterSpacing: -0.01,
    align: 'center',
    colours: { base: '#16181D', highlight: '#3D5AFE', accent: '#E8590C' },
    autoFit: true,
  };
};

export const newShapeLayer = (design: Design, kind: 'rect' | 'ellipse', name: string): ShapeLayer => {
  const side = Math.round(Math.min(design.width, design.height) * 0.4);
  return {
    ...base,
    id: placeholderId,
    name,
    type: 'shape',
    kind,
    x: Math.round((design.width - side) / 2),
    y: Math.round((design.height - side) / 2),
    w: side,
    h: side,
    fill: kind === 'rect' ? '#3D5AFE' : '#E8590C',
  };
};
