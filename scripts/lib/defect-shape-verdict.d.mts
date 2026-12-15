/** The defect-shape sweep verdict, applied to the two runs the registered table names. */
export declare const DEFECT_SHAPE_VERDICT_VERSION: string;

export declare const DEFECT_SHAPE_VERDICT_TABLE: Readonly<{
  acceptF1: number;
  rejectF1: number;
  baselineF1: number;
  baselinePoolReach: number;
}>;

export declare function defectShapeVerdictOf(input: {
  baselineRecord: any;
  sweepRecord: any;
  baselineGap: any;
  sweepGap: any;
}): any;
