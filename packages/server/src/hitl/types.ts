// @code-analyzer/server — HITL task contract
//
// One durable task object backs every human pause: REST reads and writes it, the AG-UI SSE stream
// publishes its transitions, and the review layer attaches inline annotations to it. The types here
// are the wire contract; the hub and the review hook enforce it.

export const HITL_KINDS = [
  'ask',
  'signoff',
  'egress',
  'authorization',
  'artifact-review',
  'release',
] as const;

export type HitlKind = (typeof HITL_KINDS)[number];

export type HitlStatus = 'open' | 'answered' | 'expired' | 'cancelled';

export const HITL_ERRORS = {
  TASK_UNKNOWN: 'E_HITL_TASK_UNKNOWN',
  CLOSED: 'E_HITL_CLOSED',
  REVISION_CONFLICT: 'E_HITL_REVISION_CONFLICT',
  ANSWER_INVALID: 'E_HITL_ANSWER_INVALID',
  ANSWER_CONFLICT: 'E_HITL_ANSWER_CONFLICT',
  SELF_APPROVAL: 'E_HITL_SELF_APPROVAL',
  EXPIRED: 'E_HITL_EXPIRED',
  NOT_ASSIGNED: 'E_HITL_NOT_ASSIGNED',
  FORBIDDEN: 'E_HITL_FORBIDDEN',
  IDENTITY_MISMATCH: 'E_HITL_IDENTITY_MISMATCH',
} as const;

export type HitlErrorCode = (typeof HITL_ERRORS)[keyof typeof HITL_ERRORS];

export class HitlError extends Error {
  readonly code: HitlErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: HitlErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'HitlError';
    this.code = code;
    this.details = details;
  }
}

export interface HitlDecisionSchema {
  allowed: string[];
  reasonRequiredFor: string[];
  annotationsRequiredFor: string[];
  approvalVerdicts: string[];
}

export interface HitlAssignment {
  approvers?: string[];
  minApprovers?: number;
  forbidSelf?: boolean;
  [key: string]: unknown;
}

export interface HitlApproval {
  by: string;
  answerId: string;
  at: number;
}

export interface HitlAnnotation {
  path: string;
  startLine: number;
  endLine: number;
  quote: string;
  body: string;
  suggestion?: string | null;
  source?: string;
  author?: string;
}

export interface StoredHitlAnnotation {
  id: string;
  reviewId: string;
  changeSetId: string | null;
  revision: number;
  path: string;
  side: 'old' | 'new';
  startLine: number;
  endLine: number;
  quote: string;
  body: string;
  suggestion: string | null;
  source: string;
  author: string;
  createdAt: number;
  status: 'open' | 'carried' | 'orphaned';
  carriedFrom?: string;
  orphanReason?: 'file-removed' | 'quote-missing';
  reason?: 'file-removed' | 'quote-missing';
  positionMethod?: 'exact' | 'heuristic' | 'fallback';
  positionConfidence?: number;
}

export interface HitlAnswer {
  answerId: string;
  revision: number;
  verdict: string;
  by: string;
  payload: Record<string, unknown>;
  comments: unknown[];
  annotations: HitlAnnotation[];
  reason: string | null;
  at: number;
  approvals: HitlApproval[];
}

export interface HitlTask {
  id: string;
  kind: HitlKind;
  title: string;
  status: HitlStatus;
  revision: number;
  subjectDigest: string | null;
  binding: Record<string, unknown>;
  prompt: Record<string, unknown>;
  assignment: HitlAssignment;
  decisionSchema: HitlDecisionSchema;
  requestedBy: string | null;
  createdAt: number;
  expiresAt: number | null;
  approvals: HitlApproval[];
  answer: HitlAnswer | null;
  cancelReason: { by: string | null; reason: string | null } | null;
}

export interface HitlTaskOpenInput {
  id?: string;
  kind: HitlKind;
  title?: string;
  revision?: number;
  subjectDigest?: string | null;
  binding?: Record<string, unknown>;
  prompt?: Record<string, unknown>;
  assignment?: HitlAssignment;
  decisionSchema?: Partial<HitlDecisionSchema>;
  requestedBy?: string | null;
  at?: number;
  expiresAt?: number | null;
}

export interface HitlAnswerBody {
  answerId?: unknown;
  revision?: unknown;
  verdict?: unknown;
  by?: unknown;
  reason?: unknown;
  at?: unknown;
  payload?: unknown;
  comments?: unknown;
  annotations?: unknown;
}

export interface HitlAnswerResult {
  duplicate: boolean;
  accepted: true;
  open: boolean;
  task: HitlTask;
  quorum?: { have: number; need: number };
}

export interface HitlEvent {
  id: number;
  type: 'RUN_STARTED' | 'STATE_SNAPSHOT' | 'STATE_DELTA' | 'CUSTOM' | 'RUN_FINISHED';
  threadId: string;
  runId: string;
  at: number | null;
  [key: string]: unknown;
}

export interface HitlReviewFileInput {
  path: string;
  before?: string | null;
  after?: string | null;
  role?: string;
}

export interface HitlReviewSnapshotFile {
  path: string;
  before: string | null;
  after: string;
  role?: string;
  diff: string;
  parsed: Array<{
    filePath: string;
    changeType: string;
    ranges: Array<{
      oldStart: number;
      oldEnd: number;
      newStart: number;
      newEnd: number;
      changeType: string;
    }>;
  }>;
}

export interface HitlReviewDecision {
  answerId: string;
  verdict: string;
  by: string;
  at: number;
  annotations: number;
}

export interface HitlReviewRecord {
  reviewId: string;
  changeSetId: string | null;
  revision: number;
  taskId: string;
  at: number;
  files: HitlReviewSnapshotFile[];
  annotations: StoredHitlAnnotation[];
  decisions: HitlReviewDecision[];
}

export interface HitlChangeSet {
  id: string;
  annotations: StoredHitlAnnotation[];
}
