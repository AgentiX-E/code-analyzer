// @code-analyzer/web — telemetry snapshot API client tests
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TelemetryApiError, getTelemetrySnapshot } from '../api/telemetry';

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

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('getTelemetrySnapshot', () => {
  it('asks for the snapshot with a limit and returns the body', async () => {
    const body = {
      enabled: true,
      recording: true,
      attributes: {},
      diagnostics: null,
      limit: 25,
      totals: { spans: 0, points: 0, events: 0 },
      evicted: { spans: 0, points: 0, events: 0 },
      spans: [],
      points: [],
      events: [],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse(body));
    await expect(getTelemetrySnapshot(25)).resolves.toEqual(body);
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/telemetry/snapshot?limit=25');
  });

  it('defaults to 500 entries per family', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ recording: false, spans: [] }));
    await getTelemetrySnapshot();
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/telemetry/snapshot?limit=500');
  });

  it('throws TelemetryApiError with the status on a non-OK answer', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { message: 'nope' },
        { ok: false, status: 503, statusText: 'Service Unavailable' },
      ),
    );
    const error = await getTelemetrySnapshot().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TelemetryApiError);
    expect((error as TelemetryApiError).status).toBe(503);
    expect((error as TelemetryApiError).message).toBe('HTTP 503: Service Unavailable');
  });

  it('uses VITE_API_BASE when the host configures one', async () => {
    vi.stubEnv('VITE_API_BASE', '/custom-api');
    vi.resetModules();
    mockFetch.mockResolvedValue(jsonResponse({ recording: false, spans: [] }));
    const fresh = await import('../api/telemetry');
    await fresh.getTelemetrySnapshot(5);
    expect(mockFetch).toHaveBeenCalledWith('/custom-api/telemetry/snapshot?limit=5');
  });

  it('falls back to the default base when VITE_API_BASE is empty', async () => {
    vi.stubEnv('VITE_API_BASE', '');
    vi.resetModules();
    mockFetch.mockResolvedValue(jsonResponse({ recording: false, spans: [] }));
    const fresh = await import('../api/telemetry');
    await fresh.getTelemetrySnapshot(5);
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/telemetry/snapshot?limit=5');
  });

  it('rejects a body that is not a snapshot', async () => {
    for (const body of [
      null,
      [],
      { recording: 'yes', spans: [] },
      { recording: true, spans: 'none' },
    ]) {
      mockFetch.mockResolvedValueOnce(jsonResponse(body));
      await expect(getTelemetrySnapshot()).rejects.toThrow(
        'The snapshot response did not have the expected shape',
      );
    }
  });
});
