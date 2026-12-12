/** The rule the verdict is computed from, written before the numbers are read. */
export interface GateRule {
  readonly name: string;
  readonly f1Floor: number;
  readonly architectureShareCeiling: number;
  readonly minimumPrecisionGain: number;
}

/** One record under one rule, with the population the rule removes described rather than counted. */
export interface GateRecord {
  readonly name: string;
  readonly runId: string;
  readonly budget: number | null;
  readonly rows: number;
  readonly goldens: number;
  readonly base: {
    readonly emitted: number;
    readonly truePositives: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
  };
  readonly gated: {
    readonly emitted: number;
    readonly truePositives: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
  };
  readonly delta: { readonly precision: number; readonly recall: number; readonly f1: number };
  readonly perRow: { better: number; worse: number; unchanged: number; p: number };
  readonly removed: {
    readonly comments: number;
    readonly claimants: number;
    readonly creditsLost: number;
    readonly creditRate: number;
    readonly wilson: { readonly low: number; readonly high: number };
    readonly breakEven: number;
    readonly byLane: readonly { readonly name: string; readonly count: number }[];
    readonly bySeverity: readonly { readonly name: string; readonly count: number }[];
    readonly architectureShare: number;
  };
}

export interface GateReading {
  readonly version: string;
  readonly rule: GateRule;
  readonly records: readonly GateRecord[];
  readonly pooled: { readonly better: number; readonly worse: number; readonly p: number };
  readonly decision: {
    readonly shippable: boolean;
    readonly conditions: readonly {
      readonly name: string;
      readonly passes: boolean;
      readonly value: readonly number[];
    }[];
    readonly because: readonly string[];
  };
}

export declare const POOL_PATH: string;
export declare const BASELINE_PATH: string;
export declare const REPLICATIONS: readonly string[];
export declare const READING_VERSION: string;
export declare const GATE_RULE: GateRule;

export declare function grounded(finding: unknown): boolean;

export declare function gatedFindings(
  findings: readonly unknown[],
  steps: readonly unknown[],
  options?: { order?: 'budget-then-gate' | 'gate-then-budget' },
): { readonly findings: readonly unknown[]; readonly order: string };

export declare function gateOn(
  record: unknown,
  rule: GateRule,
): {
  readonly base: GateRecord['base'];
  readonly gated: GateRecord['gated'];
  readonly removed: readonly unknown[];
  readonly delta: GateRecord['delta'];
  readonly rule: GateRule;
};

export declare function groundedGate(input: {
  pool: unknown;
  baseline: unknown;
  replications: readonly unknown[];
  rule?: GateRule;
}): GateReading;

export declare function assertGroundedGate(reading: GateReading): string;
