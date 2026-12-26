/**
 * The declaration for `deadcode-competitor.mjs`.
 */

/** A `tsconfig.json` path for `ts-prune`, plus the temporary file the caller must remove when one was written. */
export interface CompetitorConfig {
  readonly configFile: string;
  readonly temporary: string | undefined;
}

/** A checkout without a root `tsconfig.json` gets a temporary config covering the measured package's sources. */
export function competitorConfig(
  repoPath: string,
  pkg: string,
  language: 'python' | 'typescript' | 'javascript',
): CompetitorConfig;

/** Throws when `run` recorded an exit code outside `allowedExitCodes` (vulture's 3 means findings). */
export function assertCompetitorRan(
  name: string,
  raw: string,
  allowedExitCodes?: readonly number[],
): void;
