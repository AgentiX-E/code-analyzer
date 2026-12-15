export declare const CONTEXT_PROJECTION_VERDICT_VERSION: string;

export declare const CONTEXT_PROJECTION_VERDICT_TABLE: {
  acceptF1: number;
  rejectF1: number;
  baselineF1: number;
  baselineCandidates: number;
  baselineTruePositives: number;
};

export declare function contextProjectionVerdictOf(input: {
  baselineRecord: any;
  armRecord: any;
  harnessRecord: any;
}): any;
