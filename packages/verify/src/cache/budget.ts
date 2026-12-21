// @code-analyzer/verify — a proof run has a spent-time ceiling. Exceeding it is a `timeout`, which is
// a recorded non-proof, never a green check.

/** Classify a run against its ceiling; equal to the ceiling still counts as `ran`. */
export function withinBudget(costMs: number, ceilingMs: number): 'ran' | 'timeout' {
  if (costMs < 0 || ceilingMs < 0) throw new Error('budget values must be non-negative');
  return costMs <= ceilingMs ? 'ran' : 'timeout';
}
