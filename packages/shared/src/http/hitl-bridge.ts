// @code-analyzer/shared — HITL task-model HTTP client
//
// One client over the server's `/hitl` routes, shared by every non-browser client (the MCP tools and
// the standalone CLI). No client holds a second task model: opening a review task, attaching an
// external annotation and reading the deterministic regeneration request all go through the same
// durable task objects the browser panel reads and writes.

export interface HitlBridgeOptions {
  /** Server origin, with or without a trailing slash (for example `http://127.0.0.1:3000`). */
  baseUrl: string;
  /** API key sent as `x-api-key`; omit for an unauthenticated local server. */
  apiKey?: string;
  /** Route prefix, defaulting to `/api/v1`. */
  apiPrefix?: string;
}

/** A non-2xx answer from the HITL routes, with the protocol code the server returned. */
export class HitlBridgeError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: unknown;

  constructor(status: number, code: string | null, message: string, details: unknown = null) {
    super(message);
    this.name = 'HitlBridgeError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Strip trailing slashes in one backward scan.
 *
 * **Why not `replace(/\/+$/, '')`.** CodeQL's `js/polynomial-redos` flagged the trailing-slash regex on
 * server-configured `baseUrl` and `apiPrefix` (alerts 1742/1743): a string of many `/` characters makes the
 * engine try every starting position before failing the anchor. A linear scan from the end has one path and
 * cannot backtrack, so an uncontrolled value costs its own length rather than its square.
 */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/** Real HTTP client over the five HITL companions a client needs: create, annotate, read, regenerate. */
export class HitlBridge {
  readonly baseUrl: string;
  readonly apiPrefix: string;
  private readonly apiKey?: string;

  constructor(options: HitlBridgeOptions) {
    const baseUrl = stripTrailingSlashes(options.baseUrl.trim());
    if (baseUrl.length === 0) throw new Error('HITL baseUrl must be a non-empty string');
    this.baseUrl = baseUrl;
    this.apiPrefix = stripTrailingSlashes(options.apiPrefix ?? '/api/v1');
    if (options.apiKey !== undefined && options.apiKey.length > 0) this.apiKey = options.apiKey;
  }

  /** Origin plus route prefix, the base a returned task link starts from. */
  get endpointBase(): string {
    return `${this.baseUrl}${this.apiPrefix}`;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.apiKey !== undefined) headers['x-api-key'] = this.apiKey;
    const response = await fetch(`${this.endpointBase}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const payload = recordOf(parsed);
      const code = typeof payload['code'] === 'string' ? payload['code'] : null;
      const message =
        typeof payload['message'] === 'string'
          ? payload['message']
          : `HITL request failed with HTTP ${response.status}`;
      throw new HitlBridgeError(response.status, code, message, payload['details'] ?? null);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HitlBridgeError(
        response.status,
        null,
        'HITL server returned a non-object response',
        null,
      );
    }
    return parsed as Record<string, unknown>;
  }

  /** `POST /hitl/tasks`: open a durable review task from a revision snapshot. */
  openTask(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('POST', '/hitl/tasks', payload);
  }

  /** `POST /hitl/tasks/:id/annotations`: attach an external annotation to an open task. */
  annotate(taskId: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = encodeURIComponent(taskId);
    return this.request('POST', `/hitl/tasks/${id}/annotations`, payload);
  }

  /** Task, revision review and deterministic regeneration request in one read round-trip. */
  async feedback(taskId: string): Promise<Record<string, unknown>> {
    const id = encodeURIComponent(taskId);
    const [task, review, regeneration] = await Promise.all([
      this.request('GET', `/hitl/tasks/${id}`),
      this.request('GET', `/hitl/tasks/${id}/review`),
      this.request('GET', `/hitl/tasks/${id}/regeneration`),
    ]);
    return {
      task: task['task'] ?? null,
      review: review['review'] ?? null,
      regeneration: regeneration['request'] ?? null,
    };
  }
}

/** Resolve the bridge from `CODE_ANALYZER_SERVER_URL`, `CODE_ANALYZER_API_KEY` and `CODE_ANALYZER_API_PREFIX`. */
export function resolveHitlBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): HitlBridge | null {
  const baseUrl = env['CODE_ANALYZER_SERVER_URL']?.trim();
  if (baseUrl === undefined || baseUrl.length === 0) return null;
  const apiKey = env['CODE_ANALYZER_API_KEY'];
  const apiPrefix = env['CODE_ANALYZER_API_PREFIX'];
  return new HitlBridge({
    baseUrl,
    ...(apiKey === undefined || apiKey.length === 0 ? {} : { apiKey }),
    ...(apiPrefix === undefined || apiPrefix.length === 0 ? {} : { apiPrefix }),
  });
}
