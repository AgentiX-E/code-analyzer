// @code-analyzer/server — HITL service composition
//
// Composes the durable task hub with the review hook so annotation validation runs inside the
// answer transaction (a refused annotation leaves the task open and commits nothing).

import { HitlHub, type HitlDecisionListener } from './hub.js';
import { HitlReviewHook } from './review.js';

import type {
  HitlChangeSet,
  HitlReviewFileInput,
  HitlReviewRecord,
  HitlTask,
  HitlTaskOpenInput,
} from './types.js';

export interface HitlServiceOptions {
  hub?: HitlHub;
  reviews?: HitlReviewHook;
}

export interface OpenHitlReviewTaskInput {
  task: HitlTaskOpenInput;
  changeSet?: HitlChangeSet;
  files: HitlReviewFileInput[];
  previousRevision?: number | null;
}

export interface OpenHitlReviewTaskResult {
  task: HitlTask;
  review: HitlReviewRecord;
  changeSet: HitlChangeSet;
}

/**
 * The single HITL service mounted by the server. Callers open tasks either through `hub.open` (for
 * ask/signoff/release pauses without file diffs) or through `openReviewTask` (which also stores the
 * revision's file snapshot for inline annotations).
 */
export class HitlService {
  readonly hub: HitlHub;
  readonly reviews: HitlReviewHook;
  private readonly changeSets = new Map<string, HitlChangeSet>();

  constructor(options: HitlServiceOptions = {}) {
    this.hub = options.hub ?? new HitlHub();
    this.reviews = options.reviews ?? new HitlReviewHook({ hub: this.hub });
    const previous: HitlDecisionListener | null = this.hub.onDecision;
    this.hub.onDecision = async (task, answer) => {
      if (previous) await previous(task, answer);
      const changeSet = this.changeSets.get(task.id) ?? null;
      this.reviews.acceptAnnotations({ changeSet, task, answer });
    };
  }

  openReviewTask(input: OpenHitlReviewTaskInput): OpenHitlReviewTaskResult {
    const task = this.hub.open({
      ...input.task,
      decisionSchema: input.task.decisionSchema ?? {
        allowed: ['approve', 'reject', 'request-changes'],
        reasonRequiredFor: ['reject'],
        annotationsRequiredFor: ['request-changes'],
        approvalVerdicts: ['approve'],
      },
    });
    const changeSet: HitlChangeSet = input.changeSet ?? { id: task.id, annotations: [] };
    changeSet.annotations ??= [];
    this.changeSets.set(task.id, changeSet);
    const review = this.reviews.open({
      changeSet,
      task,
      files: input.files,
      revision: task.revision,
      at: task.createdAt,
      previousRevision: input.previousRevision ?? null,
    });
    return { task, review, changeSet };
  }

  changeSetForTask(taskId: string): HitlChangeSet | undefined {
    return this.changeSets.get(taskId);
  }
}
