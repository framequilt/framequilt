import type { Id } from '../shared/model/types';

/** The slot, from 0 before the first box to the box count after the last, that a drop at `x` falls in. */
export const dropSlot = (x: number, boxes: readonly { x: number; width: number }[]): number => boxes.filter((box) => box.x + box.width / 2 < x).length;

/**
 * The project's slide order after the `moving` slides of one size group move together, in their current order, to `slot` of
 * that group's order. Slides of other size groups keep their places.
 */
export const reorderedSlides = (all: readonly Id[], group: readonly Id[], moving: readonly Id[], slot: number): Id[] => {
  const picked = group.filter((id) => moving.includes(id));
  const kept = group.filter((id) => !moving.includes(id));
  const at = slot - group.slice(0, slot).filter((id) => moving.includes(id)).length;
  const order = [...kept.slice(0, at), ...picked, ...kept.slice(at)];
  let next = 0;
  return all.map((id) => (group.includes(id) ? (order[next++] ?? id) : id));
};

/** The first name `format` gives for copy 1, 2, 3 and so on of `name` that is not in `taken`, shortening `name` to keep it within `max` characters. */
export const copyName = (name: string, taken: readonly string[], format: (name: string, number: number) => string, max: number): string => {
  for (let number = 1; ; number += 1) {
    const candidate = format(name.slice(0, Math.max(0, max - format('', number).length)), number);
    if (!taken.includes(candidate)) return candidate;
  }
};
