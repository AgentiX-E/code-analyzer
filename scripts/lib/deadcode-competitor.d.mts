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

/** A finding parsed out of PMD's text report, in PMD's own path coordinates. */
export interface PmdFinding {
  readonly file: string;
  readonly line: number;
  readonly name: string;
}

/** The method name inside a PMD `UnusedPrivateMethod` message, before its signature. */
export function pmdFindingName(message: string): string | undefined;

/** Parse `pmd check -f text` output into findings for the `UnusedPrivateMethod` rule. */
export function parsePmdFindings(output: string): PmdFinding[];

/** The `x.y.z` version out of PMD's banner, or the empty string when the banner does not name one. */
export function pmdVersion(banner: string): string;

/** A finding parsed out of detekt's plain-text report. */
export interface DetektFinding {
  readonly file: string;
  readonly line: number;
  readonly name: string;
}

/** Parse detekt's text report into findings for the `UnusedPrivateMember` rule. */
export function parseDetektFindings(output: string): DetektFinding[];

/** The `x.y.z` version out of detekt's `--version` output, or the empty string when absent. */
export function detektVersion(banner: string): string;

export interface CodeNarcFinding {
  file: string;
  line: number;
  name: string;
}

/** Parse CodeNarc's text report into `UnusedPrivateMethod` findings. */
export function parseCodeNarcFindings(output: string): CodeNarcFinding[];

/** CodeNarc's version out of its banner/report footer. */
export function codeNarcVersion(banner: string): string;

/** A SwiftLint finding location, before the declaration name is read from the source line. */
export interface SwiftLintLocation {
  readonly file: string;
  readonly line: number;
  readonly character: number;
}

/** Parse SwiftLint's `analyze --reporter json` output into locations for `unused_declaration`. */
export function parseSwiftLintFindings(output: string): SwiftLintLocation[];

/** The identifier or operator declared at the column SwiftLint points at. */
export function swiftLintDeclarationName(sourceLine: string, character: number): string | undefined;

/** SwiftLint's version out of its `version` output, or the empty string when absent. */
export function swiftLintVersion(banner: string): string;

/** The compiler log SwiftLint reads for `repoName`, from the keyed env var, the unkeyed one, or `fallback`. */
export function swiftBuildLog(
  repoName: string,
  env?: Record<string, string | undefined>,
  fallback?: string,
): string;
