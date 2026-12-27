/** `apply` makes a new picture and leaves the one it gets as it is; the same key always stands for the same change. */
export type Recolour<B> = { key: string; apply: (picture: B) => B };
