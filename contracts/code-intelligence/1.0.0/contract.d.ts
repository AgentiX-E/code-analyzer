// Code Analyzer host code-intelligence contract — version 1.0.0
//
// Standalone declarations for host integrators. The runtime module
// (`@code-analyzer/intelligence`, entry `host-contract`) exports the same names; this file
// exists so a host can depend on the boundary without pulling the analyzer's TypeScript
// declaration graph. The machine-checkable schema is `schema.json` beside this file.
//
// No host, database or workflow product is named here: the contract is generic code intelligence.

export declare const HOST_CONTRACT_VERSION: '1.0.0';

export declare const HOST_ENGINE_UPSTREAM: 'code-analyzer@0.1.0';

export declare const HOST_REFERENCE_UPSTREAM: 'reference-fixtures';

export declare const HOST_REQUIRED_PACKAGES: readonly [
  'core',
  'analyzer',
  'intelligence',
  'mcp',
  'server',
];

export declare const HOST_DETECTION_CODES: {
  readonly rootUnset: 'E_CODE_ANALYZER_ROOT_UNSET';
  readonly packagesMissing: 'E_CODE_ANALYZER_PACKAGES_MISSING';
  readonly notBuilt: 'E_CODE_ANALYZER_NOT_BUILT';
};

export declare const HOST_DETECTION_REASONS: {
  readonly rootUnset: 'CODE_ANALYZER_ROOT is not set';
  readonly packagesMissing: 'not every required code-analyzer package is present';
  readonly packagesAbsent: 'no code-analyzer packages under the configured root';
  readonly notBuilt: 'packages present but dist missing';
};

export declare const MAX_LOCALIZE_FILES: number;

export declare const HOST_CONTRACT_SCHEMA: Record<string, unknown>;

export type HostProviderName = 'code-analyzer' | 'reference';

export type HostPackageName = 'core' | 'analyzer' | 'intelligence' | 'mcp' | 'server';

export type HostDetectionCode =
  'E_CODE_ANALYZER_ROOT_UNSET' | 'E_CODE_ANALYZER_PACKAGES_MISSING' | 'E_CODE_ANALYZER_NOT_BUILT';

export type HostInputErrorCode = 'E_CODE_ANALYZER_INPUT';

export type HostSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type HostDecision = 'request-changes' | 'comment' | 'approve';

export type HostMergeRecommendation =
  'approve' | 'approve-with-comments' | 'request-changes' | 'block';

export interface HostDetection {
  found: boolean;
  built: boolean;
  root: string | null;
  packages: string[];
}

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

export interface HostProvider {
  readonly kind: HostProviderName;
  describe(): HostDescribeResult;
  reviewPullRequest(request: HostReviewRequest): Promise<HostReviewResult>;
  localizeFault(request: HostLocalizeRequest): Promise<HostLocalizeResult>;
  indexRepository(request: HostIndexRequest): Promise<HostIndexResult>;
}

export type CodeAnalyzerProviderOptions = HostDetectOptions;

export type ReferenceValue<T, R> = T | ((request: R) => T | Promise<T>);

export interface ReferenceFixtures {
  describe?: HostDescribeResult;
  reviewPullRequest?: ReferenceValue<HostReviewResult, HostReviewRequest>;
  localizeFault?: ReferenceValue<HostLocalizeResult, HostLocalizeRequest>;
  indexRepository?: ReferenceValue<HostIndexResult, HostIndexRequest>;
}

export type HostContractTarget =
  | 'describe'
  | 'reviewRequest'
  | 'reviewResult'
  | 'localizeRequest'
  | 'localizeResult'
  | 'indexRequest'
  | 'indexResult';

export interface HostContractValidation {
  ok: boolean;
  errors: string[];
}

export declare class HostContractError extends Error {
  readonly code: HostInputErrorCode;
  constructor(code: HostInputErrorCode, message: string);
}

export declare function resolveHostRoot(options?: HostDetectOptions): string | null;

export declare function detectHostInstallation(options?: HostDetectOptions): HostDetectionResult;

export declare function describeHost(options?: HostDetectOptions): HostDescribeResult;

export declare function hostDecisionOf(recommendation: string): HostDecision;

export declare const VOLATILE_FIELDS: readonly ['timestamp', 'durationMs'];

export declare interface CanonicalOptions {
  omit?: readonly string[];
}

export declare function stableJson(value: unknown, options?: CanonicalOptions): string;

export declare function digestOf(value: unknown, options?: CanonicalOptions): string;

export declare type HostBatchKind = 'review' | 'localize' | 'index';

export declare const HOST_BATCH_ERROR_CODES: {
  readonly input: 'E_CODE_ANALYZER_INPUT';
  readonly internal: 'E_CODE_ANALYZER_INTERNAL';
};

export declare type HostBatchTask =
  | { kind: 'review'; request: HostReviewRequest }
  | { kind: 'localize'; request: HostLocalizeRequest }
  | { kind: 'index'; request: HostIndexRequest };

export declare interface HostBatchFailure {
  ok: false;
  index: number;
  kind: HostBatchKind | null;
  error: { code: string; message: string };
}

export declare type HostBatchOutcome =
  | {
      ok: true;
      index: number;
      kind: HostBatchKind;
      result: HostReviewResult | HostLocalizeResult | HostIndexResult;
    }
  | HostBatchFailure;

export declare interface HostBatchOptions {
  concurrency?: number;
}

export declare function analyzeBatch(
  provider: HostProvider,
  tasks: readonly HostBatchTask[],
  options?: HostBatchOptions,
): Promise<HostBatchOutcome[]>;

export declare function createCodeAnalyzerProvider(
  options?: CodeAnalyzerProviderOptions,
): HostProvider;

export declare function createReferenceProvider(fixtures?: ReferenceFixtures): HostProvider;

export declare function validateHostContract(
  target: HostContractTarget,
  value: unknown,
): HostContractValidation;
