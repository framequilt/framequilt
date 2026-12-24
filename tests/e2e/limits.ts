// CI runners share cores, draw without a GPU and refresh at 60 Hz, so timing and memory budgets get headroom there only.
const relaxed = (process.env['CI'] ?? '') !== '';

// Ratios are lower bounds, so CI halves them; a frame count drops to zero because a loaded runner may draw no frame in a short window.
const ciFactors = { time: 3, memory: 1.5, ratio: 0.5, frames: 0 } as const;

/** The strict limit on a developer machine; on CI, the strict limit times the factor for its kind. */
export const perfLimit = (strict: number, kind: keyof typeof ciFactors): number => (relaxed ? strict * ciFactors[kind] : strict);
