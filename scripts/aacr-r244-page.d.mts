// @code-analyzer — The page's one exported function, so a test renders what the gate renders

/** The artifact shape the page reads - `benchmarks/aacr-volume-curve.json`, narrowed to the fields it draws. */
export interface CurveArtifact {
  posted: number;
  goldens: number;
  reachable: number;
  filter: { comments: number; f1: number };
  points: Array<{
    volume: number;
    emitted: number;
    tp: number;
    precision: number;
    recall: number;
    f1: number;
    ceiling: number;
    headroom: number;
    shortfall: number;
  }>;
}

export declare function page(curve: CurveArtifact): string;

export declare function main(
  tokens: string[],
  io?: { log: (line: string) => void; error: (line: string) => void },
): number;

export declare const SOURCE: string;
export declare const TARGET: string;
