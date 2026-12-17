// @code-analyzer/server — HITL review document and annotation migration
//
// A review document is immutable per revision. Regeneration creates a new document; old annotations
// are carried where their quoted text still resolves and marked orphaned where it does not. Nothing
// is silently dropped. The diff parser and the comment positioner are the product's real classes —
// no mock replaces them on this path.

import { CommentPositioner, DiffParser } from '@code-analyzer/intelligence';

import { HITL_ERRORS, HitlError } from './types.js';

import type { HitlHub } from './hub.js';
import type {
  HitlAnnotation,
  HitlAnswer,
  HitlChangeSet,
  HitlReviewDecision,
  HitlReviewFileInput,
  HitlReviewRecord,
  HitlReviewSnapshotFile,
  HitlTask,
  HitlTaskOpenInput,
  StoredHitlAnnotation,
} from './types.js';
import type { ReviewComment } from '@code-analyzer/shared';

/** Above this many LCS cells the line diff degrades to a whole-file replacement instead of a matrix. */
export const MAX_LCS_CELLS = 4_000_000;

interface DiffOp {
  type: 'ctx' | 'del' | 'add';
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

function lcsOps(beforeLines: string[], afterLines: string[]): DiffOp[] {
  const n = beforeLines.length;
  const m = afterLines.length;
  if (n * m > MAX_LCS_CELLS) {
    const ops: DiffOp[] = [];
    let oldNo = 1;
    let newNo = 1;
    for (const text of beforeLines) ops.push({ type: 'del', text, oldNo: oldNo++, newNo: null });
    for (const text of afterLines) ops.push({ type: 'add', text, oldNo: null, newNo: newNo++ });
    return ops;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] =
        beforeLines[i] === afterLines[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  let oldNo = 1;
  let newNo = 1;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'ctx', text: beforeLines[i]!, oldNo: oldNo++, newNo: newNo++ });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ type: 'del', text: beforeLines[i]!, oldNo: oldNo++, newNo: null });
      i++;
    } else {
      ops.push({ type: 'add', text: afterLines[j]!, oldNo: null, newNo: newNo++ });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: 'del', text: beforeLines[i]!, oldNo: oldNo++, newNo: null });
    i++;
  }
  while (j < m) {
    ops.push({ type: 'add', text: afterLines[j]!, oldNo: null, newNo: newNo++ });
    j++;
  }
  return ops;
}

/** Produce a unified diff that a standard parser (including code-analyzer's DiffParser) accepts. */
export function unifiedDiff(
  path: string,
  before: string | null,
  after: string | null,
  options: { context?: number } = {},
): string {
  const context = options.context ?? 3;
  const beforeLines = before === null ? [] : before.split('\n');
  const afterLines = after === null ? [] : after.split('\n');
  const ops = lcsOps(beforeLines, afterLines);
  const changed = ops
    .map((op, index) => (op.type === 'ctx' ? -1 : index))
    .filter((index) => index >= 0);
  const header =
    `diff --git a/${path} b/${path}\n` +
    `${before === null ? 'new file mode 100644\n' : ''}` +
    `${after === null ? 'deleted file mode 100644\n' : ''}` +
    `${before === null ? '--- /dev/null' : `--- a/${path}`}\n` +
    `${after === null ? '+++ /dev/null' : `+++ b/${path}`}\n`;
  if (changed.length === 0) return header;
  const ranges: Array<[number, number]> = [];
  let start = Math.max(0, changed[0]! - context);
  let end = Math.min(ops.length - 1, changed[0]! + context);
  for (const index of changed.slice(1)) {
    if (index - context <= end + 1) {
      end = Math.min(ops.length - 1, index + context);
    } else {
      ranges.push([start, end]);
      start = Math.max(0, index - context);
      end = Math.min(ops.length - 1, index + context);
    }
  }
  ranges.push([start, end]);
  let output = header;
  for (const [rangeStart, rangeEnd] of ranges) {
    const slice = ops.slice(rangeStart, rangeEnd + 1);
    const oldCount = slice.filter((op) => op.oldNo !== null).length;
    const newCount = slice.filter((op) => op.newNo !== null).length;
    const oldStart = slice.find((op) => op.oldNo !== null)?.oldNo ?? 0;
    const newStart = slice.find((op) => op.newNo !== null)?.newNo ?? 0;
    output += `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n`;
    for (const op of slice) {
      const prefix = op.type === 'ctx' ? ' ' : op.type === 'add' ? '+' : '-';
      output += `${prefix}${op.text}\n`;
    }
  }
  return output;
}

export interface HitlReviewOpenInput {
  changeSet?: HitlChangeSet | null;
  task: HitlTask | HitlTaskOpenInput;
  files: HitlReviewFileInput[];
  revision: number;
  at: number;
  previousRevision?: number | null;
}

export interface HitlMigrationOutcome {
  annotationId: string;
  status: 'carried' | 'orphaned';
  startLine: number;
  endLine: number;
  reason?: 'file-removed' | 'quote-missing';
  positionMethod?: 'exact' | 'heuristic' | 'fallback';
  positionConfidence?: number;
}

export interface HitlRelocation {
  status: 'carried' | 'orphaned';
  startLine: number;
  endLine: number;
  positionMethod: 'exact' | 'heuristic' | 'fallback';
  positionConfidence: number;
  reason?: 'quote-missing';
}

export interface HitlExternalAnnotationInput extends HitlAnnotation {
  source?: string;
  author?: string;
  at?: number;
}

export interface HitlRegenerationRequest {
  reviewId: string;
  changeSetId: string | null;
  revision: number;
  instruction: string;
  annotations: Array<{
    path: string;
    startLine: number;
    endLine: number;
    quote: string;
    comment: string;
    suggestion: string | null;
  }>;
  text: string;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function asAnnotationRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'annotation must be an object');
  }
  return value as Record<string, unknown>;
}

/**
 * Review records attached to HITL tasks. It stores the diff snapshot for each revision, validates
 * inline annotations against the new-file side, migrates annotations across revisions using the
 * real CommentPositioner, and builds the deterministic regeneration request.
 */
export class HitlReviewHook {
  readonly hub: HitlHub;
  readonly reviews = new Map<string, HitlReviewRecord>();
  private readonly byTask = new Map<string, string>();
  private readonly byChangeSet = new Map<string, string[]>();
  private readonly diffParser = new DiffParser();
  private readonly positioner = new CommentPositioner();
  private annotationSeq = 0;

  constructor(options: { hub: HitlHub }) {
    this.hub = options.hub;
  }

  open(input: HitlReviewOpenInput): HitlReviewRecord {
    const reviewId = input.task.id;
    if (!reviewId) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'task id is required to open a review');
    }
    const snapshotFiles: HitlReviewSnapshotFile[] = input.files.map((file) => {
      const after = file.after ?? '';
      const before = file.before ?? null;
      const diff = unifiedDiff(file.path, before, after);
      const parsed = this.diffParser.parseUnifiedDiff(diff).map((entry) => ({
        filePath: entry.filePath,
        changeType: entry.changeType,
        ranges: entry.ranges.map((range) => ({
          oldStart: range.oldStart,
          oldEnd: range.oldEnd,
          newStart: range.newStart,
          newEnd: range.newEnd,
          changeType: range.changeType,
        })),
      }));
      return {
        path: file.path,
        before,
        after,
        ...(file.role === undefined ? {} : { role: file.role }),
        diff,
        parsed,
      };
    });

    const changeSetId = input.changeSet?.id ?? null;
    const previousReview =
      input.previousRevision != null && changeSetId !== null
        ? [...(this.byChangeSet.get(changeSetId) ?? [])]
            .reverse()
            .map((id) => this.reviews.get(id))
            .find((review) => review !== undefined && review.revision === input.previousRevision)
        : undefined;
    const annotations: StoredHitlAnnotation[] = [];
    if (previousReview) {
      const outcomes = this.migrateAnnotations(previousReview.annotations, snapshotFiles);
      for (const [index, old] of previousReview.annotations.entries()) {
        const outcome = outcomes[index]!;
        const base = {
          ...old,
          id: `ann_${++this.annotationSeq}`,
          carriedFrom: old.id,
          revision: input.revision,
        };
        if (outcome.status === 'carried') {
          annotations.push({
            ...base,
            status: 'carried',
            startLine: outcome.startLine,
            endLine: outcome.endLine,
            positionMethod: outcome.positionMethod,
            positionConfidence: outcome.positionConfidence,
          });
        } else {
          annotations.push({
            ...base,
            status: 'orphaned',
            startLine: outcome.startLine,
            endLine: outcome.endLine,
            orphanReason: outcome.reason,
            reason: outcome.reason,
            ...(outcome.positionMethod === undefined
              ? {}
              : { positionMethod: outcome.positionMethod }),
            ...(outcome.positionConfidence === undefined
              ? {}
              : { positionConfidence: outcome.positionConfidence }),
          });
        }
      }
    }

    const record: HitlReviewRecord = {
      reviewId,
      changeSetId,
      revision: input.revision,
      taskId: reviewId,
      at: input.at,
      files: snapshotFiles,
      annotations,
      decisions: [],
    };
    this.reviews.set(reviewId, record);
    this.byTask.set(reviewId, reviewId);
    if (changeSetId !== null) {
      const list = this.byChangeSet.get(changeSetId) ?? [];
      list.push(reviewId);
      this.byChangeSet.set(changeSetId, list);
    }
    return record;
  }

  reviewForTask(taskId: string): HitlReviewRecord {
    const reviewId = this.byTask.get(taskId);
    const review = reviewId === undefined ? undefined : this.reviews.get(reviewId);
    if (!review) {
      throw new HitlError(HITL_ERRORS.TASK_UNKNOWN, `no review for task ${taskId}`);
    }
    return review;
  }

  reviewForChangeSet(changeSetId: string, revision?: number): HitlReviewRecord | undefined {
    const ids = this.byChangeSet.get(changeSetId) ?? [];
    const all = ids
      .map((id) => this.reviews.get(id))
      .filter((review): review is HitlReviewRecord => review !== undefined);
    if (revision === undefined) return all[all.length - 1];
    return all.find((review) => review.revision === revision);
  }

  /**
   * Validate one annotation against the reviewed revision. The quote is the anchor of record: when
   * present it must occur in the reviewed file, and the line range must lie within the file.
   */
  validateAnnotation(raw: unknown, review: HitlReviewRecord): void {
    const annotation = asAnnotationRecord(raw);
    const body = annotation['body'];
    if (typeof body !== 'string' || body.trim().length === 0) {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'annotation body is required', {
        annotation,
      });
    }
    const path = annotation['path'];
    const file = review.files.find((candidate) => candidate.path === path);
    if (!file) {
      throw new HitlError(
        HITL_ERRORS.ANSWER_INVALID,
        `annotation path ${String(path)} is not in this review`,
        { path },
      );
    }
    const lines = file.after.split('\n');
    const startLine = annotation['startLine'] ?? 1;
    const endLine = annotation['endLine'] ?? startLine;
    if (
      typeof startLine !== 'number' ||
      typeof endLine !== 'number' ||
      !Number.isInteger(startLine) ||
      !Number.isInteger(endLine) ||
      startLine < 1 ||
      endLine < startLine ||
      endLine > lines.length
    ) {
      throw new HitlError(
        HITL_ERRORS.ANSWER_INVALID,
        `annotation lines ${JSON.stringify(startLine)}-${JSON.stringify(endLine)} are outside ${file.path}`,
        { path: file.path, lines: lines.length },
      );
    }
    const quote = annotation['quote'];
    if (quote !== undefined && quote !== null) {
      if (typeof quote !== 'string' || quote.length === 0) {
        throw new HitlError(
          HITL_ERRORS.ANSWER_INVALID,
          'annotation quote must be a non-empty string',
        );
      }
      if (!file.after.includes(quote)) {
        throw new HitlError(
          HITL_ERRORS.ANSWER_INVALID,
          'annotation quote does not occur in the reviewed revision',
          { path: file.path, quote },
        );
      }
    }
    const suggestion = annotation['suggestion'];
    if (suggestion !== undefined && suggestion !== null && typeof suggestion !== 'string') {
      throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'annotation suggestion must be a string');
    }
  }

  /**
   * Accept annotations for a committed answer. Every annotation is validated before any is stored,
   * and the decision log records the answer exactly once.
   */
  acceptAnnotations(input: {
    changeSet?: HitlChangeSet | null;
    task: HitlTask;
    answer: HitlAnswer;
  }): StoredHitlAnnotation[] {
    const review = this.byTask.has(input.task.id) ? this.reviewForTask(input.task.id) : undefined;
    const rawAnnotations = input.answer.annotations ?? [];
    if (!review) {
      if (rawAnnotations.length > 0) {
        throw new HitlError(
          HITL_ERRORS.ANSWER_INVALID,
          `task ${input.task.id} has no review document for annotations`,
          { taskId: input.task.id },
        );
      }
      return [];
    }
    const prepared: StoredHitlAnnotation[] = [];
    for (const raw of rawAnnotations) {
      this.validateAnnotation(raw, review);
      const annotation = asAnnotationRecord(raw);
      const path = String(annotation['path']);
      const file = review.files.find((candidate) => candidate.path === path)!;
      const startLine = (annotation['startLine'] as number | undefined) ?? 1;
      const endLine = (annotation['endLine'] as number | undefined) ?? startLine;
      const quote =
        typeof annotation['quote'] === 'string'
          ? annotation['quote']
          : file.after
              .split('\n')
              .slice(startLine - 1, endLine)
              .join('\n');
      prepared.push({
        id: `ann_${++this.annotationSeq}`,
        reviewId: review.reviewId,
        changeSetId: review.changeSetId,
        revision: review.revision,
        path,
        side: annotation['side'] === 'old' ? 'old' : 'new',
        startLine,
        endLine,
        quote,
        body: String(annotation['body']),
        suggestion: typeof annotation['suggestion'] === 'string' ? annotation['suggestion'] : null,
        source: typeof annotation['source'] === 'string' ? annotation['source'] : 'human',
        author: input.answer.by,
        createdAt: input.answer.at,
        status: 'open',
      });
    }
    for (const annotation of prepared) {
      review.annotations.push(annotation);
      input.changeSet?.annotations.push(annotation);
    }
    const decision: HitlReviewDecision = {
      answerId: input.answer.answerId,
      verdict: input.answer.verdict,
      by: input.answer.by,
      at: input.answer.at,
      annotations: rawAnnotations.length,
    };
    review.decisions.push(decision);
    return prepared;
  }

  /** Add an annotation from a linter, CI job or another agent into the same open review. */
  addExternalAnnotation(taskId: string, raw: HitlExternalAnnotationInput): StoredHitlAnnotation {
    const task = this.hub.get(taskId);
    if (task.status !== 'open') {
      throw new HitlError(HITL_ERRORS.CLOSED, `task ${taskId} is ${task.status}`, {
        taskId,
        status: task.status,
      });
    }
    const review = this.reviewForTask(taskId);
    this.validateAnnotation(raw, review);
    const file = review.files.find((candidate) => candidate.path === raw.path)!;
    const startLine = raw.startLine ?? 1;
    const endLine = raw.endLine ?? startLine;
    const quote =
      typeof raw.quote === 'string'
        ? raw.quote
        : file.after
            .split('\n')
            .slice(startLine - 1, endLine)
            .join('\n');
    const source = raw.source ?? 'external';
    const annotation: StoredHitlAnnotation = {
      id: `ann_${++this.annotationSeq}`,
      reviewId: review.reviewId,
      changeSetId: review.changeSetId,
      revision: review.revision,
      path: raw.path,
      side: 'new',
      startLine,
      endLine,
      quote,
      body: raw.body,
      suggestion: raw.suggestion ?? null,
      source,
      author: raw.author ?? `source:${source}`,
      createdAt: typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0,
      status: 'open',
    };
    review.annotations.push(annotation);
    this.hub.emit(taskId, 'STATE_DELTA', {
      patch: [{ op: 'replace', path: '/annotations', value: review.annotations.length }],
      at: annotation.createdAt,
    });
    this.hub.emit(taskId, 'CUSTOM', {
      name: 'on_annotation',
      annotation,
      source,
      at: annotation.createdAt,
    });
    return annotation;
  }

  /** Relocate one annotation into a newer file body using the real CommentPositioner. */
  relocate(
    annotation: {
      id?: string;
      path: string;
      startLine: number;
      endLine: number;
      quote?: string;
      body?: string;
    },
    newContent: string,
  ): HitlRelocation {
    const quote = annotation.quote ?? '';
    const comment: ReviewComment = {
      id: annotation.id ?? 'ann',
      path: annotation.path,
      content: annotation.body ?? '',
      existingCode: quote,
      startLine: annotation.startLine,
      endLine: annotation.endLine,
      category: 'maintainability',
      severity: 'medium',
      filtered: false,
      createdAt: '1970-01-01T00:00:00.000Z',
    };
    const positioned = this.positioner.positionComment(comment, newContent);
    const stillThere = quote.length > 0 && newContent.includes(quote);
    if (!stillThere) {
      return {
        status: 'orphaned',
        reason: 'quote-missing',
        startLine: positioned.startLine,
        endLine: positioned.endLine,
        positionMethod: positioned.positionMethod,
        positionConfidence: positioned.positionConfidence,
      };
    }
    return {
      status: 'carried',
      startLine: positioned.startLine,
      endLine: positioned.endLine,
      positionMethod: positioned.positionMethod,
      positionConfidence: positioned.positionConfidence,
    };
  }

  /**
   * Callable cross-revision migration contract: given annotations from revision N and the files of
   * revision N+1, return carried/orphaned for each annotation in input order.
   */
  migrateAnnotations(
    annotations: Array<
      HitlAnnotation & {
        id?: string;
        startLine: number;
        endLine: number;
      }
    >,
    files: Array<{ path: string; after?: string | null }>,
  ): HitlMigrationOutcome[] {
    return annotations.map((annotation) => {
      const annotationId = annotation.id ?? `${annotation.path}:${annotation.startLine}`;
      const file = files.find((candidate) => candidate.path === annotation.path);
      if (!file) {
        return {
          annotationId,
          status: 'orphaned' as const,
          reason: 'file-removed' as const,
          startLine: annotation.startLine,
          endLine: annotation.endLine,
        };
      }
      const relocated = this.relocate(
        {
          ...(annotation.id === undefined ? {} : { id: annotation.id }),
          path: annotation.path,
          startLine: annotation.startLine,
          endLine: annotation.endLine,
          quote: annotation.quote,
          body: annotation.body,
        },
        file.after ?? '',
      );
      if (relocated.status === 'carried') {
        return {
          annotationId,
          status: 'carried' as const,
          startLine: relocated.startLine,
          endLine: relocated.endLine,
          positionMethod: relocated.positionMethod,
          positionConfidence: relocated.positionConfidence,
        };
      }
      return {
        annotationId,
        status: 'orphaned' as const,
        reason: 'quote-missing' as const,
        startLine: relocated.startLine,
        endLine: relocated.endLine,
        positionMethod: relocated.positionMethod,
        positionConfidence: relocated.positionConfidence,
      };
    });
  }

  /** The deterministic request text handed to the generator after "request changes". */
  regenerationRequest(taskId: string): HitlRegenerationRequest {
    const review = this.reviewForTask(taskId);
    const annotations = review.annotations
      .filter((annotation) => annotation.status === 'open')
      .slice()
      .sort(
        (left, right) =>
          compareText(left.path, right.path) ||
          left.startLine - right.startLine ||
          compareText(left.id, right.id),
      );
    const instruction =
      'Revise the generated skill and tool files to address every inline annotation. Keep unchanged files unchanged. Return a complete new revision.';
    const items = annotations.map((annotation) => ({
      path: annotation.path,
      startLine: annotation.startLine,
      endLine: annotation.endLine,
      quote: annotation.quote,
      comment: annotation.body,
      suggestion: annotation.suggestion,
    }));
    const text = [
      `Revise revision ${review.revision} of change set ${review.changeSetId ?? review.reviewId}.`,
      'Address every annotation below. Unchanged files must stay unchanged.',
      ...annotations.map(
        (annotation, index) =>
          `${index + 1}. ${annotation.path}:${annotation.startLine}-${annotation.endLine}\n   quote: ${JSON.stringify(annotation.quote)}\n   comment: ${annotation.body}${annotation.suggestion === null ? '' : `\n   suggestion: ${annotation.suggestion}`}`,
      ),
    ].join('\n');
    return {
      reviewId: review.reviewId,
      changeSetId: review.changeSetId,
      revision: review.revision,
      instruction,
      annotations: items,
      text,
    };
  }

  parsedDiffs(reviewId: string): Array<{
    path: string;
    diff: string;
    parsed: HitlReviewSnapshotFile['parsed'];
  }> {
    const review = this.reviews.get(reviewId);
    if (!review) {
      throw new HitlError(HITL_ERRORS.TASK_UNKNOWN, `no review ${reviewId}`);
    }
    return review.files.map((file) => ({
      path: file.path,
      diff: file.diff,
      parsed: file.parsed,
    }));
  }
}
