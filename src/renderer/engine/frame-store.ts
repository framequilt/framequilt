type FrameStore<T> = ((key: string, paint: () => T, notKept?: () => void) => T) & { has: (key: string) => boolean; clear: () => void };

/** Keeps painted values by key up to `maxBytes`; the least recently used go first. The store owns what it keeps and hands a value that goes to `discard`. `notKept` is called when the value is too large to keep, so the caller owns it. */
export const createFrameStore = <T>(maxBytes: number, sizeOf: (value: T) => number, discard: (value: T) => void = () => undefined): FrameStore<T> => {
  const kept = new Map<string, T>();
  let bytes = 0;
  const keep = (key: string, paint: () => T, notKept?: () => void): T => {
    const found = kept.get(key);
    const value = found ?? paint();
    if (found !== undefined) kept.delete(key);
    // One value over three quarters of the store, such as a full-size export frame, would push out every preview frame.
    else if (sizeOf(value) > maxBytes * 0.75) {
      notKept?.();
      return value;
    } else bytes += sizeOf(value);
    kept.set(key, value);
    for (const [oldest, old] of kept) {
      if (bytes <= maxBytes) break;
      kept.delete(oldest);
      bytes -= sizeOf(old);
      discard(old);
    }
    return value;
  };
  const clear = (): void => {
    for (const value of kept.values()) discard(value);
    kept.clear();
    bytes = 0;
  };
  return Object.assign(keep, { has: (key: string) => kept.has(key), clear });
};
