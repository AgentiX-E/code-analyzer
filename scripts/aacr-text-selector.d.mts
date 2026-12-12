// @code-analyzer — The command's exported artifact, so the committed shape is checked where it is built

import type { FindingRow } from './lib/pool-union.mjs';
import type { TextSelectorArtifact } from './lib/text-selector.mjs';

export type { TextSelectorArtifact, TextSelectorPoint } from './lib/text-selector.mjs';

export declare function artifact(
  pool: { rankedFindings?: FindingRow[]; goldensByPull?: Record<string, number> },
  volumes?: number[],
): TextSelectorArtifact;

export declare function main(
  tokens: string[],
  io?: { log: (line: string) => void; error: (line: string) => void },
): number;
