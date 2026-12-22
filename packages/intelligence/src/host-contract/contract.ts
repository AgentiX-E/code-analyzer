// @code-analyzer/intelligence — the boundary a host integrates against
//
// **A host is not a plugin.** A host (a CI service, a review bot, an issue tracker, a telemetry backend) wants three
// generic jobs — review a pull request, localize a fault, index a repository — and it must not have to read
// code-analyzer's internals, nor may code-analyzer import anything about the host's database or workflow. This module is
// the published shape of those three jobs, plus the handshake that tells a host whether it is talking to a working
// installation, a checkout whose packages were never built, or no checkout at all.
//
// **Every field here is a promise.** The shape is versioned (`HOST_CONTRACT_VERSION`), mirrored by
// `contracts/code-intelligence/1.0.0/schema.json` and `contracts/code-intelligence/1.0.0/contract.d.ts`, and validated in
// CI. A change that adds, removes or renames a field is a new version, not an edit to this one.
//
// **`degraded` is always present and never inferred from silence.** A result computed without a usable installation, or
// by the deterministic reference provider, says so on the result itself; a host that only ever looked at a missing field
// would treat a stub as an answer.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The contract's major.minor.patch. Any change to the field list is a new version. */
export const HOST_CONTRACT_VERSION = '1.0.0';

/** Who produced a result: the analyzer engine, or the contract's deterministic reference provider. */
export type HostProviderName = 'code-analyzer' | 'reference';

/** The upstream identity stamped on an engine result. Tested against `packages/intelligence/package.json`. */
export const HOST_ENGINE_UPSTREAM = 'code-analyzer@0.1.0';

/** The upstream identity stamped on a reference-fixture result. */
export const HOST_REFERENCE_UPSTREAM = 'reference-fixtures';

/**
 * The packages an installation must contain. A host that points `CODE_ANALYZER_ROOT` at a partial checkout gets
 * `E_CODE_ANALYZER_PACKAGES_MISSING` rather than an import error halfway through a job.
 */
export const HOST_REQUIRED_PACKAGES = [
  'core',
  'analyzer',
  'intelligence',
  'mcp',
  'server',
] as const;

export type HostPackageName = (typeof HOST_REQUIRED_PACKAGES)[number];

/** Stable detection codes. Their meanings are the manifest in `docs/HOST-CONTRACT.md`. */
export type HostDetectionCode =
  'E_CODE_ANALYZER_ROOT_UNSET' | 'E_CODE_ANALYZER_PACKAGES_MISSING' | 'E_CODE_ANALYZER_NOT_BUILT';

/** The only error class a host contract request throws for a malformed request. */
export type HostInputErrorCode = 'E_CODE_ANALYZER_INPUT';

/** The stable detection codes, exported as constants so a host never writes the string itself. */
export const HOST_DETECTION_CODES = {
  rootUnset: 'E_CODE_ANALYZER_ROOT_UNSET',
  packagesMissing: 'E_CODE_ANALYZER_PACKAGES_MISSING',
  notBuilt: 'E_CODE_ANALYZER_NOT_BUILT',
} as const;

/** Stable reason strings that accompany the detection codes. */
export const HOST_DETECTION_REASONS = {
  rootUnset: 'CODE_ANALYZER_ROOT is not set',
  packagesMissing: 'not every required code-analyzer package is present',
  packagesAbsent: 'no code-analyzer packages under the configured root',
  notBuilt: 'packages present but dist missing',
} as const;

export type HostSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/** The three decisions a host maps to its own review states. */
export type HostDecision = 'request-changes' | 'comment' | 'approve';

/** The engine's own recommendation vocabulary, retained beside the mapped decision. */
export type HostMergeRecommendation =
  'approve' | 'approve-with-comments' | 'request-changes' | 'block';

/** Thrown for a request that cannot be answered without guessing. */
export class HostContractError extends Error {
  readonly code: HostInputErrorCode;

  constructor(code: HostInputErrorCode, message: string) {
    super(message);
    this.name = 'HostContractError';
    this.code = code;
  }
}

/** What the installation check saw. `packages` lists the required packages that were found. */
export interface HostDetection {
  found: boolean;
  built: boolean;
  root: string | null;
  packages: string[];
}

/** Options for the installation handshake. An explicit `root: null` overrides the environment. */
export interface HostDetectOptions {
  root?: string | null;
  env?: Readonly<Record<string, string | undefined>>;
}

export interface HostDetectionResult {
  detection: HostDetection;
  available: boolean;
  code?: HostDetectionCode;
  reason?: string;
}

export interface HostDescribeResult {
  provider: HostProviderName;
  contractVersion: string;
  available: boolean;
  detection: HostDetection;
  degraded: boolean;
  code?: HostDetectionCode;
  reason?: string;
}

/** One file as the host holds it: a repository-relative POSIX path and its text. */
export interface HostSourceFile {
  path: string;
  text: string;
}

export interface HostReviewRequest {
  repository: string;
  prNumber?: number;
  title?: string;
  commit?: string;
  diff?: string;
  files?: HostSourceFile[];
}

/** The declared stable comment fields. Nothing else in an engine comment crosses the boundary. */
export interface HostReviewComment {
  file: string;
  line: number;
  severity: HostSeverity;
  rule: string;
  message: string;
  excerpt: string;
}

export interface HostReviewResult {
  provider: HostProviderName;
  upstream: string;
  repository: string;
  prNumber: number | null;
  commit: string | null;
  decision: HostDecision;
  summary: {
    findings: number;
    critical: number;
    major: number;
    mergeRecommendation: HostMergeRecommendation;
    filesReviewed: number;
  };
  comments: HostReviewComment[];
  reviewId: string;
  degraded: boolean;
}

export interface HostLocalizeRequest {
  repository: string;
  service?: string;
  symptom?: string;
  stackFrame?: string;
  alertName?: string;
  files?: HostSourceFile[];
}

export interface HostLocalizeResult {
  provider: HostProviderName;
  upstream: string;
  repository: string;
  service: string | null;
  file: string | null;
  line: number | null;
  symbol: string | null;
  confidence: number;
  reason: string;
  symptom: string | null;
  relatedTests: string[];
  degraded: boolean;
}

export interface HostIndexRequest {
  repository: string;
  commit?: string;
  files: HostSourceFile[];
}

export interface HostIndexSymbol {
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
  exported: boolean;
}

export interface HostIndexImport {
  specifier: string;
  line: number;
  target: string | null;
  why: 'resolved' | 'package' | 'external' | 'missing' | 'ambiguous';
}

export interface HostIndexFile {
  path: string;
  symbols: HostIndexSymbol[];
  imports: HostIndexImport[];
}

export interface HostIndexEdge {
  from: string;
  to: string;
}

export interface HostIndexResult {
  provider: HostProviderName;
  upstream: string;
  repository: string;
  commit: string | null;
  files: HostIndexFile[];
  edges: HostIndexEdge[];
  digest: string;
  degraded: boolean;
}

/** The pluggable boundary. Both the real provider and the reference provider implement exactly this. */
export interface HostProvider {
  readonly kind: HostProviderName;
  describe(): HostDescribeResult;
  reviewPullRequest(request: HostReviewRequest): Promise<HostReviewResult>;
  localizeFault(request: HostLocalizeRequest): Promise<HostLocalizeResult>;
  indexRepository(request: HostIndexRequest): Promise<HostIndexResult>;
}

/**
 * **Which root the handshake inspects.** An explicit option wins, including `null` (a host saying "I have no
 * installation"); otherwise `CODE_ANALYZER_ROOT` is read from the environment. An empty or whitespace value is the
 * same as unset.
 */
export function resolveHostRoot(options: HostDetectOptions = {}): string | null {
  const env = options.env ?? process.env;
  const configured =
    options.root !== undefined ? options.root : (env['CODE_ANALYZER_ROOT'] ?? null);
  if (configured === null) return null;
  const trimmed = configured.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * **The handshake, with no imports of the packages it is checking.** A host that cannot build code-analyzer can still
 * decide whether to call it: `found` says the checkout holds every required package manifest, `built` says every one of
 * them has `dist/index.js`. The three unavailable states carry distinct codes so a host never has to parse a message.
 */
export function detectHostInstallation(options: HostDetectOptions = {}): HostDetectionResult {
  const root = resolveHostRoot(options);
  if (root === null) {
    return {
      detection: { found: false, built: false, root: null, packages: [] },
      available: false,
      code: HOST_DETECTION_CODES.rootUnset,
      reason: HOST_DETECTION_REASONS.rootUnset,
    };
  }

  const packages: string[] = [];
  let everyDistPresent = true;
  for (const name of HOST_REQUIRED_PACKAGES) {
    const directory = join(root, 'packages', name);
    if (!existsSync(join(directory, 'package.json'))) continue;
    packages.push(name);
    if (!existsSync(join(directory, 'dist', 'index.js'))) everyDistPresent = false;
  }

  if (packages.length === 0) {
    return {
      detection: { found: false, built: false, root, packages: [] },
      available: false,
      code: HOST_DETECTION_CODES.packagesMissing,
      reason: HOST_DETECTION_REASONS.packagesAbsent,
    };
  }
  if (packages.length < HOST_REQUIRED_PACKAGES.length) {
    return {
      detection: { found: false, built: false, root, packages },
      available: false,
      code: HOST_DETECTION_CODES.packagesMissing,
      reason: HOST_DETECTION_REASONS.packagesMissing,
    };
  }
  if (!everyDistPresent) {
    return {
      detection: { found: true, built: false, root, packages },
      available: false,
      code: HOST_DETECTION_CODES.notBuilt,
      reason: HOST_DETECTION_REASONS.notBuilt,
    };
  }
  return {
    detection: { found: true, built: true, root, packages },
    available: true,
  };
}

/** The `describe()` method of the real provider. */
export function describeHost(options: HostDetectOptions = {}): HostDescribeResult {
  const installation = detectHostInstallation(options);
  return {
    provider: 'code-analyzer',
    contractVersion: HOST_CONTRACT_VERSION,
    available: installation.available,
    detection: installation.detection,
    degraded: !installation.available,
    ...(installation.code === undefined ? {} : { code: installation.code }),
    ...(installation.reason === undefined ? {} : { reason: installation.reason }),
  };
}

/**
 * **The deterministic decision mapping.**
 *
 * The engine's four recommendations collapse onto the three states a host's own workflow understands:
 * `block` and `request-changes` both require a change before merge, `approve-with-comments` leaves a comment without
 * blocking, and `approve` approves. An unknown recommendation is refused rather than guessed at, because a host that
 * turns an unrecognised value into `approve` would merge on a typo.
 */
export function hostDecisionOf(recommendation: string): HostDecision {
  switch (recommendation) {
    case 'block':
    case 'request-changes':
      return 'request-changes';
    case 'approve-with-comments':
      return 'comment';
    case 'approve':
      return 'approve';
    default:
      throw new HostContractError(
        'E_CODE_ANALYZER_INPUT',
        `unknown merge recommendation ${JSON.stringify(recommendation)}`,
      );
  }
}

/**
 * **Canonical JSON for ids and digests.** Object keys are sorted at every depth, arrays keep their order, and values
 * outside JSON are never produced by this module's own shapes. Two hosts holding the same object serialise the same
 * bytes, so a digest is a property of the content rather than of key insertion order.
 */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sortKeys(entry));
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) sorted[key] = sortKeys(record[key]);
  return sorted;
}
