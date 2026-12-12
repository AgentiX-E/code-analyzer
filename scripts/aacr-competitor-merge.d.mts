// @code-analyzer — The command's exported functions, so the merge is checked where it is called

import type { CompetitorBaseline } from '../.github/scripts/lib/competitor-baseline.mjs';

/** The pull request keys of a selection file, in one of the three shapes this repository publishes. */
export declare function selectionOf(parsed: unknown): string[];

export interface MergeArguments {
  base: string;
  additions: Array<{ path: string; run: string | null }>;
  selection: string;
  runDate?: string | null;
}

export declare function mergeFromArguments(options: MergeArguments): {
  merged: CompetitorBaseline;
  rows: { base: number; selection: number };
};

/** `null` when the command was asked for usage or refused a merge. */
export declare function main(argv: string[]): CompetitorBaseline | null;
