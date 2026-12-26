// CI runners share cores, draw without a GPU and refresh at 60 Hz, so timing and memory budgets get headroom there only.
const relaxed = (process.env['CI'] ?? '') !== '';

// Ratios are lower bounds, so CI halves them; a frame count drops to zero because a loaded runner may draw no frame in a short window.
const ciFactors = { time: 3, memory: 1.5, ratio: 0.5, frames: 0 } as const;

/** The strict limit on a developer machine; on CI, the strict limit times the factor for its kind. */
export const perfLimit = (strict: number, kind: keyof typeof ciFactors): number => (relaxed ? strict * ciFactors[kind] : strict);

/**
 * On CI, load from outside only adds to a sample of deterministic work, so a sample over the limit is measured again at most twice
 * and the lowest counts. A developer machine keeps the single sample, which also catches a cost that comes only now and then.
 */
export const lowestSample = async (first: number, limit: number, again: () => Promise<number>): Promise<number> => {
  let lowest = first;
  for (let repeat = 0; relaxed && repeat < 2 && lowest >= limit; repeat += 1) lowest = Math.min(lowest, await again());
  return lowest;
};
