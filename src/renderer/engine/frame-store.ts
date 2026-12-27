/** Keeps painted values by key up to `maxBytes`; the least recently used go first. `notKept` is called when the value is too large to keep, so the caller owns it. */
export const createFrameStore = <T>(maxBytes: number, sizeOf: (value: T) => number): ((key: string, paint: () => T, notKept?: () => void) => T) => {
  const kept = new Map<string, T>();
  let bytes = 0;
  return (key, paint, notKept) => {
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
    }
    return value;
  };
};
