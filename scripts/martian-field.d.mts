/**
 * The Martian board's declarations: the three pure functions that decide what the record may say, so a test can check the
 * refusals without an artifact and without spending anything on a model.
 */
export declare function metricsOf(
  tp: number,
  fp: number,
  fn: number,
): { precision: number; recall: number; f1: number; f05: number; f2: number };

/**
 * Which entry point a harness script called, read from its source rather than assumed.
 *
 * A script that calls both is refused rather than guessed at, and a script that calls neither is refused as unattributable.
 */
export declare function entryPointOf(source: string): 'pull-request' | 'file';

/**
 * **The engine a row was produced by**, as far as the run recorded it.
 *
 * `scope` and `shown` are present only when the run wrote them or, for `scope`, when the script that bought the run can be
 * read - a run that predates the field has no entry point and the record says nothing rather than defaulting one.
 */
export declare function engineOf(
  harness: unknown,
  constructorLine: string | null,
  scriptSource?: string | null,
): {
  remarks: 'on' | 'off';
  source: 'recorded' | 'script-default';
  breadth?: 'lane' | 'shared';
  laneSet?: string;
  defectShapes?: 'on' | 'off';
  contextProjection?: 'on' | 'off';
  cachePrefix?: 'on' | 'off';
  emission?: 'shipped' | 'defects';
  emissionBudget?: number;
  scope?: 'pull-request' | 'file';
  shown?: { chars: number; of: number };
  ranking?: string;
};

/**
 * Which comparison table carries the published point for this run: a pre-cap artifact packages the stale committed
 * `field-comparison.json` beside the fresh pool table, so the harness's own `preCap` record decides, and a pre-cap run
 * without the pool table refuses rather than reading the previous round's file.
 */
export declare function comparisonNameOf(
  harness: unknown,
  hasPoolComparison: boolean,
  precapJudged?: 'on' | 'off',
): string;

export declare function recordOf(input: {
  comparison: any;
  candidates: any;
  commit: string | null;
  run: { id: string | null; artifact: string | null };
  configuration: {
    remarks: 'on' | 'off';
    source: 'recorded' | 'script-default';
    breadth?: 'lane' | 'shared';
    laneSet?: string;
    defectShapes?: 'on' | 'off';
    contextProjection?: 'on' | 'off';
    cachePrefix?: 'on' | 'off';
    emission?: 'shipped' | 'defects';
    emissionBudget?: number;
    preCapJudged?: 'on' | 'off';
    scope?: 'pull-request' | 'file';
    shown?: { chars: number; of: number };
    ranking?: string;
  };
}): any;
