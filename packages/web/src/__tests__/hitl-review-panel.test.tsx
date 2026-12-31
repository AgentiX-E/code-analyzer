// @code-analyzer/web — HITL review panel tests
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import HitlReviewPanel, {
  buildOpenUiPreview,
  deriveQuote,
  parseDiffRows,
  toSplitRows,
} from '../components/HitlReviewPanel';

import type { HitlTask, HitlReview, HitlReviewAnnotation } from '../api/hitl';

const mockFetch = vi.fn();
global.fetch = mockFetch;

type Listener = (event: Event) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  closed = false;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, payload: unknown): void {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const event = new Event(type);
    Object.defineProperty(event, 'data', { value: data });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const RAW_EVENT_SOURCE = globalThis.EventSource;

const SCHEMA = {
  allowed: ['approve', 'reject', 'request-changes'],
  reasonRequiredFor: ['reject'],
  annotationsRequiredFor: ['request-changes'],
  approvalVerdicts: ['approve'],
};

function makeTask(overrides: Partial<HitlTask> = {}): HitlTask {
  return {
    id: 'task-1',
    kind: 'review',
    title: 'Review revision 1',
    status: 'open',
    revision: 1,
    subjectDigest: null,
    binding: {},
    prompt: { instruction: 'Review the refund change' },
    assignment: {},
    decisionSchema: SCHEMA,
    requestedBy: 'agent:planner',
    createdAt: 100,
    expiresAt: null,
    approvals: [],
    answer: null,
    cancelReason: null,
    ...overrides,
  };
}

const REFUND_ANNOTATION: HitlReviewAnnotation = {
  id: 'ann_1',
  path: 'src/refund.ts',
  startLine: 2,
  endLine: 2,
  quote: '  return amount * 2;',
  body: 'Old implementation doubled the amount.',
  suggestion: '  return amount;',
  source: 'eslint',
  author: 'source:eslint',
  createdAt: 90,
  status: 'carried',
  carriedFrom: 'ann_0',
};

function makeReview(overrides: Partial<HitlReview> = {}): HitlReview {
  return {
    reviewId: 'review-1',
    changeSetId: 'cs-1',
    revision: 1,
    taskId: 'task-1',
    at: 100,
    files: [
      {
        path: 'src/refund.ts',
        before: 'export function refund(amount: number) {\n  return amount * 2;\n}\n',
        after: 'export function refund(amount: number) {\n  return amount;\n}\n',
        diff: [
          'diff --git a/src/refund.ts b/src/refund.ts',
          '--- a/src/refund.ts',
          '+++ b/src/refund.ts',
          '@@ -1,3 +1,3 @@',
          ' export function refund(amount: number) {',
          '-  return amount * 2;',
          '+  return amount;',
          ' }',
        ].join('\n'),
      },
      {
        path: 'src/new-file.ts',
        before: null,
        after: 'export const rate = 0.1;\nexport const cap = 5;\n',
        diff: [
          'diff --git a/src/new-file.ts b/src/new-file.ts',
          'new file mode 100644',
          '--- /dev/null',
          '+++ b/src/new-file.ts',
          '@@ -0,0 +1,2 @@',
          '+export const rate = 0.1;',
          '+export const cap = 5;',
        ].join('\n'),
      },
      {
        path: 'src/old.ts',
        before: 'export const legacy = true;\n',
        after: '',
        diff: [
          'diff --git a/src/old.ts b/src/old.ts',
          'deleted file mode 100644',
          '--- a/src/old.ts',
          '+++ /dev/null',
          '@@ -1,1 +0,0 @@',
          '-export const legacy = true;',
        ].join('\n'),
      },
    ],
    annotations: [REFUND_ANNOTATION],
    decisions: [],
    ...overrides,
  };
}

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(payload),
  };
}

interface ApiOptions {
  tasks?: HitlTask[];
  task?: HitlTask | null;
  review?: HitlReview | null;
  listError?: Error;
  taskError?: Error;
  reviewError?: Error;
  answer?: (body: Record<string, unknown>) => Promise<unknown>;
  tasksById?: Record<string, HitlTask>;
  reviewsById?: Record<string, HitlReview | null>;
}

function installApi(options: ApiOptions = {}) {
  const tasks = options.tasks ?? [makeTask()];
  const task = options.task === undefined ? tasks[0]! : options.task;
  const review = options.review === undefined ? makeReview() : options.review;
  mockFetch.mockImplementation((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/hitl/tasks')) {
      if (options.listError) return Promise.reject(options.listError);
      return Promise.resolve(jsonResponse({ tasks }));
    }
    const answers = /\/hitl\/tasks\/([^/]+)\/answers$/.exec(url);
    if (answers && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (options.answer) return options.answer(body);
      const id = decodeURIComponent(answers[1]!);
      const current = options.tasksById?.[id] ?? task;
      if (!current) return Promise.reject(new Error('no task'));
      return Promise.resolve(
        jsonResponse(
          {
            duplicate: false,
            accepted: true,
            open: false,
            task: { ...current, status: 'answered' },
          },
          true,
          201,
        ),
      );
    }
    const reviewMatch = /\/hitl\/tasks\/([^/]+)\/review$/.exec(url);
    if (reviewMatch) {
      if (options.reviewError) return Promise.reject(options.reviewError);
      const id = decodeURIComponent(reviewMatch[1]!);
      const value =
        options.reviewsById && id in options.reviewsById ? options.reviewsById[id] : review;
      if (value === null) {
        return Promise.resolve(
          jsonResponse({ code: 'E_HITL_TASK_UNKNOWN', message: 'no review' }, false, 404),
        );
      }
      return Promise.resolve(jsonResponse({ review: value }));
    }
    const taskMatch = /\/hitl\/tasks\/([^/]+)$/.exec(url);
    if (taskMatch) {
      if (options.taskError) return Promise.reject(options.taskError);
      const id = decodeURIComponent(taskMatch[1]!);
      const value = options.tasksById?.[id] ?? task;
      if (!value) return Promise.reject(new Error('missing task'));
      return Promise.resolve(jsonResponse({ task: value }));
    }
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
}

async function renderLoaded(
  options: ApiOptions & {
    initialTaskId?: string | null;
    reviewer?: string;
    onTaskSelect?: (taskId: string) => void;
  } = {},
) {
  installApi(options);
  const view = render(
    <HitlReviewPanel
      apiBase="/api/v1"
      initialTaskId={options.initialTaskId}
      reviewer={options.reviewer ?? 'human:reviewer'}
      onTaskSelect={options.onTaskSelect}
    />,
  );
  await screen.findByTestId('unified-diff');
  return view;
}

async function waitForEventSource(): Promise<FakeEventSource> {
  await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
  return FakeEventSource.instances[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  FakeEventSource.instances = [];
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
});

afterEach(() => {
  cleanup();
  globalThis.EventSource = RAW_EVENT_SOURCE;
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('parseDiffRows and toSplitRows', () => {
  it('tracks old and new line numbers across metadata, hunks, context and changes', () => {
    const rows = parseDiffRows(
      [
        'diff --git a/x.ts b/x.ts',
        'index 111..222 100644',
        '--- a/x.ts',
        '+++ b/x.ts',
        '@@ -10,2 +20,3 @@',
        ' keep',
        '-drop',
        '+add one',
        '+add two',
        '@@ malformed',
        '',
        '?unknown',
      ].join('\n'),
    );
    expect(rows.map((row) => row.kind)).toEqual([
      'meta',
      'meta',
      'meta',
      'meta',
      'hunk',
      'ctx',
      'del',
      'add',
      'add',
      'hunk',
    ]);
    expect(rows[5]).toMatchObject({ text: 'keep', oldLine: 10, newLine: 20 });
    expect(rows[6]).toMatchObject({ text: 'drop', oldLine: 11, newLine: null });
    expect(rows[7]).toMatchObject({ text: 'add one', oldLine: null, newLine: 21 });
    expect(rows[8]).toMatchObject({ text: 'add two', oldLine: null, newLine: 22 });
    expect(rows[9]).toMatchObject({ oldLine: null, newLine: null });
  });

  it('pairs consecutive deletions and additions side by side', () => {
    const rows = parseDiffRows(
      ['@@ -1,2 +1,3 @@', ' keep', '-old one', '-old two', '+new one', ' trailing'].join('\n'),
    );
    const split = toSplitRows(rows);
    expect(split).toHaveLength(5);
    expect(split[0]).toMatchObject({ left: { kind: 'hunk' }, right: { kind: 'hunk' } });
    expect(split[1]).toMatchObject({
      left: { kind: 'ctx', text: 'keep' },
      right: { kind: 'ctx', text: 'keep' },
    });
    expect(split[2]).toMatchObject({
      left: { kind: 'del', text: 'old one' },
      right: { kind: 'add', text: 'new one' },
    });
    expect(split[3]).toMatchObject({
      left: { kind: 'del', text: 'old two' },
      right: null,
    });
    expect(split[4]).toMatchObject({
      left: { kind: 'ctx', text: 'trailing' },
      right: { kind: 'ctx', text: 'trailing' },
    });

    const additionsOnly = toSplitRows(parseDiffRows(['@@ -0,0 +1,2 @@', '+a', '+b'].join('\n')));
    expect(additionsOnly[1]).toMatchObject({ left: null, right: { kind: 'add', text: 'a' } });
  });

  it('derives quotes from the new file lines and renders a deterministic OpenUI preview', () => {
    const file = makeReview().files[0]!;
    expect(deriveQuote(file, 2, 3)).toBe('  return amount;\n}');

    const task = makeTask({ title: 'Review "quoted" change', requestedBy: null });
    const preview = buildOpenUiPreview(task, null);
    expect(preview).toContain('Card("Review \\"quoted\\" change") {');
    expect(preview).toContain('Text("Requested by unknown")');
    expect(preview).toContain('DecisionSchema(allowed: ["approve", "reject", "request-changes"])');
    expect(preview).not.toContain('File(');

    const withReview = buildOpenUiPreview(task, makeReview());
    expect(withReview).toContain('File("src/refund.ts")');
    expect(withReview).toContain('File("src/old.ts")');
    expect(withReview).toContain('Prompt({"instruction":"Review the refund change"})');

    const escaped = buildOpenUiPreview(
      makeTask({ title: 'Review \\ path "quoted"\nline', requestedBy: 'agent\\planner' }),
      null,
    );
    expect(escaped).toContain('Card("Review \\\\ path \\"quoted\\"\\nline") {');
    expect(escaped).toContain('Text("Requested by agent\\\\planner")');
  });
});

// ---------------------------------------------------------------------------
// Loading and layout
// ---------------------------------------------------------------------------

describe('HitlReviewPanel loading', () => {
  it('loads the task list, selects the first task and renders the inline review', async () => {
    await renderLoaded();

    expect(screen.getByRole('heading', { name: 'HITL Review' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Review revision 1' })).toBeInTheDocument();
    expect(screen.getByText('agent:planner')).toBeInTheDocument();
    expect(screen.getByText('rev 1')).toBeInTheDocument();
    expect(await screen.findByText('live')).toBeInTheDocument();
    expect(screen.getByText('Guided review: file 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('Files (3)')).toBeInTheDocument();
    expect(screen.getByText('Unified diff')).toBeInTheDocument();
    expect(screen.getByText('carried')).toBeInTheDocument();
    expect(screen.getByText('Old implementation doubled the amount.')).toBeInTheDocument();
    expect(document.querySelector('.hitl-suggestion')?.textContent).toBe('  return amount;');
    expect(screen.getByTestId('openui-preview').textContent).toContain('Card("Review revision 1")');
    expect(screen.getByTestId('decision-schema').textContent).toContain('"allow');

    const requested = mockFetch.mock.calls.map((call) => String(call[0]));
    expect(requested).toContain('/api/v1/hitl/tasks');
    expect(requested).toContain('/api/v1/hitl/tasks/task-1');
    expect(requested).toContain('/api/v1/hitl/tasks/task-1/review');
    expect((await waitForEventSource()).url).toBe('/api/v1/hitl/tasks/task-1/events');
    expect(FakeEventSource.instances).toHaveLength(1);

    const refundFile = screen.getByRole('button', { name: /src\/refund\.ts/ });
    expect(refundFile.textContent).toContain('m');
    expect(refundFile.textContent).toContain('1');
    expect(screen.getByRole('button', { name: /src\/new-file\.ts/ }).textContent).toContain('a');
    expect(screen.getByRole('button', { name: /src\/old\.ts/ }).textContent).toContain('d');
  });

  it('honours initialTaskId over the first task in the list', async () => {
    const second = makeTask({
      id: 'task-2',
      title: 'Second task',
      status: 'answered',
      requestedBy: null,
    });
    await renderLoaded({
      tasks: [makeTask(), second],
      initialTaskId: 'task-2',
      tasksById: { 'task-2': second },
      reviewsById: { 'task-2': makeReview({ taskId: 'task-2' }) },
    });

    expect(screen.getByRole('heading', { name: 'Second task' })).toBeInTheDocument();
    expect(screen.queryByText('agent:planner')).not.toBeInTheDocument();
    expect(await screen.findByText('closed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByText(/This task is answered; answers are closed/)).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('shows an empty list message when no tasks exist', async () => {
    installApi({ tasks: [] });
    render(<HitlReviewPanel />);
    await screen.findByText('No HITL tasks are waiting for review.');
    expect(screen.getByText('Inline review')).toBeInTheDocument();
  });

  it('shows a list error alert when the task list fails', async () => {
    installApi({ listError: new Error('list unavailable') });
    render(<HitlReviewPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('list unavailable');
    expect(screen.getByText('Inline review')).toBeInTheDocument();
  });

  it('shows a task error alert when the selected task fails to load', async () => {
    installApi({ taskError: new Error('task missing') });
    render(<HitlReviewPanel initialTaskId="task-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('task missing');
    expect(screen.queryByTestId('unified-diff')).not.toBeInTheDocument();
  });

  it('renders the decision schema when a task has no diff review document', async () => {
    installApi({ review: null });
    render(<HitlReviewPanel />);
    expect(await screen.findByText('This task has no diff review document.')).toBeInTheDocument();
    expect(screen.getByText(/Decision schema: /)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Diff view mode' })).not.toBeInTheDocument();
    expect(screen.getByTestId('openui-preview').textContent).not.toContain('File(');
  });

  it('switches to another task selected in the sidebar', async () => {
    const first = makeTask();
    const second = makeTask({ id: 'task-2', title: 'Second task', revision: 2 });
    await renderLoaded({
      tasks: [first, second],
      tasksById: { 'task-1': first, 'task-2': second },
      reviewsById: {
        'task-1': makeReview(),
        'task-2': makeReview({ taskId: 'task-2', reviewId: 'review-2' }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Second task/ }));
    expect(await screen.findByRole('heading', { name: 'Second task' })).toBeInTheDocument();
    expect(mockFetch.mock.calls.map((call) => String(call[0]))).toContain(
      '/api/v1/hitl/tasks/task-2/review',
    );
    expect(screen.getByText('rev 2')).toBeInTheDocument();
  });

  it('reports a pick and follows a task named by a link, falling back to the first task', async () => {
    const first = makeTask();
    const second = makeTask({ id: 'task-2', title: 'Second task', revision: 2 });
    const onTaskSelect = vi.fn();
    const options: ApiOptions = {
      tasks: [first, second],
      tasksById: { 'task-1': first, 'task-2': second },
      reviewsById: {
        'task-1': makeReview(),
        'task-2': makeReview({ taskId: 'task-2', reviewId: 'review-2' }),
      },
    };
    const view = await renderLoaded({ ...options, onTaskSelect });
    fireEvent.click(screen.getByRole('button', { name: /Second task/ }));
    expect(await screen.findByRole('heading', { name: 'Second task' })).toBeInTheDocument();
    expect(onTaskSelect).toHaveBeenCalledWith('task-2');
    // A bare tab falls back to the first task in the list, and a link naming a task moves the selection to it.
    view.rerender(
      <HitlReviewPanel apiBase="/api/v1" initialTaskId={null} onTaskSelect={onTaskSelect} />,
    );
    expect(await screen.findByRole('heading', { name: 'Review revision 1' })).toBeInTheDocument();
    view.rerender(
      <HitlReviewPanel apiBase="/api/v1" initialTaskId="task-2" onTaskSelect={onTaskSelect} />,
    );
    expect(await screen.findByRole('heading', { name: 'Second task' })).toBeInTheDocument();
    expect(onTaskSelect).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Annotations and submission
// ---------------------------------------------------------------------------

describe('HitlReviewPanel annotations', () => {
  it('validates the selection, adds a draft and removes it again', async () => {
    await renderLoaded();
    const addButton = screen.getByRole('button', { name: 'Add annotation' });
    expect(addButton).toBeDisabled();
    expect(
      screen.getByText('Click a line in the new file; shift-click another to select a range.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Add at least one annotation to send feedback.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send feedback' })).toBeDisabled();

    expect(screen.getByTestId('diff-line-2')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('diff-line-2'));
    expect(screen.getByText('Selected src/refund.ts:2')).toBeInTheDocument();
    expect(screen.getByTestId('diff-line-2')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Annotation body'), { target: { value: '   ' } });
    expect(addButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Annotation body'), {
      target: { value: 'Please keep the original amount.' },
    });
    fireEvent.change(screen.getByLabelText('Suggestion'), {
      target: { value: '  return amount;' },
    });

    fireEvent.click(screen.getByTestId('diff-line-2'), { shiftKey: true });
    fireEvent.click(screen.getByTestId('diff-line-3'), { shiftKey: true });
    const summary = screen.getByText(/Selected src\/refund\.ts:2-3/);
    expect(summary.textContent).toContain('quote: "  return amount;\\n}"');
    expect(addButton).toBeEnabled();

    fireEvent.click(addButton);
    expect(screen.getByText('Annotations (2)')).toBeInTheDocument();
    expect(screen.getByText('draft')).toBeInTheDocument();
    expect(screen.getByText('Please keep the original amount.')).toBeInTheDocument();
    const suggestions = document.querySelectorAll('.hitl-suggestion');
    expect(suggestions).toHaveLength(2);
    expect(suggestions[1]?.textContent).toBe('return amount;');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Annotation body').value).toBe('');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Suggestion').value).toBe('');
    expect(screen.getByRole('button', { name: 'Send feedback' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('draft')).not.toBeInTheDocument();
    expect(screen.getByText('Annotations (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send feedback' })).toBeDisabled();
  });

  it('rejects a selection whose lines contain no quotable text', async () => {
    const review = makeReview({
      files: [
        {
          path: 'src/blank.ts',
          before: 'line one\n\nline three\n',
          after: 'line one\n\nline three\n',
          diff: [
            'diff --git a/src/blank.ts b/src/blank.ts',
            '--- a/src/blank.ts',
            '+++ b/src/blank.ts',
            '@@ -1,3 +1,3 @@',
            ' line one',
            ' ',
            ' line three',
          ].join('\n'),
        },
      ],
      annotations: [],
    });
    await renderLoaded({ review });
    fireEvent.click(screen.getByTestId('diff-line-2'));
    fireEvent.change(screen.getByLabelText('Annotation body'), { target: { value: 'Comment' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add annotation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The selected lines contain no quotable text.',
    );
    expect(screen.getByText('Annotations (0)')).toBeInTheDocument();
  });

  it('sends feedback with inline annotations and converts drafts to accepted annotations', async () => {
    let postedBody: Record<string, unknown> | null = null;
    await renderLoaded({
      answer: (body) => {
        postedBody = body;
        return Promise.resolve(
          jsonResponse(
            {
              duplicate: false,
              accepted: true,
              open: false,
              task: { ...makeTask(), status: 'answered' },
            },
            true,
            201,
          ),
        );
      },
    });

    fireEvent.click(screen.getByTestId('diff-line-2'));
    fireEvent.change(screen.getByLabelText('Annotation body'), {
      target: { value: 'Fix the amount' },
    });
    fireEvent.change(screen.getByLabelText('Suggestion'), {
      target: { value: '  return amount;' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add annotation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Feedback sent. The task is closed and the generator can regenerate.',
    );
    expect(postedBody).toEqual({
      answerId: 'web-task-1-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:reviewer',
      annotations: [
        {
          path: 'src/refund.ts',
          startLine: 2,
          endLine: 2,
          quote: '  return amount;',
          body: 'Fix the amount',
          suggestion: 'return amount;',
        },
      ],
    });
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByText(/This task is answered; answers are closed/)).toBeInTheDocument();
    expect(screen.getByText('human')).toBeInTheDocument();
    const cards = screen.getAllByText('Fix the amount');
    expect(cards).toHaveLength(1);
    expect(screen.queryByText('draft')).not.toBeInTheDocument();
  });

  it('approves without annotations and reports the closure', async () => {
    let postedBody: Record<string, unknown> | null = null;
    await renderLoaded({
      answer: (body) => {
        postedBody = body;
        return Promise.resolve(
          jsonResponse(
            {
              duplicate: false,
              accepted: true,
              open: false,
              task: { ...makeTask(), status: 'answered' },
            },
            true,
            201,
          ),
        );
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Approved. The task is closed.');
    expect(postedBody).toEqual({
      answerId: 'web-task-1-1',
      revision: 1,
      verdict: 'approve',
      by: 'human:reviewer',
    });
  });

  it('shows submit failures and keeps the task open', async () => {
    await renderLoaded({
      answer: () => Promise.reject(new Error('gateway offline')),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('gateway offline');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('stringifies non-Error submit failures', async () => {
    await renderLoaded();
    mockFetch.mockImplementationOnce(() => {
      throw Object('plain failure');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('plain failure');
  });
});

describe('HitlReviewPanel late replies and sparse documents', () => {
  it('ignores a task list that resolves after the panel unmounts', async () => {
    let resolveList: (value: unknown) => void = () => {};
    mockFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    const { unmount } = render(<HitlReviewPanel />);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      resolveList(jsonResponse({ tasks: [makeTask()] }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('ignores a task list failure that arrives after the panel unmounts', async () => {
    let rejectList: (reason: unknown) => void = () => {};
    mockFetch.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectList = reject;
      }),
    );
    const { unmount } = render(<HitlReviewPanel />);
    unmount();
    await act(async () => {
      rejectList(new Error('late list failure'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('ignores task detail that arrives after the panel unmounts', async () => {
    const detailResolvers: Array<(value: unknown) => void> = [];
    mockFetch.mockImplementation((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/hitl/tasks')) {
        return Promise.resolve(jsonResponse({ tasks: [makeTask()] }));
      }
      return new Promise((resolve) => {
        detailResolvers.push(resolve);
      });
    });
    const { unmount } = render(<HitlReviewPanel />);
    await waitFor(() => expect(detailResolvers.length).toBe(2));
    unmount();
    await act(async () => {
      for (const resolve of detailResolvers) {
        resolve(jsonResponse({ task: makeTask(), review: makeReview() }));
      }
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(detailResolvers.length).toBe(2);
  });

  it('shows the task without a diff when the review document lists no files', async () => {
    installApi({ review: makeReview({ files: [], annotations: [] }) });
    render(<HitlReviewPanel apiBase="/api/v1" />);
    expect(await screen.findByRole('heading', { name: 'Review revision 1' })).toBeInTheDocument();
    expect(screen.queryByTestId('unified-diff')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Diff view mode' })).not.toBeInTheDocument();
  });

  it('renders a multi-line annotation with its line range', async () => {
    const ranged: HitlReviewAnnotation = {
      ...REFUND_ANNOTATION,
      id: 'ann_ranged',
      startLine: 1,
      endLine: 3,
      status: 'open',
    };
    await renderLoaded({ review: makeReview({ annotations: [ranged] }) });
    expect(screen.getByText('src/refund.ts:1-3')).toBeInTheDocument();
  });

  it('adds a draft with no suggestion', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByTestId('diff-line-2'));
    fireEvent.change(screen.getByLabelText('Annotation body'), {
      target: { value: 'No suggestion here' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add annotation' }));
    expect(screen.getByText('No suggestion here')).toBeInTheDocument();
    expect(document.querySelectorAll('.hitl-suggestion')).toHaveLength(1);
  });

  it('does not select a deleted line in the unified diff', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByTestId('diff-old-line-2'));
    expect(
      screen.getByText('Click a line in the new file; shift-click another to select a range.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Selected src\/refund\.ts/)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Diff modes, guided review and SSE
// ---------------------------------------------------------------------------

describe('HitlReviewPanel diff modes and guided review', () => {
  it('navigates files, marks them reviewed and renders side-by-side rows', async () => {
    await renderLoaded();
    const previous = screen.getByRole('button', { name: 'Previous file' });
    const next = screen.getByRole('button', { name: 'Next file' });
    expect(previous).toBeDisabled();

    fireEvent.click(next);
    expect(screen.getByText('Guided review: file 2 of 3')).toBeInTheDocument();
    expect(screen.getByText('export const rate = 0.1;')).toBeInTheDocument();
    const refundFile = screen.getByRole('button', { name: /src\/refund\.ts/ });
    expect(refundFile.textContent).toContain('✓');
    expect(previous).toBeEnabled();

    fireEvent.click(next);
    expect(screen.getByText('Guided review: file 3 of 3')).toBeInTheDocument();
    expect(next).toBeDisabled();
    expect(screen.getByText('export const legacy = true;')).toBeInTheDocument();

    fireEvent.click(previous);
    fireEvent.click(previous);
    expect(screen.getByText('Guided review: file 1 of 3')).toBeInTheDocument();
    expect(previous).toBeDisabled();

    const checkbox = screen.getByRole('checkbox', { name: 'Mark reviewed' });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(screen.getByRole('button', { name: /src\/refund\.ts/ }).textContent).not.toContain('✓');
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(screen.getByRole('button', { name: /src\/refund\.ts/ }).textContent).toContain('✓');
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(screen.getByRole('button', { name: /src\/refund\.ts/ }).textContent).not.toContain('✓');

    fireEvent.click(screen.getByRole('button', { name: 'Side-by-side' }));
    expect(screen.getByTestId('split-diff')).toBeInTheDocument();
    expect(screen.getByText('Side-by-side diff')).toBeInTheDocument();
    expect(screen.queryByTestId('unified-diff')).not.toBeInTheDocument();
    expect(screen.getByTestId('split-line-2')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('split-line-2'));
    expect(screen.getByText('Selected src/refund.ts:2')).toBeInTheDocument();
    const oldCell = document.querySelector('.split-cell.diff-row-del');
    expect(oldCell).not.toBeNull();
    fireEvent.click(oldCell!);
    expect(screen.getByText('Selected src/refund.ts:2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /src\/new-file\.ts/ }));
    expect(screen.getByText('Guided review: file 2 of 3')).toBeInTheDocument();
    expect(screen.getByTestId('split-line-1')).toBeInTheDocument();
    expect(document.querySelectorAll('.split-empty').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
    expect(screen.getByTestId('unified-diff')).toBeInTheDocument();
  });

  it('applies live external annotations and closes the stream on answers', async () => {
    await renderLoaded();
    const source = await waitForEventSource();
    expect(screen.getByText('Annotations (1)')).toBeInTheDocument();

    const incoming: HitlReviewAnnotation = {
      id: 'external-1',
      path: 'src/refund.ts',
      startLine: 3,
      endLine: 3,
      quote: '}',
      body: 'Linter: unexpected brace style',
      suggestion: null,
      source: 'linter',
      author: 'source:linter',
      createdAt: 120,
      status: 'open',
    };
    source.emit('CUSTOM', { name: 'on_annotation', annotation: incoming });
    await waitFor(() => expect(screen.getByText('Annotations (2)')).toBeInTheDocument());
    expect(screen.getByText('Linter: unexpected brace style')).toBeInTheDocument();
    expect(screen.getByText('linter')).toBeInTheDocument();

    source.emit('CUSTOM', { name: 'on_annotation', annotation: incoming });
    expect(screen.getByText('Annotations (2)')).toBeInTheDocument();
    source.emit('CUSTOM', { name: 'on_annotation' });
    source.emit('CUSTOM', '{not json');
    expect(screen.getByText('Annotations (2)')).toBeInTheDocument();

    source.emit('CUSTOM', { name: 'on_answer', answer: { verdict: 'approve' } });
    await waitFor(() => expect(screen.getByText('closed')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await waitFor(() => expect(source.closed).toBe(true));
  });

  it('maps RUN_FINISHED results to expired, cancelled and answered statuses', async () => {
    const cases: Array<[string, string]> = [
      ['expired', 'expired'],
      ['cancelled', 'cancelled'],
      ['approve', 'answered'],
    ];
    for (const [result, expected] of cases) {
      await renderLoaded();
      const source = await waitForEventSource();
      source.emit('RUN_FINISHED', { result });
      await waitFor(() =>
        expect(screen.getByText(expected, { selector: '.hitl-status' })).toBeInTheDocument(),
      );
      cleanup();
      vi.clearAllMocks();
      FakeEventSource.instances = [];
      globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    }
  });

  it('ignores malformed RUN_FINISHED payloads', async () => {
    await renderLoaded();
    const source = await waitForEventSource();
    source.emit('RUN_FINISHED', '{not json');
    expect(await screen.findByText('live')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('stays idle when the environment has no EventSource', async () => {
    // @ts-expect-error simulating environments without EventSource
    delete globalThis.EventSource;
    await renderLoaded();
    expect(screen.getByText('idle')).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
