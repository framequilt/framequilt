import { createContext, useContext } from 'react';

export const recentColourLimit = 12;
export const recentFontLimit = 6;

/** A new list with `item` first, any earlier copy of it removed, and at most `limit` items. */
export const pushRecent = (list: readonly string[], item: string, limit: number): string[] => [item, ...list.filter((entry) => entry !== item)].slice(0, limit);

/** Colours and fonts picked this session, newest first; they are not part of the project or its undo history. */
export type Recents = { colours: readonly string[]; fonts: readonly string[]; addColour: (colour: string) => void; addFont: (fontId: string) => void };

export const RecentsContext = createContext<Recents | null>(null);

export const useRecents = (): Recents => {
  const recents = useContext(RecentsContext);
  if (!recents) throw new Error('useRecents needs a RecentsContext provider');
  return recents;
};
