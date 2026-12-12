// @code-analyzer — The page's exported renderer, so a test draws what the gate draws

import type { TextSelectorArtifact } from './lib/text-selector.mjs';

export declare function page(reading: TextSelectorArtifact): string;

export declare function main(
  tokens: string[],
  io?: { log: (line: string) => void; error: (line: string) => void },
): number;

export declare const SOURCE: string;
export declare const TARGET: string;
