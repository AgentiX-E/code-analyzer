/** A point of a record, as the operating point scores it. */
export interface DispatchPoint {
  readonly budget: number;
  readonly emitted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** The step this instrument prices, once as a cut and once as a dispatch. */
export interface PricedStep {
  readonly comments: number;
  readonly credited: number;
  readonly marginalPrecision: number;
  readonly breakEven: number;
}

export interface DispatchReading {
  readonly version: string;
  readonly rows: { readonly pullRequests: number; readonly goldens: number };
  readonly judge: { readonly left: unknown; readonly right: unknown };
  readonly arms: Readonly<
    Record<'cutTwelve' | 'cutTwenty' | 'dispatchTwelve' | 'dispatchTwenty', DispatchPoint>
  >;
  readonly step: {
    readonly from: number;
    readonly to: number;
    readonly cut: PricedStep & { readonly delta: number };
    readonly dispatch: PricedStep & { readonly delta: number };
    readonly overprediction: number;
  };
  readonly perRow: Readonly<
    Record<'cut' | 'dispatch', { better: number; worse: number; unchanged: number; p: number }>
  >;
  readonly pooledProjection: { readonly rowSet: number; readonly delta: number } | null;
  readonly rule: {
    readonly version: number;
    readonly minimumDelta: number;
    readonly measured: number;
    readonly admissible: boolean;
    readonly shortfall: number;
  };
}

export declare const ARMS: Readonly<{ twelve: string; twenty: string }>;
export declare const OPERATING_POINT_PATH: string;
export declare const RULE_PATH: string;
export declare const READING_VERSION: string;
export declare const STEP: Readonly<{ from: number; to: number }>;

export declare function dispatchCheck(input: {
  twelve: unknown;
  twenty: unknown;
  operatingPoint: unknown;
  rule: unknown;
}): DispatchReading;

export declare function assertDispatchCheck(reading: DispatchReading): string;
