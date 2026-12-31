import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { fetchHitlReview, fetchHitlTask, fetchHitlTasks, submitHitlAnswer } from '../api/hitl';

import type {
  HitlReview,
  HitlReviewAnnotation,
  HitlReviewSnapshotFile,
  HitlTask,
  HitlTaskStatus,
} from '../api/hitl';

// ---------------------------------------------------------------------------
// Pure diff and schema helpers (exported for direct testing)
// ---------------------------------------------------------------------------

export interface DiffRow {
  kind: 'meta' | 'hunk' | 'ctx' | 'add' | 'del';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface SplitDiffRow {
  left: DiffRow | null;
  right: DiffRow | null;
}

export interface LocalAnnotation {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  quote: string;
  body: string;
  suggestion: string | null;
  source: string;
  author: string;
}

/** Selected new-file line, and the anchor a shift-click extends from. */
export interface SelectionRange {
  anchor: number;
  startLine: number;
  endLine: number;
}

/** Parse a unified diff into renderable rows with old and new line numbers. */
export function parseDiffRows(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      rows.push({ kind: 'hunk', text: line, oldLine: null, newLine: null });
      continue;
    }
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('index ')
    ) {
      rows.push({ kind: 'meta', text: line, oldLine: null, newLine: null });
      continue;
    }
    if (line.startsWith('+')) {
      rows.push({ kind: 'add', text: line.slice(1), oldLine: null, newLine });
      newLine++;
      continue;
    }
    if (line.startsWith('-')) {
      rows.push({ kind: 'del', text: line.slice(1), oldLine, newLine: null });
      oldLine++;
      continue;
    }
    if (line.startsWith(' ')) {
      rows.push({ kind: 'ctx', text: line.slice(1), oldLine, newLine });
      oldLine++;
      newLine++;
    }
  }
  return rows;
}

/** Pair deletions and additions into side-by-side rows while keeping context fixed. */
export function toSplitRows(rows: DiffRow[]): SplitDiffRow[] {
  const split: SplitDiffRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    if (row.kind === 'hunk' || row.kind === 'meta' || row.kind === 'ctx') {
      split.push({ left: row, right: row });
      index++;
      continue;
    }
    const deletions: DiffRow[] = [];
    const additions: DiffRow[] = [];
    while (index < rows.length && (rows[index]!.kind === 'del' || rows[index]!.kind === 'add')) {
      const changed = rows[index]!;
      if (changed.kind === 'del') deletions.push(changed);
      else additions.push(changed);
      index++;
    }
    const count = Math.max(deletions.length, additions.length);
    for (let i = 0; i < count; i++) {
      split.push({ left: deletions[i] ?? null, right: additions[i] ?? null });
    }
  }
  return split;
}

/** Quote the selected new-file lines; quotes are the anchor of record. */
export function deriveQuote(
  file: HitlReviewSnapshotFile,
  startLine: number,
  endLine: number,
): string {
  return file.after
    .split('\n')
    .slice(startLine - 1, endLine)
    .join('\n');
}

/** A deterministic OpenUI-like preview rendered only from the task object and its review. */
export function buildOpenUiPreview(task: HitlTask, review: HitlReview | null): string {
  const lines = [
    `Card(${JSON.stringify(task.title)}) {`,
    `  Badge(${JSON.stringify(task.kind)})`,
    `  Text(${JSON.stringify(`Revision ${task.revision} · ${task.status}`)})`,
    `  Text(${JSON.stringify(`Requested by ${task.requestedBy ?? 'unknown'}`)})`,
  ];
  for (const file of review?.files ?? []) {
    lines.push(`  File(${JSON.stringify(file.path)})`);
  }
  lines.push(
    `  DecisionSchema(allowed: [${task.decisionSchema.allowed.map((item) => JSON.stringify(item)).join(', ')}])`,
  );
  lines.push(`  Prompt(${JSON.stringify(task.prompt)})`);
  lines.push('}');
  return lines.join('\n');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusLabel(status: HitlTaskStatus): string {
  return status;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface HitlReviewPanelProps {
  apiBase?: string;
  reviewer?: string;
  /** The task a link names, or null for a bare tab (which falls back to the first task in the list). */
  initialTaskId?: string | null;
  /** Reports the task a reader picks so the shell can carry the selection in the address bar. */
  onTaskSelect?: (taskId: string) => void;
}

const HitlReviewPanel: React.FC<HitlReviewPanelProps> = ({
  apiBase = '/api/v1',
  reviewer = 'human:reviewer',
  initialTaskId,
  onTaskSelect,
}) => {
  const [tasks, setTasks] = useState<HitlTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId ?? null);
  const [task, setTask] = useState<HitlTask | null>(null);
  const [review, setReview] = useState<HitlReview | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<HitlReviewAnnotation[]>([]);
  const [localAnnotations, setLocalAnnotations] = useState<LocalAnnotation[]>([]);
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<SelectionRange | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [draftSuggestion, setDraftSuggestion] = useState('');
  const [reviewedFiles, setReviewedFiles] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [streamStatus, setStreamStatus] = useState<'idle' | 'live' | 'closed'>('idle');
  const answerCounter = useRef(0);
  const localCounter = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setTasksLoading(true);
    setListError(null);
    fetchHitlTasks(apiBase)
      .then((list) => {
        if (cancelled) return;
        setTasks(list);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setListError(errorMessage(loadError));
      })
      .finally(() => {
        if (!cancelled) setTasksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase]);

  // **The selected task is view state.** A link that names a task selects it, and a bare tab falls back to the
  // first task in the list, so the address bar and the review body cannot disagree. A pick reports the task to the
  // shell (which rebuilds the hash) and moves the selection at once, so a panel mounted without a shell stays live.
  const defaultTaskId = tasks[0]?.id ?? null;
  useEffect(() => {
    setSelectedTaskId(initialTaskId ?? defaultTaskId);
  }, [initialTaskId, defaultTaskId]);

  const selectTask = (taskId: string): void => {
    setSelectedTaskId(taskId);
    onTaskSelect?.(taskId);
  };

  useEffect(() => {
    if (!selectedTaskId) {
      setTask(null);
      setReview(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setError(null);
    setNotice(null);
    setSelectedRange(null);
    setDraftBody('');
    setDraftSuggestion('');
    setLocalAnnotations([]);
    setReviewedFiles(new Set());
    const taskRequest = fetchHitlTask(apiBase, selectedTaskId)
      .then((value) => ({ ok: true as const, value }))
      .catch((taskError: unknown) => ({ ok: false as const, error: taskError }));
    const reviewRequest = fetchHitlReview(apiBase, selectedTaskId)
      .then((value) => ({ ok: true as const, value }))
      .catch((reviewError: unknown) => ({ ok: false as const, error: reviewError }));
    void Promise.all([taskRequest, reviewRequest]).then(([taskResult, reviewResult]) => {
      if (cancelled) return;
      if (!taskResult.ok) {
        setTask(null);
        setReview(null);
        setAnnotations([]);
        setError(errorMessage(taskResult.error));
        setDetailLoading(false);
        return;
      }
      setTask(taskResult.value);
      if (reviewResult.ok) {
        setReview(reviewResult.value);
        setAnnotations(reviewResult.value.annotations);
        setActiveFilePath(reviewResult.value.files[0]?.path ?? null);
        setViewMode('unified');
      } else {
        setReview(null);
        setAnnotations([]);
        setActiveFilePath(null);
      }
      setDetailLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [apiBase, selectedTaskId]);

  useEffect(() => {
    if (!selectedTaskId || !task) {
      setStreamStatus('idle');
      return;
    }
    if (task.status !== 'open') {
      setStreamStatus('closed');
      return;
    }
    if (typeof EventSource === 'undefined') {
      setStreamStatus('idle');
      return;
    }
    const url = `${apiBase.replace(/\/+$/, '')}/hitl/tasks/${encodeURIComponent(selectedTaskId)}/events`;
    const source = new EventSource(url);
    setStreamStatus('live');
    const handleCustom = (rawEvent: Event): void => {
      const event = rawEvent as MessageEvent<string>;
      try {
        const data = JSON.parse(String(event.data)) as {
          name?: string;
          annotation?: HitlReviewAnnotation;
          answer?: { verdict?: string };
        };
        if (data.name === 'on_annotation' && data.annotation) {
          const annotation = data.annotation;
          setAnnotations((previous) =>
            previous.some((item) => item.id === annotation.id)
              ? previous
              : [...previous, annotation],
          );
        }
        if (data.name === 'on_answer') {
          // The stream only exists while a task snapshot is loaded, so the previous value is always a task.
          setTask((previous) => ({
            ...(previous as HitlTask),
            status: 'answered',
            answer: null,
          }));
          setStreamStatus('closed');
        }
      } catch {
        // A malformed event is ignored; the task snapshot remains the source of truth.
      }
    };
    const handleFinished = (rawEvent: Event): void => {
      const event = rawEvent as MessageEvent<string>;
      try {
        const data = JSON.parse(String(event.data)) as { result?: string };
        setTask((previous) => {
          // The stream only exists while a task snapshot is loaded, so the previous value is always a task.
          const nextStatus: HitlTaskStatus =
            data.result === 'expired'
              ? 'expired'
              : data.result === 'cancelled'
                ? 'cancelled'
                : 'answered';
          return { ...(previous as HitlTask), status: nextStatus };
        });
        setStreamStatus('closed');
      } catch {
        // Ignore malformed finish payloads.
      }
    };
    source.addEventListener('CUSTOM', handleCustom);
    source.addEventListener('RUN_FINISHED', handleFinished);
    return () => {
      source.removeEventListener?.('CUSTOM', handleCustom);
      source.removeEventListener?.('RUN_FINISHED', handleFinished);
      source.close();
    };
  }, [apiBase, selectedTaskId, task?.status]);

  const activeFile = useMemo(() => {
    if (!review) return null;
    return review.files.find((file) => file.path === activeFilePath) ?? review.files[0] ?? null;
  }, [activeFilePath, review]);

  const activeIndex =
    review && activeFile ? review.files.findIndex((file) => file.path === activeFile.path) : -1;
  const diffRows = useMemo(() => (activeFile ? parseDiffRows(activeFile.diff) : []), [activeFile]);
  const splitRows = useMemo(() => toSplitRows(diffRows), [diffRows]);
  const openUiPreview = task ? buildOpenUiPreview(task, review) : '';

  const resetSelection = useCallback(() => {
    setSelectedRange(null);
    setDraftBody('');
    setDraftSuggestion('');
  }, []);

  const selectFile = useCallback(
    (path: string) => {
      setActiveFilePath(path);
      resetSelection();
    },
    [resetSelection],
  );

  const selectLine = useCallback((newLine: number, shiftKey: boolean) => {
    setSelectedRange((previous) => {
      if (shiftKey && previous) {
        return {
          anchor: previous.anchor,
          startLine: Math.min(previous.anchor, newLine),
          endLine: Math.max(previous.anchor, newLine),
        };
      }
      return { anchor: newLine, startLine: newLine, endLine: newLine };
    });
  }, []);

  // Both file buttons are disabled at the ends of the list and only render while a review with an active file
  // exists, so the review document and the current path arrive as arguments rather than as re-checked state.
  const goToFile = useCallback(
    (reviewDoc: HitlReview, currentPath: string, offset: number) => {
      const nextIndex = Math.min(reviewDoc.files.length - 1, Math.max(0, activeIndex + offset));
      const nextFile = reviewDoc.files[nextIndex]!;
      selectFile(nextFile.path);
      if (offset > 0) {
        setReviewedFiles((previous) => new Set(previous).add(currentPath));
      }
    },
    [activeIndex, selectFile],
  );

  const toggleReviewed = useCallback((path: string) => {
    setReviewedFiles((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // The Add button renders only when a file, a selected range and a body all exist, so the draft is built from
  // explicit arguments and the only refusal left is a range whose quoted lines carry no text.
  const addDraft = useCallback(
    (file: HitlReviewSnapshotFile, range: SelectionRange) => {
      const quote = deriveQuote(file, range.startLine, range.endLine);
      if (quote.length === 0) {
        setError('The selected lines contain no quotable text.');
        return;
      }
      localCounter.current += 1;
      const suggestion = draftSuggestion.trim();
      const draft: LocalAnnotation = {
        id: `local-${localCounter.current}`,
        path: file.path,
        startLine: range.startLine,
        endLine: range.endLine,
        quote,
        body: draftBody.trim(),
        suggestion: suggestion.length > 0 ? suggestion : null,
        source: 'you',
        author: reviewer,
      };
      setLocalAnnotations((previous) => [...previous, draft]);
      setError(null);
      setDraftBody('');
      setDraftSuggestion('');
    },
    [draftBody, draftSuggestion, reviewer],
  );

  const removeDraft = useCallback((id: string) => {
    setLocalAnnotations((previous) => previous.filter((item) => item.id !== id));
  }, []);

  // Submit buttons are disabled while the task is closed or a submit is in flight, and Send feedback stays
  // disabled until a draft exists, so the task is passed in from the rendered header and the guards live in the
  // disabled state where the reader can see them.
  const submitAnswer = useCallback(
    async (currentTask: HitlTask, verdict: 'request-changes' | 'approve') => {
      answerCounter.current += 1;
      const answerId = `web-${currentTask.id}-${answerCounter.current}`;
      setSubmitting(true);
      setError(null);
      try {
        const response = await submitHitlAnswer(apiBase, currentTask.id, {
          answerId,
          revision: currentTask.revision,
          verdict,
          by: reviewer,
          ...(verdict === 'request-changes'
            ? {
                annotations: localAnnotations.map((annotation) => ({
                  path: annotation.path,
                  startLine: annotation.startLine,
                  endLine: annotation.endLine,
                  quote: annotation.quote,
                  body: annotation.body,
                  suggestion: annotation.suggestion,
                })),
              }
            : {}),
        });
        setTask(response.task);
        if (verdict === 'request-changes') {
          const accepted: HitlReviewAnnotation[] = localAnnotations.map((annotation, index) => ({
            id: `answer-${answerId}-${index}`,
            path: annotation.path,
            startLine: annotation.startLine,
            endLine: annotation.endLine,
            quote: annotation.quote,
            body: annotation.body,
            suggestion: annotation.suggestion,
            source: 'human',
            author: reviewer,
            createdAt: currentTask.createdAt + 1,
            status: 'open',
          }));
          setAnnotations((previous) => [...previous, ...accepted]);
        }
        setLocalAnnotations([]);
        setStreamStatus('closed');
        setNotice(
          verdict === 'approve'
            ? 'Approved. The task is closed.'
            : 'Feedback sent. The task is closed and the generator can regenerate.',
        );
      } catch (submitError: unknown) {
        setError(errorMessage(submitError));
      } finally {
        setSubmitting(false);
      }
    },
    [apiBase, localAnnotations, reviewer],
  );

  const isClosed = task !== null && task.status !== 'open';
  const draftTarget =
    activeFile !== null && selectedRange !== null && draftBody.trim().length > 0
      ? { file: activeFile, range: selectedRange }
      : null;
  const canSendFeedback = !isClosed && !submitting && localAnnotations.length > 0;

  return (
    <div className="hitl-review-panel" data-testid="hitl-review-panel">
      <aside className="hitl-task-list">
        <div className="hitl-sidebar-header">
          <h3>HITL Review</h3>
          <span className="badge">{tasks.length}</span>
        </div>
        {tasksLoading && <div className="loading">Loading review tasks…</div>}
        {listError && (
          <div className="error-banner" role="alert">
            {listError}
          </div>
        )}
        {!tasksLoading && !listError && tasks.length === 0 && (
          <p className="text-muted">No HITL tasks are waiting for review.</p>
        )}
        <ul className="hitl-task-items">
          {tasks.map((item) => (
            <li key={item.id}>
              <button
                className={`hitl-task-item ${item.id === selectedTaskId ? 'active' : ''}`}
                onClick={() => selectTask(item.id)}
              >
                <span className="hitl-task-title">{item.title}</span>
                <span className={`hitl-status hitl-status-${item.status}`}>
                  {statusLabel(item.status)}
                </span>
                <span className="hitl-task-meta">
                  {item.kind} · rev {item.revision}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="hitl-review-main">
        {detailLoading && <div className="loading">Loading task snapshot…</div>}
        {!detailLoading && !task && !error && (
          <div className="empty-state">
            <h3>Inline review</h3>
            <p className="text-muted">Select a HITL task to review its revision and annotations.</p>
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="hitl-notice" role="status">
            {notice}
          </div>
        )}

        {task && !detailLoading && (
          <>
            <header className="hitl-task-header">
              <div>
                <h2>{task.title}</h2>
                <div className="hitl-task-meta-row">
                  <span className="repo-badge">{task.kind}</span>
                  <span className={`hitl-status hitl-status-${task.status}`}>{task.status}</span>
                  <span className="repo-badge">rev {task.revision}</span>
                  {task.requestedBy && <span className="repo-badge">{task.requestedBy}</span>}
                  <span className="stream-badge">{streamStatus}</span>
                </div>
              </div>
            </header>

            {!review && (
              <div className="hitl-no-review">
                <p>This task has no diff review document.</p>
                <p className="text-muted">Decision schema: {JSON.stringify(task.decisionSchema)}</p>
              </div>
            )}

            {review && activeFile && (
              <>
                <div className="hitl-review-toolbar">
                  <div className="hitl-mode-toggle" role="group" aria-label="Diff view mode">
                    <button
                      className={viewMode === 'unified' ? 'active' : ''}
                      onClick={() => setViewMode('unified')}
                    >
                      Unified
                    </button>
                    <button
                      className={viewMode === 'split' ? 'active' : ''}
                      onClick={() => setViewMode('split')}
                    >
                      Side-by-side
                    </button>
                  </div>
                  <div className="hitl-guided">
                    <span>
                      Guided review: file {activeIndex + 1} of {review.files.length}
                    </span>
                    <button
                      className="btn-secondary"
                      disabled={activeIndex <= 0}
                      onClick={() => goToFile(review, activeFile.path, -1)}
                    >
                      Previous file
                    </button>
                    <button
                      className="btn-secondary"
                      disabled={activeIndex >= review.files.length - 1}
                      onClick={() => goToFile(review, activeFile.path, 1)}
                    >
                      Next file
                    </button>
                    <label className="hitl-checkbox">
                      <input
                        type="checkbox"
                        checked={reviewedFiles.has(activeFile.path)}
                        onChange={() => toggleReviewed(activeFile.path)}
                      />
                      Mark reviewed
                    </label>
                  </div>
                </div>

                <div className="hitl-review-body">
                  <nav className="hitl-file-tree" aria-label="Changed files">
                    <h4>Files ({review.files.length})</h4>
                    {review.files.map((file) => {
                      const fileAnnotations = annotations.filter(
                        (annotation) => annotation.path === file.path,
                      ).length;
                      const type = file.diff.includes('new file mode')
                        ? 'added'
                        : file.diff.includes('deleted file mode')
                          ? 'deleted'
                          : 'modified';
                      return (
                        <button
                          key={file.path}
                          className={`hitl-file-item ${file.path === activeFile.path ? 'active' : ''}`}
                          onClick={() => selectFile(file.path)}
                        >
                          <span className={`hitl-file-type hitl-file-type-${type}`}>{type[0]}</span>
                          <span className="hitl-file-path">{file.path}</span>
                          {reviewedFiles.has(file.path) && (
                            <span className="hitl-reviewed-mark">✓</span>
                          )}
                          {fileAnnotations > 0 && (
                            <span className="hitl-annotation-count">{fileAnnotations}</span>
                          )}
                        </button>
                      );
                    })}
                  </nav>

                  <div className="hitl-diff-pane">
                    <div className="hitl-diff-heading">
                      <span className="repo-badge">{activeFile.path}</span>
                      <span className="text-muted">
                        {viewMode === 'unified' ? 'Unified diff' : 'Side-by-side diff'}
                      </span>
                    </div>

                    {viewMode === 'unified' ? (
                      <div className="hitl-diff-table" data-testid="unified-diff">
                        {diffRows.map((row, index) => {
                          if (row.kind === 'meta') {
                            return (
                              <div key={index} className="diff-row diff-row-meta">
                                {row.text}
                              </div>
                            );
                          }
                          if (row.kind === 'hunk') {
                            return (
                              <div key={index} className="diff-row diff-row-hunk">
                                {row.text}
                              </div>
                            );
                          }
                          const selected =
                            row.newLine !== null &&
                            selectedRange !== null &&
                            row.newLine >= selectedRange.startLine &&
                            row.newLine <= selectedRange.endLine;
                          return (
                            <button
                              key={index}
                              type="button"
                              className={`diff-row diff-row-${row.kind} ${selected ? 'selected' : ''}`}
                              aria-pressed={selected}
                              data-testid={
                                row.newLine === null
                                  ? `diff-old-line-${String(row.oldLine)}`
                                  : `diff-line-${row.newLine}`
                              }
                              onClick={(event) =>
                                row.newLine === null
                                  ? undefined
                                  : selectLine(row.newLine, event.shiftKey)
                              }
                            >
                              <span className="diff-line-number">{row.oldLine ?? ''}</span>
                              <span className="diff-line-number">{row.newLine ?? ''}</span>
                              <span className="diff-line-marker">
                                {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
                              </span>
                              <span className="diff-line-text">{row.text}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="hitl-diff-split" data-testid="split-diff">
                        {splitRows.map((row, index) => (
                          <div key={index} className="split-row">
                            {[row.left, row.right].map((cell, side) => {
                              if (!cell) {
                                return <div key={side} className="split-cell split-empty" />;
                              }
                              if (cell.kind === 'meta' || cell.kind === 'hunk') {
                                return (
                                  <div key={side} className="split-cell split-meta">
                                    {cell.text}
                                  </div>
                                );
                              }
                              const selected =
                                cell.newLine !== null &&
                                selectedRange !== null &&
                                cell.newLine >= selectedRange.startLine &&
                                cell.newLine <= selectedRange.endLine;
                              return (
                                <button
                                  key={side}
                                  type="button"
                                  className={`split-cell diff-row-${cell.kind} ${selected ? 'selected' : ''}`}
                                  aria-pressed={selected}
                                  data-testid={
                                    cell.newLine === null ? undefined : `split-line-${cell.newLine}`
                                  }
                                  onClick={(event) =>
                                    cell.newLine === null
                                      ? undefined
                                      : selectLine(cell.newLine, event.shiftKey)
                                  }
                                >
                                  <span className="diff-line-number">
                                    {side === 0 ? String(cell.oldLine) : String(cell.newLine)}
                                  </span>
                                  <span className="diff-line-text">{cell.text}</span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="hitl-annotation-composer">
                      <div className="hitl-selection-summary">
                        {selectedRange
                          ? `Selected ${activeFile.path}:${selectedRange.startLine}${
                              selectedRange.endLine === selectedRange.startLine
                                ? ''
                                : `-${selectedRange.endLine}`
                            }${
                              selectedRange.endLine > selectedRange.startLine
                                ? ` — quote: ${JSON.stringify(
                                    deriveQuote(
                                      activeFile,
                                      selectedRange.startLine,
                                      selectedRange.endLine,
                                    ),
                                  )}`
                                : ''
                            }`
                          : 'Click a line in the new file; shift-click another to select a range.'}
                      </div>
                      <label>
                        Annotation body
                        <textarea
                          aria-label="Annotation body"
                          value={draftBody}
                          onChange={(event) => setDraftBody(event.target.value)}
                          placeholder="What should change and why?"
                          rows={2}
                        />
                      </label>
                      <label>
                        Suggestion (optional)
                        <textarea
                          aria-label="Suggestion"
                          value={draftSuggestion}
                          onChange={(event) => setDraftSuggestion(event.target.value)}
                          placeholder="A concrete replacement"
                          rows={2}
                        />
                      </label>
                      <button
                        className="btn-secondary"
                        disabled={draftTarget === null}
                        onClick={
                          draftTarget === null
                            ? undefined
                            : () => addDraft(draftTarget.file, draftTarget.range)
                        }
                      >
                        Add annotation
                      </button>
                    </div>
                  </div>
                </div>

                <div className="hitl-annotations-section">
                  <h3>Annotations ({annotations.length + localAnnotations.length})</h3>
                  {annotations.length === 0 && localAnnotations.length === 0 && (
                    <p className="text-muted">
                      No annotations yet. Inline comments and external linter/CI annotations appear
                      here.
                    </p>
                  )}
                  <ul className="hitl-annotation-list">
                    {annotations.map((annotation) => (
                      <li key={annotation.id} className="hitl-annotation-card">
                        <div className="hitl-annotation-meta">
                          <span className={`source-badge source-${annotation.source}`}>
                            {annotation.source}
                          </span>
                          <span className="hitl-annotation-location">
                            {annotation.path}:{annotation.startLine}
                            {annotation.endLine !== annotation.startLine
                              ? `-${annotation.endLine}`
                              : ''}
                          </span>
                          {annotation.status !== 'open' && (
                            <span className="hitl-status">{annotation.status}</span>
                          )}
                        </div>
                        <p>{annotation.body}</p>
                        <code>{annotation.quote}</code>
                        {annotation.suggestion && (
                          <pre className="hitl-suggestion">{annotation.suggestion}</pre>
                        )}
                      </li>
                    ))}
                    {localAnnotations.map((annotation) => (
                      <li
                        key={annotation.id}
                        className="hitl-annotation-card hitl-annotation-draft"
                      >
                        <div className="hitl-annotation-meta">
                          <span className="source-badge source-you">draft</span>
                          <span className="hitl-annotation-location">
                            {annotation.path}:{annotation.startLine}
                            {annotation.endLine !== annotation.startLine
                              ? `-${annotation.endLine}`
                              : ''}
                          </span>
                          <button
                            className="link-button"
                            onClick={() => removeDraft(annotation.id)}
                          >
                            Delete
                          </button>
                        </div>
                        <p>{annotation.body}</p>
                        <code>{annotation.quote}</code>
                        {annotation.suggestion && (
                          <pre className="hitl-suggestion">{annotation.suggestion}</pre>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="hitl-actions">
                  <button
                    className="btn-primary hitl-send-feedback"
                    disabled={!canSendFeedback}
                    onClick={() => void submitAnswer(task, 'request-changes')}
                  >
                    {submitting ? 'Sending…' : 'Send feedback'}
                  </button>
                  <button
                    className="btn-secondary hitl-approve"
                    disabled={isClosed || submitting}
                    onClick={() => void submitAnswer(task, 'approve')}
                  >
                    Approve
                  </button>
                  {isClosed && (
                    <span className="text-muted">
                      This task is {task.status}; answers are closed.
                    </span>
                  )}
                  {!isClosed && localAnnotations.length === 0 && (
                    <span className="text-muted">
                      Add at least one annotation to send feedback.
                    </span>
                  )}
                </div>
              </>
            )}

            <details className="hitl-openui">
              <summary>Generative UI view (task object + decision schema)</summary>
              <pre data-testid="openui-preview">{openUiPreview}</pre>
              <pre data-testid="decision-schema">
                {JSON.stringify(task.decisionSchema, null, 2)}
              </pre>
            </details>
          </>
        )}
      </section>
    </div>
  );
};

export default HitlReviewPanel;
