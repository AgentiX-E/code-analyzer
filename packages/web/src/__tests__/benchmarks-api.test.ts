// @code-analyzer/web — published dead-code record API client tests
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BenchmarksApiError, getDeadCodeScorecard } from '../api/benchmarks';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number; statusText?: string } = {},
) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: init.statusText ?? 'OK',
    json: async () => body,
  };
}

const RECORD = {
  available: true,
  reason: 'served',
  measuredAt: '2026-12-30T07:49:26.754Z',
  languages: ['java', 'python'],
  assertionLoad: { ours: 4, competitor: 372, ratio: 0.0108 },
  rows: [],
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('getDeadCodeScorecard', () => {
  it('asks for the record at the default base and returns the body', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(RECORD));
    await expect(getDeadCodeScorecard()).resolves.toEqual(RECORD);
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/benchmarks/dead-code');
  });

  it('throws BenchmarksApiError with the status on a non-OK answer', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ message: 'nope' }, { ok: false, status: 502, statusText: 'Bad Gateway' }),
    );
    const error = await getDeadCodeScorecard().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(BenchmarksApiError);
    expect((error as BenchmarksApiError).status).toBe(502);
    expect((error as BenchmarksApiError).message).toBe('HTTP 502: Bad Gateway');
  });

  it('uses VITE_API_BASE when the host configures one', async () => {
    vi.stubEnv('VITE_API_BASE', '/custom-api');
    vi.resetModules();
    mockFetch.mockResolvedValueOnce(jsonResponse(RECORD));
    const fresh = await import('../api/benchmarks');
    await fresh.getDeadCodeScorecard();
    expect(mockFetch).toHaveBeenCalledWith('/custom-api/benchmarks/dead-code');
  });

  it('falls back to the default base when VITE_API_BASE is empty', async () => {
    vi.stubEnv('VITE_API_BASE', '');
    vi.resetModules();
    mockFetch.mockResolvedValueOnce(jsonResponse(RECORD));
    const fresh = await import('../api/benchmarks');
    await fresh.getDeadCodeScorecard();
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/benchmarks/dead-code');
  });

  it('rejects a body that is not a dead-code scorecard', async () => {
    for (const body of [
      null,
      [],
      { available: 'yes', rows: [], languages: [] },
      { available: true, rows: 'none', languages: [] },
      { available: true, rows: [], languages: 'none' },
    ]) {
      mockFetch.mockResolvedValueOnce(jsonResponse(body));
      await expect(getDeadCodeScorecard()).rejects.toThrow(
        'The dead-code record response did not have the expected shape',
      );
    }
  });
});
