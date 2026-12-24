import registry from '../sizes.json';

/** Dimensions and insets are in output pixels. */
export type SizeSpec = {
  id: string;
  label: string;
  width: number;
  height: number;
  store: 'apple' | 'google';
  kind: 'phone' | 'tablet' | 'foldable' | 'graphic';
  orientation: 'portrait' | 'landscape';
  safeArea: { top: number; right: number; bottom: number; left: number };
};

export const sizes = registry as readonly SizeSpec[];

export const getSize = (id: string): SizeSpec | undefined => sizes.find((size) => size.id === id);
