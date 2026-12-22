// @code-analyzer — The readback's exported shapes, so a committed row is checked where it is read

/** One arm's rate card, or a file-level reading that carries its own counters beside the three rates. */
export interface SameLlmRates {
  emitted?: number;
  truePositives?: number;
  falsePositives?: number;
  falseNegatives?: number;
  findings?: number;
  goldens?: number;
  precision: number;
  recall: number;
  f1: number;
  [key: string]: unknown;
}

/** A paired delta on the three rates, rounded to four decimals. */
export interface SameLlmDelta {
  precision: number;
  recall: number;
  f1: number;
}

/** The reduced view of one paid artifact: slice, both arms under both instruments, pairing, deltas and spend. */
export interface SameLlmRow {
  version: number;
  measuredAt: string;
  run: string;
  corpus: string | null;
  slice: unknown;
  pullRequestsReviewed: number | null;
  goldens: number | null;
  judge: { model: string | null; endpoint: string | null; prompt: string | null };
  instruments: {
    pairwise: string | null;
    fileLevel: string | null;
    fileSemanticJudge: boolean;
  };
  sameModel: {
    reviewer: string;
    competitor: string;
    judge: string;
    competitorEndpoint: string | null;
  };
  arms: {
    ours: {
      pairwise: SameLlmRates;
      fullEmission: Record<string, unknown> | null;
      corpusArithmetic: SameLlmRates | null;
      fileLevel: SameLlmRates | null;
    };
    competitor: {
      pairwise: SameLlmRates;
      corpusArithmetic: SameLlmRates | null;
      fileLevel: SameLlmRates | null;
      pairing: Record<string, unknown>;
    };
  };
  paired: {
    fileLevelDelta: SameLlmDelta | null;
    fileLevelCompetitorDelta: SameLlmDelta | null;
    degenerateReason: string | null;
    pairedCorpus: Record<string, unknown> | null;
    mcnemar: Record<string, unknown> | null;
  };
  spend: Record<string, unknown> | null;
  whatThisIsNot: string[];
}

export declare function sameLlmRowOf(artifact: unknown, options?: { runUrl?: string }): SameLlmRow;

export declare function assertSameLlmRow(row: SameLlmRow): boolean;
