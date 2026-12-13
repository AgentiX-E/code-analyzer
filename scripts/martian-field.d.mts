/**
 * The Martian board's declarations: the three pure functions that decide what the record may say, so a test can check the
 * refusals without an artifact and without spending anything on a model.
 */
export declare function metricsOf(
  tp: number,
  fp: number,
  fn: number,
): { precision: number; recall: number; f1: number; f05: number; f2: number };

export declare function engineOf(
  harness: unknown,
  constructorLine: string | null,
): { remarks: 'on' | 'off'; source: 'recorded' | 'script-default' };

export declare function recordOf(input: {
  comparison: any;
  candidates: any;
  commit: string | null;
  run: { id: string | null; artifact: string | null };
  configuration: { remarks: 'on' | 'off'; source: 'recorded' | 'script-default' };
}): any;
