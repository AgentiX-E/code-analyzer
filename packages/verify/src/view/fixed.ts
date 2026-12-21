// @code-analyzer/verify — `--fixed` reports what a repair changed between two already-gated
// deliveries: the before/after verdict kinds, the confirmed defect count and whether defects were
// resolved or newly introduced.

export interface FixedInput {
  readonly verdict: {
    readonly kind: string;
    readonly violations?: readonly unknown[];
  };
}

export interface FixedReport {
  readonly beforeKind: string;
  readonly afterKind: string;
  readonly beforeDefects: number;
  readonly afterDefects: number;
  readonly delta: number;
  readonly resolved: boolean;
  readonly introduced: boolean;
}

function defectsOf(input: FixedInput): number {
  return input.verdict.kind === 'confirmed-finding' ? (input.verdict.violations?.length ?? 0) : 0;
}

/** Compare two gated deliveries; it never recomputes either verdict. */
export function fixed(before: FixedInput, after: FixedInput): FixedReport {
  const beforeDefects = defectsOf(before);
  const afterDefects = defectsOf(after);
  return {
    beforeKind: before.verdict.kind,
    afterKind: after.verdict.kind,
    beforeDefects,
    afterDefects,
    delta: afterDefects - beforeDefects,
    resolved: beforeDefects > 0 && afterDefects === 0,
    introduced: beforeDefects === 0 && afterDefects > 0,
  };
}
