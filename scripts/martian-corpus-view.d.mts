export interface CorpusRow {
  pr: string;
  chars: number;
}

export interface CorpusProfile {
  rows: number;
  chars: number;
  clip: number;
  rowsOverClip: number;
  charsClipped: number;
  clippedFraction: number;
  medianChars: number;
  maxChars: number;
}

export function profile(rows: readonly { chars: number }[], clip: number): CorpusProfile;

export function recordOf(input: {
  corpus: unknown;
  clip: number;
  rows: readonly CorpusRow[];
  measuredAt: string;
}): CorpusProfile & { schema: string; measuredAt: string; corpus: unknown; entries: CorpusRow[] };

export function audit(record: Record<string, unknown>): CorpusProfile;
