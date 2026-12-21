// @code-analyzer/cli — `hitl` standalone client tests
//
// Every request crosses a real TCP socket to a real HTTP fixture: the client sends real requests,
// parses real responses and reports real protocol failures. No fetch is replaced and no handler is
// mocked. The command tree is exercised through commander with injected IO seams.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  HITL_EXIT_ERROR,
  HITL_EXIT_OK,
  HITL_EXIT_USAGE,
  HITL_FEEDBACK_FORMATS,
  HITL_SNAPSHOT_SCHEMA,
  createHitlCommand,
  executeHitlAnnotate,
  executeHitlFeedback,
  executeHitlOpen,
  formatHitlAnnotateResult,
  formatHitlFeedbackResult,
  formatHitlOpenResult,
  hitlProcessIo,
  parseHitlSnapshot,
  type HitlCommandIo,
} from '../commands/hitl.js';

interface Captured {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

interface Reply {
  status: number;
  body: string;
  contentType?: string;
}

type Handler = (request: Captured) => Reply;

interface Fixture {
  url: string;
  requests: Captured[];
  close(): Promise<void>;
}

const servers: Server[] = [];
const directories: string[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true });
  }
});

async function startFixture(handler: Handler): Promise<Fixture> {
  const requests: Captured[] = [];
  const server = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const captured: Captured = {
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(captured);
      const reply = handler(captured);
      response.writeHead(reply.status, {
        'content-type': reply.contentType ?? 'application/json',
      });
      response.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface CapturedIo extends HitlCommandIo {
  out: string;
  err: string;
  code: number | undefined;
}

function io(
  env: Record<string, string | undefined>,
  files: Record<string, string> = {},
  overrides: Partial<HitlCommandIo> = {},
): CapturedIo {
  const state: CapturedIo = {
    env,
    out: '',
    err: '',
    code: undefined,
    readFile: (path) => {
      const value = files[path];
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    ...overrides,
    stdout: (text) => {
      state.out += text;
    },
    stderr: (text) => {
      state.err += text;
    },
    exit: (code) => {
      state.code = code;
    },
  };
  return state;
}

function snapshotText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: HITL_SNAPSHOT_SCHEMA,
    title: 'Artifact review: refund-ops 1.0.0',
    files: [
      {
        path: 'SKILL.md',
        before: '# refund-ops\n\nRefund by doubling.\n',
        after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
      },
    ],
    ...overrides,
  });
}

const OPEN_RESPONSE = {
  task: { id: 'cli-review-1', revision: 1, status: 'open' },
  review: { reviewId: 'cli-review-1', files: [{ path: 'SKILL.md' }] },
  changeSet: { id: 'cs-cli-1', annotations: [] },
};

const ANNOTATION_RESPONSE = {
  annotation: {
    id: 'ann_1',
    path: 'SKILL.md',
    startLine: 3,
    endLine: 3,
    author: 'agent:skill-lens',
    status: 'open',
  },
};

const FEEDBACK = {
  task: {
    id: 'cli-review-1',
    status: 'answered',
    revision: 1,
    answer: { verdict: 'request-changes', by: 'human:reviewer' },
  },
  review: {
    reviewId: 'cli-review-1',
    annotations: [
      { id: 'ann_1', status: 'open' },
      { id: 'ann_2', status: 'carried' },
    ],
  },
  regeneration: {
    reviewId: 'cli-review-1',
    changeSetId: 'cs-cli-1',
    revision: 1,
    instruction: 'revise',
    annotations: [],
    text: 'Revise revision 1 of change set cs-cli-1.',
  },
};

describe('parseHitlSnapshot', () => {
  it('accepts the schema, keeps title and files and forwards the revision-chain fields', () => {
    const parsed = parseHitlSnapshot(
      snapshotText({
        id: 'cli-review-1',
        kind: 'artifact-review',
        revision: 2,
        changeSetId: 'cs-cli-1',
        previousRevision: 1,
        subjectDigest: 'digest',
        binding: { repo: 'acme/refund-ops' },
        prompt: { summary: 'check' },
        assignment: { approvers: ['human:reviewer'] },
        decisionSchema: { allowed: ['approve', 'request-changes'] },
      }),
    );
    expect(parsed).toEqual({
      title: 'Artifact review: refund-ops 1.0.0',
      files: [
        {
          path: 'SKILL.md',
          before: '# refund-ops\n\nRefund by doubling.\n',
          after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
        },
      ],
      id: 'cli-review-1',
      kind: 'artifact-review',
      revision: 2,
      changeSetId: 'cs-cli-1',
      previousRevision: 1,
      subjectDigest: 'digest',
      binding: { repo: 'acme/refund-ops' },
      prompt: { summary: 'check' },
      assignment: { approvers: ['human:reviewer'] },
      decisionSchema: { allowed: ['approve', 'request-changes'] },
    });
  });

  it('refuses malformed JSON, non-objects, foreign schemas and missing identity fields', () => {
    expect(() => parseHitlSnapshot('{not json')).toThrow('snapshot is not valid JSON');
    expect(() => parseHitlSnapshot('[]')).toThrow('snapshot must be a JSON object');
    expect(() => parseHitlSnapshot('null')).toThrow('snapshot must be a JSON object');
    expect(() => parseHitlSnapshot('"text"')).toThrow('snapshot must be a JSON object');
    expect(() => parseHitlSnapshot(snapshotText({ schema: 'code-analyzer/other/1' }))).toThrow(
      "unsupported snapshot schema 'code-analyzer/other/1'",
    );
    expect(() => parseHitlSnapshot(JSON.stringify({ title: 't', files: [] }))).toThrow(
      'unsupported snapshot schema',
    );
    expect(() => parseHitlSnapshot(snapshotText({ title: '   ' }))).toThrow(
      'snapshot.title must be a non-empty string',
    );
    expect(() => parseHitlSnapshot(snapshotText({ title: 7 }))).toThrow(
      'snapshot.title must be a non-empty string',
    );
    expect(() => parseHitlSnapshot(snapshotText({ files: 'SKILL.md' }))).toThrow(
      'snapshot.files must be a non-empty array',
    );
    expect(() => parseHitlSnapshot(snapshotText({ files: [] }))).toThrow(
      'snapshot.files must be a non-empty array',
    );
  });
});

describe('result formatters', () => {
  it('renders open results as text, json, and readable fallbacks for a foreign payload', () => {
    expect(formatHitlOpenResult(OPEN_RESPONSE, 'text')).toBe(
      [
        'Opened review task cli-review-1 at revision 1',
        '  review: cli-review-1 (1 files)',
        '  changeSet: cs-cli-1',
      ].join('\n'),
    );
    expect(JSON.parse(formatHitlOpenResult(OPEN_RESPONSE, 'json'))).toEqual(OPEN_RESPONSE);
    expect(formatHitlOpenResult({}, 'text')).toBe(
      [
        'Opened review task (unknown) at revision 0',
        '  review: (unknown) (0 files)',
        '  changeSet: (none)',
      ].join('\n'),
    );
    expect(
      formatHitlOpenResult(
        { task: { id: 't', revision: 'NaN' }, review: { reviewId: 'r' }, changeSet: null },
        'text',
      ),
    ).toBe(
      ['Opened review task t at revision 0', '  review: r (0 files)', '  changeSet: (none)'].join(
        '\n',
      ),
    );
  });

  it('renders annotation results as text, json, and fallbacks', () => {
    expect(formatHitlAnnotateResult(ANNOTATION_RESPONSE, 'text')).toBe(
      'Attached annotation ann_1 at SKILL.md:3-3 (author: agent:skill-lens)',
    );
    expect(JSON.parse(formatHitlAnnotateResult(ANNOTATION_RESPONSE, 'json'))).toEqual(
      ANNOTATION_RESPONSE,
    );
    expect(formatHitlAnnotateResult({ annotation: { path: 'a.ts' } }, 'text')).toBe(
      'Attached annotation (unknown) at a.ts:0-0 (author: (unknown))',
    );
    expect(formatHitlAnnotateResult({}, 'text')).toBe(
      'Attached annotation (unknown) at (unknown):0-0 (author: (unknown))',
    );
  });

  it('renders feedback in all three formats and degrades missing fields to readable text', () => {
    expect(formatHitlFeedbackResult(FEEDBACK, 'text')).toBe(
      [
        'task: cli-review-1 (answered, revision 1)',
        'review: cli-review-1 — 1 open / 2 total annotations',
        'decision: request-changes by human:reviewer',
        '--- regeneration ---',
        'Revise revision 1 of change set cs-cli-1.',
      ].join('\n'),
    );
    expect(JSON.parse(formatHitlFeedbackResult(FEEDBACK, 'json'))).toEqual(FEEDBACK);
    expect(formatHitlFeedbackResult(FEEDBACK, 'regeneration')).toBe(
      'Revise revision 1 of change set cs-cli-1.',
    );
    expect(formatHitlFeedbackResult({}, 'regeneration')).toBe('');
    expect(formatHitlFeedbackResult({}, 'text')).toBe(
      [
        'task: (unknown) (unknown, revision 0)',
        'review: (unknown) — 0 open / 0 total annotations',
        'decision: pending',
        '--- regeneration ---',
        '',
      ].join('\n'),
    );
    expect(
      formatHitlFeedbackResult(
        {
          task: { id: 't', status: 'open', revision: 2, answer: {} },
          review: { reviewId: 'r', annotations: 'bad' },
          regeneration: { text: 7 },
        },
        'text',
      ),
    ).toBe(
      [
        'task: t (open, revision 2)',
        'review: r — 0 open / 0 total annotations',
        'decision: unknown by unknown',
        '--- regeneration ---',
        '',
      ].join('\n'),
    );
    expect(
      formatHitlFeedbackResult(
        { task: { answer: { verdict: 1, by: null } }, review: null, regeneration: null },
        'text',
      ),
    ).toContain('decision: unknown by unknown');
    expect(HITL_FEEDBACK_FORMATS).toEqual(['text', 'json', 'regeneration']);
  });
});

describe('hitl open', () => {
  it('posts the snapshot to the real server and prints text or json', async () => {
    const fixture = await startFixture(() => ({
      status: 201,
      body: JSON.stringify(OPEN_RESPONSE),
    }));
    const env = { CODE_ANALYZER_SERVER_URL: fixture.url, CODE_ANALYZER_API_KEY: 'agent-key' };
    const textIo = io(env, {
      'snapshot.json': snapshotText({ id: 'cli-review-1', changeSetId: 'cs-cli-1' }),
    });
    await executeHitlOpen('snapshot.json', {}, textIo);
    expect(textIo.code).toBe(HITL_EXIT_OK);
    expect(textIo.out).toContain('Opened review task cli-review-1 at revision 1');
    expect(fixture.requests[0]?.method).toBe('POST');
    expect(fixture.requests[0]?.url).toBe('/api/v1/hitl/tasks');
    expect(fixture.requests[0]?.headers['x-api-key']).toBe('agent-key');
    expect(JSON.parse(fixture.requests[0]?.body ?? '{}')).toEqual({
      title: 'Artifact review: refund-ops 1.0.0',
      files: [
        {
          path: 'SKILL.md',
          before: '# refund-ops\n\nRefund by doubling.\n',
          after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
        },
      ],
      id: 'cli-review-1',
      changeSetId: 'cs-cli-1',
    });

    const jsonIo = io(env, { 'snapshot.json': snapshotText() });
    await executeHitlOpen('snapshot.json', { format: 'json' }, jsonIo);
    expect(jsonIo.code).toBe(HITL_EXIT_OK);
    expect(JSON.parse(jsonIo.out)).toEqual(OPEN_RESPONSE);
  });

  it('refuses an unsupported format, an unreadable or malformed snapshot and a missing server URL', async () => {
    const formatIo = io({}, {});
    await executeHitlOpen('snapshot.json', { format: 'yaml' }, formatIo);
    expect(formatIo.code).toBe(HITL_EXIT_USAGE);
    expect(formatIo.err).toContain("unsupported format 'yaml'");

    const missingFile = io({ CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:9' }, {});
    await executeHitlOpen('snapshot.json', {}, missingFile);
    expect(missingFile.code).toBe(HITL_EXIT_USAGE);
    expect(missingFile.err).toContain('ENOENT: snapshot.json');

    const nonErrorIo = io(
      { CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:9' },
      {},
      {
        readFile: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error, to cover the String(error) branch
          throw 'disk on fire';
        },
      },
    );
    await executeHitlOpen('snapshot.json', {}, nonErrorIo);
    expect(nonErrorIo.code).toBe(HITL_EXIT_USAGE);
    expect(nonErrorIo.err).toContain('disk on fire');

    const badSnapshotIo = io(
      { CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:9' },
      { 'snapshot.json': '{}' },
    );
    await executeHitlOpen('snapshot.json', {}, badSnapshotIo);
    expect(badSnapshotIo.code).toBe(HITL_EXIT_USAGE);
    expect(badSnapshotIo.err).toContain('unsupported snapshot schema');

    const noServerIo = io({}, { 'snapshot.json': snapshotText() });
    await executeHitlOpen('snapshot.json', {}, noServerIo);
    expect(noServerIo.code).toBe(HITL_EXIT_USAGE);
    expect(noServerIo.err).toContain('HITL server is not configured');
  });

  it('reports protocol errors with their status and code, code-less errors, and network failures', async () => {
    const fixture = await startFixture((request) =>
      request.headers['x-api-key'] === 'viewer'
        ? {
            status: 403,
            body: JSON.stringify({
              code: 'E_HITL_FORBIDDEN',
              message: 'principal lacks hitl:create',
            }),
          }
        : { status: 500, body: 'not json', contentType: 'text/plain' },
    );
    const forbiddenIo = io(
      { CODE_ANALYZER_SERVER_URL: fixture.url, CODE_ANALYZER_API_KEY: 'viewer' },
      { 'snapshot.json': snapshotText() },
    );
    await executeHitlOpen('snapshot.json', {}, forbiddenIo);
    expect(forbiddenIo.code).toBe(HITL_EXIT_ERROR);
    expect(forbiddenIo.err).toBe(
      '[code-analyzer] HITL 403 E_HITL_FORBIDDEN: principal lacks hitl:create\n',
    );

    const plainIo = io(
      { CODE_ANALYZER_SERVER_URL: fixture.url, CODE_ANALYZER_API_KEY: 'other' },
      { 'snapshot.json': snapshotText() },
    );
    await executeHitlOpen('snapshot.json', {}, plainIo);
    expect(plainIo.code).toBe(HITL_EXIT_ERROR);
    expect(plainIo.err).toBe('[code-analyzer] HITL 500: HITL request failed with HTTP 500\n');

    const closedFixture = await startFixture(() => ({ status: 200, body: '{}' }));
    const closedUrl = closedFixture.url;
    await closedFixture.close();
    const offlineIo = io(
      { CODE_ANALYZER_SERVER_URL: closedUrl },
      { 'snapshot.json': snapshotText() },
    );
    await executeHitlOpen('snapshot.json', {}, offlineIo);
    expect(offlineIo.code).toBe(HITL_EXIT_ERROR);
    expect(offlineIo.err).toContain('HITL request failed:');
  });
});

describe('hitl annotate', () => {
  it('forwards the quoted range, suggestion and source, and prints text or json', async () => {
    const fixture = await startFixture(() => ({
      status: 201,
      body: JSON.stringify(ANNOTATION_RESPONSE),
    }));
    const env = { CODE_ANALYZER_SERVER_URL: fixture.url };
    const textIo = io(env);
    await executeHitlAnnotate(
      'cli-review-1',
      {
        path: 'SKILL.md',
        startLine: '3',
        endLine: '3',
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Name the guard explicitly.',
        suggestion: 'Refund by doubling only non-negative amounts.',
        source: 'review-bot',
      },
      textIo,
    );
    expect(textIo.code).toBe(HITL_EXIT_OK);
    expect(textIo.out).toBe(
      'Attached annotation ann_1 at SKILL.md:3-3 (author: agent:skill-lens)\n',
    );
    expect(fixture.requests[0]?.url).toBe('/api/v1/hitl/tasks/cli-review-1/annotations');
    expect(JSON.parse(fixture.requests[0]?.body ?? '{}')).toEqual({
      path: 'SKILL.md',
      startLine: 3,
      endLine: 3,
      quote: 'Refund by doubling non-negative amounts.',
      body: 'Name the guard explicitly.',
      suggestion: 'Refund by doubling only non-negative amounts.',
      source: 'review-bot',
    });

    const minimalIo = io(env);
    await executeHitlAnnotate(
      'cli-review-1',
      { path: ' SKILL.md ', quote: 'q', body: 'b', format: 'json' },
      minimalIo,
    );
    expect(minimalIo.code).toBe(HITL_EXIT_OK);
    expect(JSON.parse(minimalIo.out)).toEqual(ANNOTATION_RESPONSE);
    expect(JSON.parse(fixture.requests[1]?.body ?? '{}')).toEqual({
      path: 'SKILL.md',
      quote: 'q',
      body: 'b',
    });
  });

  it('refuses an unsupported format, missing fields and malformed line numbers', async () => {
    const cases: Array<{ opts: Record<string, string>; message: string }> = [
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', format: 'xml' },
        message: "unsupported format 'xml'",
      },
      { opts: { quote: 'q', body: 'b' }, message: '--path is required' },
      { opts: { path: '   ', quote: 'q', body: 'b' }, message: '--path is required' },
      { opts: { path: 'SKILL.md', body: 'b' }, message: '--quote is required' },
      { opts: { path: 'SKILL.md', quote: '  ', body: 'b' }, message: '--quote is required' },
      { opts: { path: 'SKILL.md', quote: 'q' }, message: '--body is required' },
      { opts: { path: 'SKILL.md', quote: 'q', body: '  ' }, message: '--body is required' },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: 'abc' },
        message: '--start-line must be a positive integer',
      },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: '0' },
        message: '--start-line must be a positive integer',
      },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: '99999999999999999999' },
        message: '--start-line must be a positive integer',
      },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: '1', endLine: 'x' },
        message: '--end-line must be a positive integer',
      },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: '1', endLine: '1.5' },
        message: '--end-line must be a positive integer',
      },
      {
        opts: { path: 'SKILL.md', quote: 'q', body: 'b', startLine: '3', endLine: '2' },
        message: '--end-line must be greater than or equal to --start-line',
      },
    ];
    for (const entry of cases) {
      const captured = io({ CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:9' });
      await executeHitlAnnotate('cli-review-1', entry.opts, captured);
      expect(captured.code, entry.message).toBe(HITL_EXIT_USAGE);
      expect(captured.err).toContain(entry.message);
    }
  });

  it('requires a configured server and reports a protocol refusal', async () => {
    const noServer = io({});
    await executeHitlAnnotate(
      'cli-review-1',
      { path: 'SKILL.md', quote: 'q', body: 'b' },
      noServer,
    );
    expect(noServer.code).toBe(HITL_EXIT_USAGE);
    expect(noServer.err).toContain('HITL server is not configured');

    const fixture = await startFixture(() => ({
      status: 409,
      body: JSON.stringify({ code: 'E_HITL_CLOSED', message: 'task cli-review-1 is answered' }),
    }));
    const closedIo = io({ CODE_ANALYZER_SERVER_URL: fixture.url });
    await executeHitlAnnotate(
      'cli-review-1',
      { path: 'SKILL.md', quote: 'q', body: 'b' },
      closedIo,
    );
    expect(closedIo.code).toBe(HITL_EXIT_ERROR);
    expect(closedIo.err).toBe(
      '[code-analyzer] HITL 409 E_HITL_CLOSED: task cli-review-1 is answered\n',
    );
  });
});

const feedbackHandler: Handler = (request) => {
  if (request.url.endsWith('/review')) {
    return { status: 200, body: JSON.stringify({ review: FEEDBACK.review }) };
  }
  if (request.url.endsWith('/regeneration')) {
    return { status: 200, body: JSON.stringify({ request: FEEDBACK.regeneration }) };
  }
  if (request.url.endsWith('/tasks/cli-review-1')) {
    return { status: 200, body: JSON.stringify({ task: FEEDBACK.task }) };
  }
  return {
    status: 404,
    body: JSON.stringify({ code: 'E_HITL_TASK_UNKNOWN', message: 'no such task' }),
  };
};

describe('hitl feedback', () => {
  it('reads task, review and regeneration in one round-trip and prints all three formats', async () => {
    const fixture = await startFixture(feedbackHandler);
    const env = { CODE_ANALYZER_SERVER_URL: fixture.url };

    const textIo = io(env);
    await executeHitlFeedback('cli-review-1', {}, textIo);
    expect(textIo.code).toBe(HITL_EXIT_OK);
    expect(textIo.out).toContain('task: cli-review-1 (answered, revision 1)');
    expect(textIo.out).toContain('decision: request-changes by human:reviewer');
    expect(textIo.out).toContain('--- regeneration ---');
    expect(textIo.out.endsWith('Revise revision 1 of change set cs-cli-1.\n')).toBe(true);

    const jsonIo = io(env);
    await executeHitlFeedback('cli-review-1', { format: 'json' }, jsonIo);
    expect(jsonIo.code).toBe(HITL_EXIT_OK);
    expect(JSON.parse(jsonIo.out)).toEqual(FEEDBACK);

    const regenerationIo = io(env);
    await executeHitlFeedback('cli-review-1', { format: 'regeneration' }, regenerationIo);
    expect(regenerationIo.code).toBe(HITL_EXIT_OK);
    expect(regenerationIo.out).toBe('Revise revision 1 of change set cs-cli-1.');
  });

  it('refuses an unsupported format, a missing server URL, an unknown task and a network failure', async () => {
    const formatIo = io({});
    await executeHitlFeedback('cli-review-1', { format: 'brat' }, formatIo);
    expect(formatIo.code).toBe(HITL_EXIT_USAGE);
    expect(formatIo.err).toContain("unsupported format 'brat'");

    const noServerIo = io({});
    await executeHitlFeedback('cli-review-1', {}, noServerIo);
    expect(noServerIo.code).toBe(HITL_EXIT_USAGE);
    expect(noServerIo.err).toContain('HITL server is not configured');

    const fixture = await startFixture(feedbackHandler);
    const unknownIo = io({ CODE_ANALYZER_SERVER_URL: fixture.url });
    await executeHitlFeedback('missing', {}, unknownIo);
    expect(unknownIo.code).toBe(HITL_EXIT_ERROR);
    expect(unknownIo.err).toContain('HITL 404 E_HITL_TASK_UNKNOWN: no such task');

    const offlineFixture = await startFixture(feedbackHandler);
    const offlineUrl = offlineFixture.url;
    await offlineFixture.close();
    const offlineIo = io({ CODE_ANALYZER_SERVER_URL: offlineUrl });
    await executeHitlFeedback('cli-review-1', {}, offlineIo);
    expect(offlineIo.code).toBe(HITL_EXIT_ERROR);
    expect(offlineIo.err).toContain('HITL request failed:');
  });
});

describe('command tree and process seams', () => {
  it('parses open, annotate and feedback through commander with the real options', async () => {
    const fixture = await startFixture((request) => {
      if (request.url.endsWith('/annotations')) {
        return { status: 201, body: JSON.stringify(ANNOTATION_RESPONSE) };
      }
      if (request.url === '/api/v1/hitl/tasks') {
        return { status: 201, body: JSON.stringify(OPEN_RESPONSE) };
      }
      return feedbackHandler(request);
    });
    const env = { CODE_ANALYZER_SERVER_URL: fixture.url };

    const openIo = io(env, { 'snap.json': snapshotText() });
    const command = createHitlCommand(openIo);
    await command.parseAsync(['node', 'hitl', 'open', 'snap.json']);
    expect(openIo.code).toBe(HITL_EXIT_OK);
    expect(openIo.out).toContain('Opened review task cli-review-1');

    const annotateIo = io(env);
    const annotate = createHitlCommand(annotateIo);
    await annotate.parseAsync([
      'node',
      'hitl',
      'annotate',
      'cli-review-1',
      '--path',
      'SKILL.md',
      '--start-line',
      '3',
      '--end-line',
      '3',
      '--quote',
      'Refund by doubling non-negative amounts.',
      '--body',
      'Name the guard explicitly.',
      '--suggestion',
      'Refund by doubling only non-negative amounts.',
      '--source',
      'review-bot',
      '--format',
      'json',
    ]);
    expect(annotateIo.code).toBe(HITL_EXIT_OK);
    expect(JSON.parse(annotateIo.out)).toEqual(ANNOTATION_RESPONSE);
    expect(JSON.parse(fixture.requests[1]?.body ?? '{}')).toEqual({
      path: 'SKILL.md',
      startLine: 3,
      endLine: 3,
      quote: 'Refund by doubling non-negative amounts.',
      body: 'Name the guard explicitly.',
      suggestion: 'Refund by doubling only non-negative amounts.',
      source: 'review-bot',
    });

    const feedbackIo = io(env);
    const feedback = createHitlCommand(feedbackIo);
    await feedback.parseAsync([
      'node',
      'hitl',
      'feedback',
      'cli-review-1',
      '--format',
      'regeneration',
    ]);
    expect(feedbackIo.code).toBe(HITL_EXIT_OK);
    expect(feedbackIo.out).toBe('Revise revision 1 of change set cs-cli-1.');
  });

  it('exposes real process seams, with a readable temporary file and live streams', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ca-hitl-io-'));
    directories.push(directory);
    const file = join(directory, 'snapshot.json');
    writeFileSync(file, snapshotText());
    const processIo = hitlProcessIo({ CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:9' });
    expect(processIo.env['CODE_ANALYZER_SERVER_URL']).toBe('http://127.0.0.1:9');
    expect(parseHitlSnapshot(processIo.readFile(file))['title']).toBe(
      'Artifact review: refund-ops 1.0.0',
    );
    expect(typeof processIo.stdout).toBe('function');
    expect(typeof processIo.stderr).toBe('function');
    expect(typeof processIo.exit).toBe('function');
  });

  it('defaults to the real process environment', () => {
    expect(hitlProcessIo().env).toBe(process.env);
    expect(typeof hitlProcessIo().readFile).toBe('function');
  });
});
