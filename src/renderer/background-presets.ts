import type { PanoramaFill } from '../shared/model/types';
import { fold } from '../shared/fold';

type PresetFill = Exclude<PanoramaFill, { type: 'image' }>;

const preset = <Id extends string>(id: Id, fill: PresetFill) => ({ id, name: `background.preset.${id}` as const, fill });

export const backgroundPresets = [
  preset('paper', { type: 'solid', colour: '#F2F3F5' }),
  preset('graphite', { type: 'solid', colour: '#1E2129', grain: 0.1 }),
  preset('tide', { type: 'gradient', kind: 'linear', angle: 180, stops: [{ colour: '#0E4D64', position: 0 }, { colour: '#3FB5A3', position: 1 }] }),
  preset('ember', {
    type: 'gradient',
    kind: 'linear',
    angle: 135,
    grain: 0.06,
    stops: [{ colour: '#3A0F2E', position: 0 }, { colour: '#C2374F', position: 0.55 }, { colour: '#F59E57', position: 1 }],
  }),
  preset('frost', { type: 'gradient', kind: 'linear', angle: 200, stops: [{ colour: '#EEF3FF', position: 0 }, { colour: '#B4C3F2', position: 1 }] }),
  preset('meadow', { type: 'gradient', kind: 'linear', angle: 165, stops: [{ colour: '#E1F4CB', position: 0 }, { colour: '#5BAF86', position: 1 }] }),
  preset('halo', {
    type: 'gradient',
    kind: 'radial',
    x: 0.5,
    y: 0.3,
    radius: 0.9,
    stops: [{ colour: '#FFF4D6', position: 0 }, { colour: '#F0A45C', position: 0.5 }, { colour: '#7A2E3A', position: 1 }],
  }),
  preset('deepField', {
    type: 'gradient',
    kind: 'radial',
    x: 0.5,
    y: 0.55,
    radius: 0.8,
    grain: 0.12,
    stops: [{ colour: '#2E43A0', position: 0 }, { colour: '#0B0F24', position: 1 }],
  }),
  preset('lagoon', {
    type: 'mesh',
    base: '#0F2E3D',
    glows: [
      { colour: '#29C7AC', x: 0.2, y: 0.15, radius: 0.7, opacity: 0.9 },
      { colour: '#6A5AE0', x: 0.85, y: 0.55, radius: 0.6, opacity: 0.8 },
      { colour: '#F2D16B', x: 0.3, y: 0.9, radius: 0.5, opacity: 0.6 },
    ],
  }),
  preset('orchard', {
    type: 'mesh',
    base: '#FFF3E6',
    grain: 0.05,
    glows: [
      { colour: '#FF9F80', x: 0.8, y: 0.15, radius: 0.65, opacity: 0.85 },
      { colour: '#FFD36E', x: 0.15, y: 0.45, radius: 0.55, opacity: 0.8 },
      { colour: '#9ADBC5', x: 0.7, y: 0.9, radius: 0.6, opacity: 0.8 },
    ],
  }),
  preset('nightBloom', {
    type: 'mesh',
    base: '#120B1F',
    grain: 0.1,
    glows: [
      { colour: '#D9468F', x: 0.75, y: 0.25, radius: 0.6, opacity: 0.85 },
      { colour: '#3E6DF2', x: 0.2, y: 0.75, radius: 0.7, opacity: 0.8 },
    ],
  }),
  preset('pinDots', { type: 'pattern', patternId: 'dots', scale: 1, opacity: 0.35, colours: ['#F4F1FF', '#7C6CF0'] }),
  preset('awning', { type: 'pattern', patternId: 'stripes', scale: 1.5, opacity: 0.3, colours: ['#FDE7D3', '#E9785A'] }),
  preset('blueprint', { type: 'pattern', patternId: 'grid', scale: 1, opacity: 0.3, grain: 0.06, colours: ['#163A63', '#9CC4F2'] }),
] as const;

/** `name` is a catalog key. */
export type BackgroundPreset = (typeof backgroundPresets)[number];

/** Presets whose shown name holds the query, ignoring case and accents; all of them for a blank query. */
export const matchPresets = (presets: readonly BackgroundPreset[], query: string, nameOf: (key: BackgroundPreset['name']) => string): BackgroundPreset[] => {
  const needle = fold(query.trim());
  return presets.filter((candidate) => fold(nameOf(candidate.name)).includes(needle));
};
