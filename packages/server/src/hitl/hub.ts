// @code-analyzer/server — durable HITL task hub
//
// One protocol for every human pause. The hub owns the task objects, the answer idempotency table
// and the append-only per-task event log. It never reads a clock or a random source: timestamps
// come from the caller, so every acceptance run is reproducible.

import { createHash } from 'node:crypto';

import {
  HITL_ERRORS,
  HITL_KINDS,
  HitlError,
  type HitlAnswer,
  type HitlAnswerBody,
  type HitlAnswerResult,
  type HitlApproval,
  type HitlDecisionSchema,
  type HitlEvent,
  type HitlKind,
  type HitlStatus,
  type HitlTask,
  type HitlTaskOpenInput,
} from './types.js';

type EventSubscriber = (event: HitlEvent) => void;

export interface HitlDecisionListener {
  (task: HitlTask, answer: HitlAnswer): void | Promise<void>;
}

export interface HitlHubOptions {
  onDecision?: HitlDecisionListener | null;
}

const DEFAULT_DECISION_SCHEMA: HitlDecisionSchema = {
  allowed: ['approve', 'reject'],
  reasonRequiredFor: ['reject'],
  annotationsRequiredFor: [],
  approvalVerdicts: ['approve'],
};

const DEFAULT_STATUS_FOR_CODE: Record<string, number> = {
  [HITL_ERRORS.TASK_UNKNOWN]: 404,
  [HITL_ERRORS.CLOSED]: 409,
  [HITL_ERRORS.REVISION_CONFLICT]: 409,
  [HITL_ERRORS.ANSWER_INVALID]: 400,
  [HITL_ERRORS.ANSWER_CONFLICT]: 409,
  [HITL_ERRORS.SELF_APPROVAL]: 403,
  [HITL_ERRORS.EXPIRED]: 410,
  [HITL_ERRORS.NOT_ASSIGNED]: 403,
  [HITL_ERRORS.FORBIDDEN]: 403,
  [HITL_ERRORS.IDENTITY_MISMATCH]: 403,
};

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}

function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asRecord(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

function finiteNumberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function optionalString(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string') {
    throw new HitlError(HITL_ERRORS.ANSWER_INVALID, `${field} must be a string`, { field });
  }
  return value;
}

/** Map a protocol error code to the HTTP status the transport must return. */
export function statusForHitlCode(code: string): number {
  return DEFAULT_STATUS_FOR_CODE[code] ?? 400;
}

/**
 * The protocol hub: tasks, events and answers in one place.
 *
 * `onDecision(task, answer)` is awaited before an answer is committed. A listener that throws
 * refuses the answer and leaves the task open, which is what lets annotation validation and a
 * lifecycle state check sit inside the same transaction as the human decision instead of running
 * after it.
 */
export class HitlHub {
  onDecision: HitlDecisionListener | null;
  readonly tasks = new Map<string, HitlTask>();
  readonly events = new Map<string, HitlEvent[]>();
  readonly answers = new Map<string, { payloadDigest: string; at: number }>();
  private taskSeq = 0;
  private readonly eventSeq = new Map<string, number>();
  private readonly subscribers = new Map<string, Set<EventSubscriber>>();

  constructor(options: HitlHubOptions = {}) {
    this.onDecision = options.onDecision ?? null;
  }

  private nextEventId(taskId: string): number {
    const next = (this.eventSeq.get(taskId) ?? 0) + 1;
    this.eventSeq.set(taskId, next);
    return next;
  }

  emit(taskId: string, type: HitlEvent['type'], data: Record<string, unknown> = {}): HitlEvent {
    const event: HitlEvent = {
      id: this.nextEventId(taskId),
      type,
      threadId: taskId,
      runId: taskId,
      ...data,
      at: typeof data['at'] === 'number' ? data['at'] : null,
    };
    const list = this.events.get(taskId) ?? [];
    list.push(event);
    this.events.set(taskId, list);
    for (const subscriber of [...(this.subscribers.get(taskId) ?? [])]) {
      subscriber(clone(event));
    }
    return event;
  }

  publicTask(task: HitlTask): HitlTask {
    return clone({
      id: task.id,
      kind: task.kind,
      title: task.title,
      status: task.status,
      revision: task.revision,
      subjectDigest: task.subjectDigest,
      binding: task.binding,
      prompt: task.prompt,
      assignment: task.assignment,
      decisionSchema: task.decisionSchema,
      requestedBy: task.requestedBy,
      createdAt: task.createdAt,
      expiresAt: task.expiresAt,
      approvals: task.approvals,
      answer: task.answer,
      cancelReason: task.cancelReason,
    });
  }

  /**
   * Open a task. The initial three events are the AG-UI pair a client needs to render from a cold
   * start: RUN_STARTED, STATE_SNAPSHOT and CUSTOM(on_interrupt).
   */
  open(input: HitlTaskOpenInput): HitlTask {
    if (!HITL_KINDS.includes(input.kind)) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, `unknown HITL kind ${String(input.kind)}`, {
        kind: input.kind,
      });
    }
    const id = input.id ?? `hitl_${String(++this.taskSeq).padStart(4, '0')}`;
    if (this.tasks.has(id)) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, `task ${id} already exists`, { id });
    }
    const schema = input.decisionSchema;
    const task: HitlTask = {
      id,
      kind: input.kind,
      title: input.title ?? input.kind,
      status: 'open',
      revision: input.revision ?? 1,
      subjectDigest: input.subjectDigest ?? null,
      binding: clone(input.binding ?? {}),
      prompt: clone(input.prompt ?? {}),
      assignment: clone(input.assignment ?? {}),
      decisionSchema: {
        allowed: clone(schema?.allowed ?? DEFAULT_DECISION_SCHEMA.allowed),
        reasonRequiredFor: clone(
          schema?.reasonRequiredFor ?? DEFAULT_DECISION_SCHEMA.reasonRequiredFor,
        ),
        annotationsRequiredFor: clone(
          schema?.annotationsRequiredFor ?? DEFAULT_DECISION_SCHEMA.annotationsRequiredFor,
        ),
        approvalVerdicts: clone(
          schema?.approvalVerdicts ?? DEFAULT_DECISION_SCHEMA.approvalVerdicts,
        ),
      },
      requestedBy: input.requestedBy ?? null,
      createdAt: input.at ?? 0,
      expiresAt: input.expiresAt ?? null,
      approvals: [],
      answer: null,
      cancelReason: null,
    };
    this.tasks.set(id, task);
    this.events.set(id, []);
    this.eventSeq.set(id, 0);
    this.emit(id, 'RUN_STARTED', { at: task.createdAt });
    this.emit(id, 'STATE_SNAPSHOT', { snapshot: this.publicTask(task), at: task.createdAt });
    this.emit(id, 'CUSTOM', {
      name: 'on_interrupt',
      task: this.publicTask(task),
      at: task.createdAt,
    });
    return this.publicTask(task);
  }

  get(taskId: string): HitlTask {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new HitlError(HITL_ERRORS.TASK_UNKNOWN, `no HITL task ${taskId}`, { taskId });
    }
    return this.publicTask(task);
  }

  raw(taskId: string): HitlTask | undefined {
    return this.tasks.get(taskId);
  }

  list(filters: { status?: HitlStatus | null; kind?: HitlKind | null } = {}): HitlTask[] {
    const status = filters.status ?? null;
    const kind = filters.kind ?? null;
    return [...this.tasks.values()]
      .filter(
        (task) =>
          (status === null || task.status === status) && (kind === null || task.kind === kind),
      )
      .map((task) => this.publicTask(task));
  }

  eventsOf(taskId: string, options: { after?: number } = {}): HitlEvent[] {
    this.get(taskId);
    const after = options.after ?? 0;
    return clone((this.events.get(taskId) as HitlEvent[]).filter((event) => event.id > after));
  }

  subscribe(taskId: string, subscriber: EventSubscriber): () => void {
    this.get(taskId);
    const set = this.subscribers.get(taskId) ?? new Set<EventSubscriber>();
    set.add(subscriber);
    this.subscribers.set(taskId, set);
    return () => {
      set.delete(subscriber);
    };
  }

  static payloadDigest(body: Record<string, unknown>): string {
    return digest({
      revision: body['revision'],
      verdict: body['verdict'],
      by: body['by'],
      payload: body['payload'] ?? {},
      comments: body['comments'] ?? [],
      annotations: body['annotations'] ?? [],
      reason: body['reason'] ?? null,
    });
  }

  /**
   * Submit one answer.
   *
   * Order is deliberate: identity, replay, closed, expiry, revision, payload shape, assignment, then
   * commit. A refusal at any earlier step leaves the task exactly as it was; only a fully valid
   * answer can move it.
   */
  async answer(taskId: string, rawBody: unknown = {}): Promise<HitlAnswerResult> {
    const task = this.raw(taskId);
    if (!task) {
      throw new HitlError(HITL_ERRORS.TASK_UNKNOWN, `no HITL task ${taskId}`, { taskId });
    }
    const body = asRecord(rawBody) as HitlAnswerBody & Record<string, unknown>;
    if (typeof body.answerId !== 'string' || body.answerId.length === 0) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'answerId is required', { taskId });
    }
    if (body.annotations !== undefined && !Array.isArray(body.annotations)) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'annotations must be an array', { taskId });
    }
    if (body.comments !== undefined && !Array.isArray(body.comments)) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'comments must be an array', { taskId });
    }
    if (
      body.payload !== undefined &&
      (body.payload === null || typeof body.payload !== 'object' || Array.isArray(body.payload))
    ) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'payload must be an object', { taskId });
    }
    const bodyRecord = body as Record<string, unknown>;
    const payloadDigest = HitlHub.payloadDigest(bodyRecord);
    const answerKey = `${taskId}|${body.answerId}`;
    const prior = this.answers.get(answerKey);
    if (prior) {
      if (prior.payloadDigest !== payloadDigest) {
        throw new HitlError(
          HITL_ERRORS.ANSWER_CONFLICT,
          'answerId was used with a different payload',
          { answerId: body.answerId, taskId },
        );
      }
      return {
        duplicate: true,
        accepted: true,
        open: task.status === 'open',
        task: this.publicTask(task),
      };
    }
    if (task.status !== 'open') {
      throw new HitlError(HITL_ERRORS.CLOSED, `task ${taskId} is ${task.status}`, {
        taskId,
        status: task.status,
      });
    }
    const at = finiteNumberOrZero(body.at);
    if (task.expiresAt !== null && at > task.expiresAt) {
      task.status = 'expired';
      this.emit(taskId, 'STATE_DELTA', {
        patch: [{ op: 'replace', path: '/status', value: 'expired' }],
        at,
      });
      this.emit(taskId, 'RUN_FINISHED', { result: 'expired', at });
      throw new HitlError(HITL_ERRORS.EXPIRED, `task ${taskId} expired at ${task.expiresAt}`, {
        taskId,
        at,
      });
    }
    if (body.revision !== task.revision) {
      throw new HitlError(HITL_ERRORS.REVISION_CONFLICT, 'answer targets a different revision', {
        taskId,
        expected: task.revision,
        presented: body.revision,
      });
    }
    const schema = task.decisionSchema;
    if (typeof body.verdict !== 'string' || !schema.allowed.includes(body.verdict)) {
      throw new HitlError(
        HITL_ERRORS.ANSWER_INVALID,
        `verdict ${String(body.verdict)} is not allowed`,
        { taskId, allowed: schema.allowed },
      );
    }
    const verdict = body.verdict;
    if (
      schema.reasonRequiredFor.includes(verdict) &&
      !(typeof body.reason === 'string' && body.reason.trim().length > 0)
    ) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, `verdict ${verdict} requires a reason`, {
        taskId,
      });
    }
    const annotations = Array.isArray(body.annotations) ? body.annotations : [];
    if (schema.annotationsRequiredFor.includes(verdict) && annotations.length === 0) {
      throw new HitlError(
        HITL_ERRORS.ANSWER_INVALID,
        `verdict ${verdict} requires at least one annotation`,
        { taskId },
      );
    }
    if (typeof body.by !== 'string' || body.by.length === 0) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'by is required', { taskId });
    }
    const by = body.by;
    if (task.assignment.forbidSelf === true && by === task.requestedBy) {
      throw new HitlError(
        HITL_ERRORS.SELF_APPROVAL,
        'the requester cannot answer their own approval task',
        { taskId, by },
      );
    }
    if (Array.isArray(task.assignment.approvers) && !task.assignment.approvers.includes(by)) {
      throw new HitlError(HITL_ERRORS.NOT_ASSIGNED, `${by} is not an assigned approver`, {
        taskId,
        by,
      });
    }

    const isApproval = schema.approvalVerdicts.includes(verdict);
    const required = Math.max(1, task.assignment.minApprovers ?? 1);
    if (isApproval && required > 1) {
      if (!task.approvals.some((approval) => approval.by === by)) {
        const approval: HitlApproval = { by, answerId: body.answerId, at };
        task.approvals.push(approval);
      }
      const distinct = new Set(task.approvals.map((approval) => approval.by)).size;
      this.answers.set(answerKey, { payloadDigest, at });
      this.emit(taskId, 'STATE_DELTA', {
        patch: [{ op: 'replace', path: '/approvals', value: clone(task.approvals) }],
        at,
      });
      if (distinct < required) {
        return {
          duplicate: false,
          accepted: true,
          open: true,
          quorum: { have: distinct, need: required },
          task: this.publicTask(task),
        };
      }
    }

    const answer: HitlAnswer = {
      answerId: body.answerId,
      revision: body.revision,
      verdict,
      by,
      payload: clone((body.payload ?? {}) as Record<string, unknown>),
      comments: clone((body.comments ?? []) as unknown[]),
      annotations: clone(annotations) as HitlAnswer['annotations'],
      reason: typeof body.reason === 'string' ? body.reason : null,
      at,
      approvals:
        isApproval && required > 1 ? clone(task.approvals) : [{ by, answerId: body.answerId, at }],
    };

    // A listener that throws refuses the answer before anything is committed.
    if (this.onDecision) await this.onDecision(this.publicTask(task), answer);

    task.status = 'answered';
    task.answer = answer;
    this.answers.set(answerKey, { payloadDigest, at });
    this.emit(taskId, 'STATE_DELTA', {
      patch: [
        { op: 'replace', path: '/status', value: 'answered' },
        { op: 'replace', path: '/answer', value: clone(answer) },
      ],
      at,
    });
    this.emit(taskId, 'CUSTOM', { name: 'on_answer', answer: clone(answer), taskId, at });
    this.emit(taskId, 'RUN_FINISHED', { result: verdict, at });
    return { duplicate: false, accepted: true, open: false, task: this.publicTask(task) };
  }

  cancel(taskId: string, rawBody: unknown = {}): HitlTask {
    const task = this.raw(taskId);
    if (!task) {
      throw new HitlError(HITL_ERRORS.TASK_UNKNOWN, `no HITL task ${taskId}`, { taskId });
    }
    if (task.status !== 'open') {
      throw new HitlError(HITL_ERRORS.CLOSED, `task ${taskId} is ${task.status}`, {
        taskId,
        status: task.status,
      });
    }
    const body = asRecord(rawBody);
    const by = optionalString(body['by'], 'by');
    const reason = optionalString(body['reason'], 'reason');
    const at = finiteNumberOrZero(body['at']);
    task.status = 'cancelled';
    task.cancelReason = { by, reason };
    this.emit(taskId, 'STATE_DELTA', {
      patch: [{ op: 'replace', path: '/status', value: 'cancelled' }],
      at,
    });
    this.emit(taskId, 'RUN_FINISHED', { result: 'cancelled', at });
    return this.publicTask(task);
  }
}
