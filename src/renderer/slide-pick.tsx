import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Id } from '../shared/model/types';

type SlidePick = readonly [picked: Id[], setPicked: (ids: Id[]) => void];

const SlidePickContext = createContext<SlidePick | null>(null);

/** Holds the slides picked in the strip, so the strip and the side panel act on the same slides. */
export const SlidePickProvider = ({ children }: { children: ReactNode }) => {
  const [picked, setPicked] = useState<Id[]>([]);
  return <SlidePickContext value={[picked, setPicked]}>{children}</SlidePickContext>;
};

export const useSlidePick = (): SlidePick => {
  const pick = useContext(SlidePickContext);
  if (!pick) throw new Error('useSlidePick needs a SlidePickProvider');
  return pick;
};

/** The slides acted on together, in strip order; the current slide is always one of them. */
export const chosenSlides = (order: readonly Id[], picked: readonly Id[], current: Id): Id[] =>
  picked.includes(current) ? order.filter((id) => picked.includes(id)) : [current];
