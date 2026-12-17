// @code-analyzer/server — HITL review, annotation validation, migration and regeneration tests

import { DiffParser } from '@code-analyzer/intelligence';
import { describe, it, expect } from 'vitest';

import { HitlHub } from '../hitl/hub.js';
import { HitlReviewHook, MAX_LCS_CELLS, unifiedDiff } from '../hitl/review.js';
import { HitlService } from '../hitl/service.js';
import { HITL_ERRORS, HitlError } from '../hitl/types.js';

import type { HitlReviewRecord } from '../hitl/types.js';

async function codeOf(operation: () => unknown): Promise<string | null> {
  try {
    await operation();
    return null;
  } catch (error) {
    return error instanceof HitlError ? error.code : `NOT_HITL:${String(error)}`;
  }
}

function makeReview(
  hook: HitlReviewHook,
  files?: Array<{ path: string; before: string; after: string }>,
) {
  const task = hook.hub.open({ id: 'review-task', kind: 'artifact-review', at: 10 });
  return hook.open({
    changeSet: { id: 'cs-1', annotations: [] },
    task,
    files: files ?? [
      {
        path: 'skills/refund-ops/SKILL.md',
        before: '# refund-ops\n\nKeep this heading.\n',
        after: '# refund-ops\n\nKeep this heading.\n',
      },
      {
        path: 'tools/refund-calc/real.js',
        before: 'input.amount',
        after: 'input.amount * 2',
      },
    ],
    revision: 1,
    at: 10,
  });
}

describe('unifiedDiff', () => {
  it('produces a modified-file diff that the real DiffParser accepts', () => {
    const diff = unifiedDiff(
      'src/app.ts',
      'const a = 1;\nconst b = 2;\n',
      'const a = 1;\nconst b = 3;\n',
    );
    expect(diff).toContain('--- a/src/app.ts');
    expect(diff).toContain('+++ b/src/app.ts');
    expect(diff).toContain('-const b = 2;');
    expect(diff).toContain('+const b = 3;');
    expect(hookParses(diff, 'src/app.ts', 'modified')).toBe(true);
  });

  it('marks a new file with /dev/null, a new file mode and the added change type', () => {
    const diff = unifiedDiff('new.ts', null, 'export const x = 1;');
    expect(diff).toContain('new file mode 100644');
    expect(diff).toContain('--- /dev/null');
    expect(diff).toContain('@@ -0,0 +1,1 @@');
    expect(hookParses(diff, 'new.ts', 'added')).toBe(true);
  });

  it('marks a deleted file with /dev/null on the new side and the deleted change type', () => {
    const diff = unifiedDiff('gone.ts', 'export const x = 1;\n', null);
    expect(diff).toContain('deleted file mode 100644');
    expect(diff).toContain('+++ /dev/null');
    expect(hookParses(diff, 'gone.ts', 'deleted')).toBe(true);
  });

  it('returns a header only when nothing changed and splits distant hunks', () => {
    const unchanged = unifiedDiff('same.ts', 'a\nb\n', 'a\nb\n');
    expect(unchanged).not.toContain('@@');
    const before = Array.from({ length: 10 }, (_, index) => `line-${index}`);
    const after = [...before];
    after[0] = 'changed-top';
    after[9] = 'changed-bottom';
    const diff = unifiedDiff('many.ts', before.join('\n'), after.join('\n'), { context: 1 });
    expect(diff.match(/^@@/gm)).toHaveLength(2);
    expect(hookParses(diff, 'many.ts', 'modified')).toBe(true);
  });

  it('falls back to a whole-file replacement above the LCS cell ceiling', () => {
    const size = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 1;
    const before = Array.from({ length: size }, (_, index) => `old-${index}`).join('\n');
    const after = Array.from({ length: size }, (_, index) => `new-${index}`).join('\n');
    const diff = unifiedDiff('huge.ts', before, after);
    expect(diff).toContain('-old-0');
    expect(diff).toContain('+new-0');
    expect(diff).not.toContain(' ctx');
  });
});

function hookParses(diff: string, path: string, changeType: string): boolean {
  const parsed = new DiffParser().parseUnifiedDiff(diff);
  return (
    parsed.length === 1 && parsed[0]?.filePath === path && parsed[0]?.changeType === changeType
  );
}

describe('HitlReviewHook — snapshot and accessors', () => {
  it('stores real parsed diffs for modified and added files', () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const review = hook.open({
      changeSet: { id: 'cs-parse', annotations: [] },
      task: hook.hub.open({ id: 'parse-task', kind: 'artifact-review' }),
      files: [
        { path: 'src/a.ts', before: 'const a = 1;\n', after: 'const a = 2;\n', role: 'source' },
        { path: 'src/b.ts', before: null, after: 'export const b = 1;\n' },
      ],
      revision: 1,
      at: 7,
    });
    expect(review.files).toHaveLength(2);
    expect(review.files[0]?.parsed[0]?.filePath).toBe('src/a.ts');
    expect(review.files[0]?.parsed[0]?.changeType).toBe('modified');
    expect(review.files[0]?.parsed[0]?.ranges.length).toBeGreaterThanOrEqual(1);
    expect(review.files[0]?.role).toBe('source');
    expect(review.files[1]?.parsed[0]?.changeType).toBe('added');
    expect(review.files[0]?.diff).toContain('-const a = 1;');
    expect(hook.parsedDiffs('parse-task')[0]?.diff).toContain('+const a = 2;');
  });

  it('treats a missing after body as empty when snapshotting a file', () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const review = hook.open({
      task: hook.hub.open({ id: 'empty-after', kind: 'artifact-review' }),
      files: [{ path: 'empty.ts', before: 'old' }],
      revision: 1,
      at: 0,
    });
    expect(review.files[0]?.after).toBe('');
    expect(review.files[0]?.diff).toContain('+++ b/empty.ts');
  });

  it('throws a named error for unknown reviews and requires a task id', async () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    expect(await codeOf(() => hook.reviewForTask('missing'))).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(await codeOf(() => hook.parsedDiffs('missing'))).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(
      await codeOf(() =>
        hook.open({
          task: { id: '', kind: 'artifact-review' },
          files: [],
          revision: 1,
          at: 0,
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
  });

  it('finds a review by change set and revision', () => {
    const hub = new HitlHub();
    const hook = new HitlReviewHook({ hub });
    const changeSet = { id: 'shared-cs', annotations: [] };
    const first = hook.open({
      changeSet,
      task: hub.open({ id: 'rev-1', kind: 'artifact-review' }),
      files: [{ path: 'a.ts', before: 'a', after: 'b' }],
      revision: 1,
      at: 1,
    });
    const second = hook.open({
      changeSet,
      task: hub.open({ id: 'rev-2', kind: 'artifact-review' }),
      files: [{ path: 'a.ts', before: 'b', after: 'c' }],
      revision: 2,
      at: 2,
    });
    expect(hook.reviewForChangeSet('shared-cs')).toBe(second);
    expect(hook.reviewForChangeSet('shared-cs', 1)).toBe(first);
    expect(hook.reviewForChangeSet('shared-cs', 9)).toBeUndefined();
    expect(hook.reviewForChangeSet('unknown')).toBeUndefined();
  });

  it('opens a review without a change set and still supports regeneration', () => {
    const hub = new HitlHub();
    const hook = new HitlReviewHook({ hub });
    const review = hook.open({
      task: hub.open({ id: 'detached', kind: 'artifact-review' }),
      files: [{ path: 'a.ts', before: 'old', after: 'new' }],
      revision: 3,
      at: 0,
    });
    expect(review.changeSetId).toBeNull();
    const request = hook.regenerationRequest('detached');
    expect(request.changeSetId).toBeNull();
    expect(request.text).toContain('Revise revision 3 of change set detached.');
    expect(request.annotations).toEqual([]);
  });
});

describe('HitlReviewHook — annotation validation', () => {
  function setup(): { hook: HitlReviewHook; review: HitlReviewRecord } {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const review = makeReview(hook);
    return { hook, review };
  }

  it('rejects non-objects, missing bodies, unknown paths, bad ranges and invented quotes', () => {
    const { hook, review } = setup();
    const invalid = [
      null,
      [],
      { body: '   ' },
      { path: 'nope.ts', startLine: 1, endLine: 1, quote: 'x', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 1, endLine: 1, quote: 'nope', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 0, endLine: 1, quote: 'nope', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 2, endLine: 1, quote: 'x', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 1, endLine: 99, quote: 'x', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 1.5, endLine: 1, quote: 'x', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: '1', endLine: 1, quote: 'x', body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 1, endLine: 1, quote: 7, body: 'x' },
      { path: 'tools/refund-calc/real.js', startLine: 1, endLine: 1, quote: '', body: 'x' },
      {
        path: 'tools/refund-calc/real.js',
        startLine: 1,
        endLine: 1,
        quote: 'input.amount * 2',
        body: 'x',
        suggestion: 4,
      },
    ];
    for (const candidate of invalid) {
      expect(() => hook.validateAnnotation(candidate, review)).toThrow(HitlError);
    }
  });

  it('accepts a quote that occurs in the reviewed revision and derives a missing quote from lines', () => {
    const { hook, review } = setup();
    expect(
      hook.validateAnnotation(
        {
          path: 'tools/refund-calc/real.js',
          startLine: 1,
          endLine: 1,
          quote: 'input.amount * 2',
          body: 'clamp the input',
          suggestion: 'Math.max(0, input.amount) * 2',
        },
        review,
      ),
    ).toBeUndefined();
    expect(() =>
      hook.validateAnnotation(
        { path: 'tools/refund-calc/real.js', body: 'no line fields' },
        review,
      ),
    ).not.toThrow();
  });
});

describe('HitlReviewHook — migration and relocation', () => {
  it('carries an annotation whose quote moved below an insertion using the real positioner', () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const after = 'guard one\nguard two\nguard three\nalpha\nconst total = compute(a, b);\nomega';
    const outcomes = hook.migrateAnnotations(
      [
        {
          id: 'ann_old',
          path: 'src/math.ts',
          startLine: 2,
          endLine: 2,
          quote: 'const total = compute(a, b);',
          body: 'guard overflow',
        },
      ],
      [{ path: 'src/math.ts', after }],
    );
    expect(outcomes).toEqual([
      {
        annotationId: 'ann_old',
        status: 'carried',
        startLine: 5,
        endLine: 5,
        positionMethod: 'heuristic',
        positionConfidence: 1.0,
      },
    ]);
  });

  it('marks an annotation orphaned when the file was removed or the quote vanished', () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const outcomes = hook.migrateAnnotations(
      [
        { path: 'removed.ts', startLine: 4, endLine: 4, quote: 'gone', body: 'a', id: 'a1' },
        { path: 'changed.ts', startLine: 2, endLine: 2, quote: 'vanished', body: 'b', id: 'a2' },
        { path: 'changed.ts', startLine: 1, endLine: 1, quote: '', body: 'c' },
        { path: 'blank.ts', startLine: 1, endLine: 1, quote: 'anything', body: 'd', id: 'a3' },
      ],
      [{ path: 'changed.ts', after: 'line one\nline two\n' }, { path: 'blank.ts' }],
    );
    expect(outcomes[0]).toEqual({
      annotationId: 'a1',
      status: 'orphaned',
      reason: 'file-removed',
      startLine: 4,
      endLine: 4,
    });
    expect(outcomes[1]).toMatchObject({
      annotationId: 'a2',
      status: 'orphaned',
      reason: 'quote-missing',
      positionMethod: 'fallback',
      positionConfidence: 0.2,
    });
    expect(outcomes[2]).toMatchObject({
      annotationId: 'changed.ts:1',
      status: 'orphaned',
      reason: 'quote-missing',
    });
    expect(outcomes[3]).toMatchObject({
      annotationId: 'a3',
      status: 'orphaned',
      reason: 'quote-missing',
    });
  });

  it('marks a vanished quote orphaned with the positioner fallback fields on revision open', async () => {
    const service = new HitlService();
    const first = service.openReviewTask({
      task: { id: 'quote-r1', kind: 'artifact-review', at: 1 },
      changeSet: { id: 'quote-cs', annotations: [] },
      files: [{ path: 'a.ts', before: 'old', after: 'keep me\nchange me' }],
    });
    await service.hub.answer('quote-r1', {
      answerId: 'q-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:a',
      at: 2,
      annotations: [{ path: 'a.ts', startLine: 2, endLine: 2, quote: 'change me', body: 'fix' }],
    });
    const second = service.openReviewTask({
      task: { id: 'quote-r2', kind: 'artifact-review', revision: 2, at: 3 },
      changeSet: first.changeSet,
      previousRevision: 1,
      files: [{ path: 'a.ts', before: 'keep me\nchange me', after: 'keep me\nrewritten' }],
    });
    expect(second.review.annotations[0]).toMatchObject({
      status: 'orphaned',
      orphanReason: 'quote-missing',
      reason: 'quote-missing',
      positionMethod: 'heuristic',
    });
    expect(typeof second.review.annotations[0]?.positionConfidence).toBe('number');
  });

  it('opens a first revision with previousRevision against an empty change-set history', () => {
    const hub = new HitlHub();
    const hook = new HitlReviewHook({ hub });
    const review = hook.open({
      changeSet: { id: 'fresh-cs', annotations: [] },
      task: hub.open({ id: 'fresh-r1', kind: 'artifact-review' }),
      files: [{ path: 'a.ts', before: 'a', after: 'b' }],
      revision: 1,
      at: 0,
      previousRevision: 1,
    });
    expect(review.annotations).toEqual([]);
  });

  it('relocates exactly when the quote stays at its claimed line', () => {
    const hook = new HitlReviewHook({ hub: new HitlHub() });
    const carried = hook.relocate(
      { id: 'exact', path: 'a.ts', startLine: 1, endLine: 1, quote: 'const a = 1;', body: 'x' },
      'const a = 1;\nconst b = 2;',
    );
    expect(carried).toMatchObject({
      status: 'carried',
      startLine: 1,
      endLine: 1,
      positionMethod: 'exact',
      positionConfidence: 1.0,
    });
    const missing = hook.relocate(
      { path: 'a.ts', startLine: 1, endLine: 1, quote: 'absent', body: 'x' },
      'const a = 1;',
    );
    expect(missing).toMatchObject({ status: 'orphaned', reason: 'quote-missing' });
    const bare = hook.relocate({ path: 'a.ts', startLine: 1, endLine: 1 }, 'const a = 1;');
    expect(bare).toMatchObject({ status: 'orphaned', reason: 'quote-missing' });
  });

  it('keeps a carried annotation and an orphaned file-removed annotation in the next revision', async () => {
    const service = new HitlService();
    const first = service.openReviewTask({
      task: { id: 'rev-one', kind: 'artifact-review', at: 100 },
      changeSet: { id: 'cs-flow', annotations: [] },
      files: [
        {
          path: 'skills/SKILL.md',
          before: '# skill\n\nOld line\n',
          after: '# skill\n\nKeep this heading.\n',
        },
        {
          path: 'tools/docs/README.md',
          before: '# tool\n\nLine A\nLine B\n',
          after: '# tool\n\nLine A\nLine B\n',
        },
      ],
    });
    await service.hub.answer('rev-one', {
      answerId: 'rc-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:reviewer',
      at: 110,
      annotations: [
        {
          path: 'skills/SKILL.md',
          startLine: 3,
          endLine: 3,
          quote: 'Keep this heading.',
          body: 'keep the heading',
        },
        {
          path: 'tools/docs/README.md',
          startLine: 4,
          endLine: 4,
          quote: 'Line B',
          body: 'this line goes away',
        },
      ],
    });
    expect(first.review.decisions).toHaveLength(1);
    const second = service.openReviewTask({
      task: { id: 'rev-two', kind: 'artifact-review', revision: 2, at: 120 },
      changeSet: first.changeSet,
      previousRevision: 1,
      files: [
        {
          path: 'skills/SKILL.md',
          before: '# skill\n\nKeep this heading.\n',
          after: '# skill\n\nInserted.\n\nKeep this heading.\n',
        },
      ],
    });
    expect(second.review.annotations).toHaveLength(2);
    const carried = second.review.annotations.find((item) => item.path === 'skills/SKILL.md');
    const orphaned = second.review.annotations.find((item) => item.path === 'tools/docs/README.md');
    expect(carried).toMatchObject({ status: 'carried', startLine: 5, carriedFrom: 'ann_1' });
    expect(orphaned).toMatchObject({
      status: 'orphaned',
      orphanReason: 'file-removed',
      reason: 'file-removed',
      carriedFrom: 'ann_2',
    });
  });
});

describe('HitlReviewHook — answer acceptance and decision log', () => {
  it('validates every annotation before storing any and leaves the decision log untouched on refusal', async () => {
    const service = new HitlService();
    const { changeSet, review } = service.openReviewTask({
      task: { id: 'txn', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'line one\nline two' }],
    });
    const refused = await codeOf(() =>
      service.hub.answer('txn', {
        answerId: 'bad',
        revision: 1,
        verdict: 'request-changes',
        by: 'human:a',
        at: 5,
        annotations: [
          { path: 'a.ts', startLine: 1, endLine: 1, quote: 'line one', body: 'ok' },
          { path: 'a.ts', startLine: 1, endLine: 1, quote: 'invented', body: 'bad' },
        ],
      }),
    );
    expect(refused).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(review.annotations).toHaveLength(0);
    expect(review.decisions).toHaveLength(0);
    expect(changeSet.annotations).toHaveLength(0);
    expect(service.hub.get('txn').status).toBe('open');
    expect(
      await codeOf(() =>
        service.hub.answer('txn', {
          answerId: 'ok',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBeNull();
    expect(review.decisions).toEqual([
      { answerId: 'ok', verdict: 'approve', by: 'human:a', at: 0, annotations: 0 },
    ]);
  });

  it('stores normalized annotations, mirrors them to the change set and logs a replay once', async () => {
    const service = new HitlService();
    const { changeSet } = service.openReviewTask({
      task: { id: 'accept', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'line one\nline two\n' }],
    });
    const body = {
      answerId: 'a-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:a',
      at: 8,
      annotations: [
        {
          path: 'a.ts',
          startLine: 2,
          endLine: 2,
          quote: 'line two',
          body: 'explain this',
          suggestion: 'return two;',
          side: 'old',
          source: 'linter',
        },
      ],
    };
    const first = await service.hub.answer('accept', body);
    const replay = await service.hub.answer('accept', body);
    expect(first.duplicate).toBe(false);
    expect(replay.duplicate).toBe(true);
    expect(changeSet.annotations).toHaveLength(1);
    expect(changeSet.annotations[0]).toMatchObject({
      path: 'a.ts',
      side: 'old',
      quote: 'line two',
      body: 'explain this',
      suggestion: 'return two;',
      source: 'linter',
      author: 'human:a',
      status: 'open',
    });
    expect(changeSet.annotations[0]?.suggestion).toBe('return two;');
  });

  it('derives the quote from the selected lines and defaults side, source and suggestion', async () => {
    const service = new HitlService();
    const { review } = service.openReviewTask({
      task: { id: 'derive', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'alpha\nbeta' }],
    });
    await service.hub.answer('derive', {
      answerId: 'd1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:a',
      at: 3,
      annotations: [{ path: 'a.ts', body: 'no lines or quote' }],
    });
    expect(review.annotations[0]).toMatchObject({
      startLine: 1,
      endLine: 1,
      quote: 'alpha',
      side: 'new',
      source: 'human',
      suggestion: null,
    });
  });

  it('refuses annotations on a task with no review and accepts a plain answer without one', async () => {
    const service = new HitlService();
    service.hub.open({
      id: 'plain',
      kind: 'signoff',
      decisionSchema: {
        allowed: ['approve', 'request-changes'],
        annotationsRequiredFor: ['request-changes'],
      },
    });
    expect(
      await codeOf(() =>
        service.hub.answer('plain', {
          answerId: 'p1',
          revision: 1,
          verdict: 'request-changes',
          by: 'human:a',
          annotations: [{ path: 'a.ts', startLine: 1, endLine: 1, quote: 'x', body: 'x' }],
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(service.hub.get('plain').status).toBe('open');
    expect(
      await codeOf(() =>
        service.hub.answer('plain', {
          answerId: 'p2',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBeNull();
    const task = service.hub.get('plain');
    const answer = {
      answerId: 'manual',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
      payload: {},
      comments: [],
      annotations: [],
      reason: null,
      at: 0,
      approvals: [],
    };
    expect(service.reviews.acceptAnnotations({ task, answer })).toEqual([]);
    expect(
      await codeOf(() =>
        service.reviews.acceptAnnotations({
          task,
          answer: {
            ...answer,
            annotations: [{ path: 'a.ts', startLine: 1, endLine: 1, quote: 'x', body: 'x' }],
          },
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(
      service.reviews.acceptAnnotations({
        task,
        answer: { ...answer, annotations: undefined as never },
      }),
    ).toEqual([]);
  });
});

describe('HitlReviewHook — external annotations and regeneration', () => {
  it('adds an external annotation tagged by source and emits AG-UI state and custom events', async () => {
    const service = new HitlService();
    const { review } = service.openReviewTask({
      task: { id: 'external', kind: 'artifact-review', at: 1 },
      files: [{ path: 'a.ts', before: 'old', after: 'const x = 1;\n' }],
    });
    const added = service.reviews.addExternalAnnotation('external', {
      path: 'a.ts',
      startLine: 1,
      endLine: 1,
      quote: 'const x = 1;',
      body: 'lint: prefer const',
      source: 'eslint',
      at: 44,
    });
    expect(added).toMatchObject({
      source: 'eslint',
      author: 'source:eslint',
      status: 'open',
      createdAt: 44,
    });
    expect(review.annotations).toHaveLength(1);
    const tail = service.hub.eventsOf('external').slice(-2);
    expect(tail.map((event) => event.type)).toEqual(['STATE_DELTA', 'CUSTOM']);
    expect(tail[1]?.['name']).toBe('on_annotation');
    expect(tail[1]?.['source']).toBe('eslint');
  });

  it('defaults external source, author, line range and at, and derives a missing quote', async () => {
    const service = new HitlService();
    service.openReviewTask({
      task: { id: 'external-default', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'alpha\nbeta' }],
    });
    const added = service.reviews.addExternalAnnotation('external-default', {
      path: 'a.ts',
      body: 'from ci',
      source: undefined,
      quote: undefined,
      suggestion: 'rename it',
      at: Number.NaN,
    } as never);
    expect(added).toMatchObject({
      source: 'external',
      author: 'source:external',
      quote: 'alpha',
      suggestion: 'rename it',
      startLine: 1,
      endLine: 1,
      createdAt: 0,
    });
    const authored = service.reviews.addExternalAnnotation('external-default', {
      path: 'a.ts',
      startLine: 2,
      endLine: 2,
      quote: 'beta',
      body: 'named author',
      author: 'tool:semgrep',
      source: 'semgrep',
      at: 9,
    });
    expect(authored.author).toBe('tool:semgrep');
    expect(authored.createdAt).toBe(9);
  });

  it('refuses external annotations for unknown, closed and reviewless tasks or bad annotations', async () => {
    const service = new HitlService();
    service.openReviewTask({
      task: { id: 'closed-ext', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'new' }],
    });
    expect(
      await codeOf(() =>
        service.reviews.addExternalAnnotation('missing', {
          path: 'a.ts',
          startLine: 1,
          endLine: 1,
          quote: 'new',
          body: 'x',
        }),
      ),
    ).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(
      await codeOf(() =>
        service.reviews.addExternalAnnotation('closed-ext', {
          path: 'nope',
          startLine: 1,
          endLine: 1,
          quote: 'x',
          body: 'x',
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    service.hub.open({ id: 'no-review', kind: 'signoff' });
    expect(
      await codeOf(() =>
        service.reviews.addExternalAnnotation('no-review', {
          path: 'a.ts',
          startLine: 1,
          endLine: 1,
          quote: 'x',
          body: 'x',
        }),
      ),
    ).toBe(HITL_ERRORS.TASK_UNKNOWN);
    await service.hub.answer('closed-ext', {
      answerId: 'done',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
    });
    expect(
      await codeOf(() =>
        service.reviews.addExternalAnnotation('closed-ext', {
          path: 'a.ts',
          startLine: 1,
          endLine: 1,
          quote: 'new',
          body: 'late',
        }),
      ),
    ).toBe(HITL_ERRORS.CLOSED);
  });

  it('builds a byte-identical regeneration request ordered by path, line and id', async () => {
    const service = new HitlService();
    const { review } = service.openReviewTask({
      task: { id: 'regen', kind: 'artifact-review', revision: 2, at: 9 },
      files: [
        { path: 'z.ts', before: 'old', after: 'z1\nz2\nz3' },
        { path: 'a.ts', before: 'old', after: 'a1\na2' },
      ],
    });
    await service.hub.answer('regen', {
      answerId: 'regen-answer',
      revision: 2,
      verdict: 'request-changes',
      by: 'human:a',
      at: 10,
      annotations: [
        { path: 'z.ts', startLine: 3, endLine: 3, quote: 'z3', body: 'third' },
        {
          path: 'a.ts',
          startLine: 2,
          endLine: 2,
          quote: 'a2',
          body: 'second',
          suggestion: 'use a1',
        },
        { path: 'a.ts', startLine: 1, endLine: 1, quote: 'a1', body: 'first' },
      ],
    });
    review.annotations.push(
      {
        id: 'ann_z',
        reviewId: 'regen',
        changeSetId: null,
        revision: 2,
        path: 'a.ts',
        side: 'new',
        startLine: 1,
        endLine: 1,
        quote: 'a1',
        body: 'tie z',
        suggestion: null,
        source: 'human',
        author: 'human:a',
        createdAt: 0,
        status: 'open',
      },
      {
        id: 'ann_a',
        reviewId: 'regen',
        changeSetId: null,
        revision: 2,
        path: 'a.ts',
        side: 'new',
        startLine: 1,
        endLine: 1,
        quote: 'a1',
        body: 'tie a',
        suggestion: null,
        source: 'human',
        author: 'human:a',
        createdAt: 0,
        status: 'open',
      },
    );
    // An orphan is excluded from the open-annotation request.
    review.annotations.push({
      id: 'ann_orphan',
      reviewId: 'regen',
      changeSetId: null,
      revision: 2,
      path: '0.ts',
      side: 'new',
      startLine: 1,
      endLine: 1,
      quote: 'old',
      body: 'orphan',
      suggestion: null,
      source: 'human',
      author: 'human:a',
      createdAt: 0,
      status: 'orphaned',
    });
    const first = service.reviews.regenerationRequest('regen');
    const second = service.reviews.regenerationRequest('regen');
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(
      first.annotations.map((item) => `${item.path}:${item.startLine}:${item.comment}`),
    ).toEqual(['a.ts:1:first', 'a.ts:1:tie a', 'a.ts:1:tie z', 'a.ts:2:second', 'z.ts:3:third']);
    expect(first.annotations[3]?.suggestion).toBe('use a1');
    expect(first.annotations[0]?.suggestion).toBeNull();
    expect(first.text).toContain('1. a.ts:1-1');
    expect(first.text).toContain('suggestion: use a1');
    expect(first.text).not.toContain('orphan');
    expect(first.instruction).toContain('Revise the generated skill and tool files');
  });
});

describe('HitlService — composition', () => {
  it('creates a default change set, chains an existing decision listener and exposes it by task', async () => {
    const calls: string[] = [];
    const hub = new HitlHub({
      onDecision: () => {
        calls.push('previous');
      },
    });
    const service = new HitlService({ hub });
    const opened = service.openReviewTask({
      task: { id: 'service-task', kind: 'artifact-review' },
      files: [{ path: 'a.ts', before: 'old', after: 'new' }],
    });
    expect(opened.changeSet.id).toBe('service-task');
    expect(service.changeSetForTask('service-task')).toBe(opened.changeSet);
    expect(service.changeSetForTask('missing')).toBeUndefined();
    await service.hub.answer('service-task', {
      answerId: 's1',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
    });
    expect(calls).toEqual(['previous']);
    expect(opened.review.decisions).toHaveLength(1);
  });

  it('accepts injected review hook and repairs a change set without annotations', () => {
    const hub = new HitlHub();
    const reviews = new HitlReviewHook({ hub });
    const service = new HitlService({ hub, reviews });
    expect(service.reviews).toBe(reviews);
    const opened = service.openReviewTask({
      task: { id: 'injected', kind: 'artifact-review' },
      changeSet: { id: 'no-annotations' } as never,
      files: [{ path: 'a.ts', before: 'a', after: 'b' }],
    });
    expect(opened.changeSet.annotations).toEqual([]);
  });
});
