// @code-analyzer/web — HITL task and review API client

export type HitlTaskStatus = 'open' | 'answered' | 'expired' | 'cancelled';

export interface HitlTask {
  id: string;
  kind: string;
  title: string;
  status: HitlTaskStatus;
  revision: number;
  subjectDigest: string | null;
  binding: Record<string, unknown>;
  prompt: Record<string, unknown>;
  assignment: Record<string, unknown>;
  decisionSchema: {
    allowed: string[];
    reasonRequiredFor: string[];
    annotationsRequiredFor: string[];
    approvalVerdicts: string[];
  };
  requestedBy: string | null;
  createdAt: number;
  expiresAt: number | null;
  approvals: Array<{ by: string; answerId: string; at: number }>;
  answer: {
    answerId: string;
    revision: number;
    verdict: string;
    by: string;
    annotations: Array<Record<string, unknown>>;
    reason: string | null;
    at: number;
  } | null;
  cancelReason: { by: string | null; reason: string | null } | null;
}

export interface HitlReviewSnapshotFile {
  path: string;
  before: string | null;
  after: string;
  role?: string;
  diff: string;
}

export interface HitlReviewAnnotation {
  id: string;
  path: string;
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
  orphanReason?: string;
  reason?: string;
}

export interface HitlReview {
  reviewId: string;
  changeSetId: string | null;
  revision: number;
  taskId: string;
  at: number;
  files: HitlReviewSnapshotFile[];
  annotations: HitlReviewAnnotation[];
  decisions: Array<{
    answerId: string;
    verdict: string;
    by: string;
    at: number;
    annotations: number;
  }>;
}

export interface HitlAnswerRequest {
  answerId: string;
  revision: number;
  verdict: string;
  by: string;
  reason?: string;
  annotations?: Array<{
    path: string;
    startLine: number;
    endLine: number;
    quote: string;
    body: string;
    suggestion?: string | null;
  }>;
}

export interface HitlAnswerResponse {
  duplicate: boolean;
  accepted: boolean;
  open: boolean;
  task: HitlTask;
}

export class HitlApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = 'HitlApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestHitl<T>(
  apiBase: string,
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  });
  if (!response.ok) {
    let body: { message?: string; code?: string } | null = null;
    try {
      body = (await response.json()) as { message?: string; code?: string };
    } catch {
      body = null;
    }
    throw new HitlApiError(
      response.status,
      body?.message ?? `HTTP ${response.status}`,
      body?.code ?? null,
    );
  }
  return (await response.json()) as T;
}

export async function fetchHitlTasks(
  apiBase: string,
  filters?: { status?: string; kind?: string },
): Promise<HitlTask[]> {
  const query = new URLSearchParams();
  if (filters?.status) query.set('status', filters.status);
  if (filters?.kind) query.set('kind', filters.kind);
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  const body = await requestHitl<{ tasks: HitlTask[] }>(apiBase, `/hitl/tasks${suffix}`);
  return body.tasks;
}

export async function fetchHitlTask(apiBase: string, taskId: string): Promise<HitlTask> {
  const body = await requestHitl<{ task: HitlTask }>(
    apiBase,
    `/hitl/tasks/${encodeURIComponent(taskId)}`,
  );
  return body.task;
}

export async function fetchHitlReview(apiBase: string, taskId: string): Promise<HitlReview> {
  const body = await requestHitl<{ review: HitlReview }>(
    apiBase,
    `/hitl/tasks/${encodeURIComponent(taskId)}/review`,
  );
  return body.review;
}

export async function submitHitlAnswer(
  apiBase: string,
  taskId: string,
  answer: HitlAnswerRequest,
): Promise<HitlAnswerResponse> {
  return requestHitl<HitlAnswerResponse>(
    apiBase,
    `/hitl/tasks/${encodeURIComponent(taskId)}/answers`,
    {
      method: 'POST',
      body: JSON.stringify(answer),
    },
  );
}
