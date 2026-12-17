// @code-analyzer/web — HITL API client tests
import { describe, it, expect, beforeEach, vi } from 'vitest';

import {
  HitlApiError,
  fetchHitlReview,
  fetchHitlTask,
  fetchHitlTasks,
  submitHitlAnswer,
} from '../api/hitl';

import type { HitlTask } from '../api/hitl';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(payload),
  };
}

const TASK = {
  id: 'task-1',
  kind: 'review',
  title: 'Review revision 1',
  status: 'open',
  revision: 1,
  subjectDigest: null,
  binding: {},
  prompt: {},
  assignment: {},
  decisionSchema: {
    allowed: ['approve', 'reject', 'request-changes'],
    reasonRequiredFor: ['reject'],
    annotationsRequiredFor: ['request-changes'],
    approvalVerdicts: ['approve'],
  },
  requestedBy: 'agent:planner',
  createdAt: 100,
  expiresAt: null,
  approvals: [],
  answer: null,
  cancelReason: null,
} satisfies HitlTask;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fetchHitlTasks', () => {
  it('requests the task list without a query string when no filters are given', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ tasks: [TASK] }));
    const tasks = await fetchHitlTasks('/api/v1/');
    expect(tasks).toEqual([TASK]);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/hitl/tasks');
    expect(init.method).toBeUndefined();
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('encodes status and kind filters', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ tasks: [] }));
    await fetchHitlTasks('/api/v1', { status: 'open', kind: 'review' });
    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe('/api/v1/hitl/tasks?status=open&kind=review');
  });

  it('ignores empty filter values', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ tasks: [] }));
    await fetchHitlTasks('/api/v1', { status: '', kind: '' });
    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe('/api/v1/hitl/tasks');
  });
});

describe('fetchHitlTask and fetchHitlReview', () => {
  it('returns the unwrapped task', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ task: TASK }));
    await expect(fetchHitlTask('/api/v1', 'task/1')).resolves.toEqual(TASK);
    expect((mockFetch.mock.calls[0] as [string])[0]).toBe('/api/v1/hitl/tasks/task%2F1');
  });

  it('returns the unwrapped review', async () => {
    const review = { reviewId: 'r1', files: [], annotations: [], decisions: [] };
    mockFetch.mockResolvedValueOnce(jsonResponse({ review }));
    await expect(fetchHitlReview('/api/v1', 'task-1')).resolves.toEqual(review);
    expect((mockFetch.mock.calls[0] as [string])[0]).toBe('/api/v1/hitl/tasks/task-1/review');
  });
});

describe('submitHitlAnswer', () => {
  it('posts the answer payload as JSON', async () => {
    const response = { duplicate: false, accepted: true, open: false, task: TASK };
    mockFetch.mockResolvedValueOnce(jsonResponse(response, true, 201));
    const answer = { answerId: 'a1', revision: 1, verdict: 'approve', by: 'human:reviewer' };
    await expect(submitHitlAnswer('/api/v1', 'task-1', answer)).resolves.toEqual(response);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/hitl/tasks/task-1/answers');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify(answer));
  });
});

describe('error mapping', () => {
  it('throws HitlApiError with server code and message', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ code: 'E_HITL_CLOSED', message: 'task is answered' }, false, 409),
    );
    await expect(fetchHitlTask('/api/v1', 'task-1')).rejects.toMatchObject({
      name: 'HitlApiError',
      status: 409,
      code: 'E_HITL_CLOSED',
      message: 'task is answered',
    });
  });

  it('falls back to the HTTP status when the error body is not JSON', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: () => Promise.reject(new Error('not json')),
    });
    let caught: unknown;
    try {
      await fetchHitlTasks('/api/v1');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HitlApiError);
    expect(caught).toMatchObject({ status: 502, code: null, message: 'HTTP 502' });
  });

  it('falls back to the HTTP status when the error body has no message', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(fetchHitlTask('/api/v1', 'task-1')).rejects.toMatchObject({
      status: 500,
      code: null,
      message: 'HTTP 500',
    });
  });
});
