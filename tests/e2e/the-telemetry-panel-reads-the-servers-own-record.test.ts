// The user story: "I open the Telemetry tab on a server that keeps a snapshot. I call a tool over HTTP with my own
// traceparent, and the page can show the span under my trace id, the metric point the call produced, and the host
// dimension the deployment stamps. On a server without the snapshot switch the same route says recording false, and
// the tool list it answers is byte-identical to the recording server's."
//
// Drives the real HTTP server over local sockets with the shipped tool registry: no model call, no network.

import { createToolRegistry } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { describe, expect, it } from 'vitest';

/** The slice of the server's app this test drives; `ServerInstance.app` is typed `any` on purpose. */
interface Injectable {
  inject(options: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    payload?: Record<string, unknown>;
  }): Promise<{ statusCode: number; body: string }>;
}

interface SnapshotBody {
  enabled: boolean;
  recording: boolean;
  attributes: Record<string, unknown>;
  totals: { spans: number; points: number; events: number };
  spans: Array<{
    name: string;
    traceId: string;
    parentSpanId?: string;
    attributes: Record<string, unknown>;
    status?: string;
  }>;
  points: Array<{ kind: string; name: string; value: number; attributes: Record<string, unknown> }>;
}

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT_ID = '00f067aa0ba902b7';

const QUIET_LOGGING = {
  enabled: false,
  level: 'silent' as const,
  includeBody: false,
  pretty: false,
};

describe('the telemetry panel reads the server’s own record', () => {
  it('serves the traced tool call, its metric point and the host dimension, and matches a silent server’s answers', async () => {
    const recording = await createServer({
      registry: createToolRegistry(),
      config: {
        port: 0,
        logging: QUIET_LOGGING,
        telemetry: {
          snapshot: { enabled: true },
          attributes: { 'deployment.environment': 'e2e', 'service.name': 'code-analyzer' },
        },
      },
    });
    let listWithRecorder: string;
    try {
      const app = recording.app as Injectable;
      const call = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        headers: { traceparent: `00-${TRACE_ID}-${PARENT_ID}-01` },
        payload: { tool: 'list_projects', args: {} },
      });
      expect(call.statusCode).toBe(200);
      const listed = await app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      expect(listed.statusCode).toBe(200);
      listWithRecorder = listed.body;

      const answer = await app.inject({
        method: 'GET',
        url: '/api/v1/telemetry/snapshot?limit=50',
      });
      expect(answer.statusCode).toBe(200);
      const body = JSON.parse(answer.body) as SnapshotBody;
      expect(body.enabled).toBe(true);
      expect(body.recording).toBe(true);
      expect(body.attributes).toMatchObject({
        'deployment.environment': 'e2e',
        'service.name': 'code-analyzer',
      });
      expect(body.totals.spans).toBe(body.spans.length);

      const span = body.spans.find((entry) => entry.name === 'mcp.tool');
      expect(span).toBeDefined();
      expect(span?.traceId).toBe(TRACE_ID);
      expect(span?.parentSpanId).toBe(PARENT_ID);
      expect(span?.attributes).toMatchObject({
        tool: 'list_projects',
        outcome: 'ok',
        'mcp.method.name': 'tools/call',
      });
      expect(span?.status).toBe('ok');

      const calls = body.points.filter((point) => point.name === 'code_analyzer.mcp.tool.calls');
      expect(calls).toHaveLength(1);
      expect(calls[0]?.kind).toBe('counter');
      expect(calls[0]?.value).toBe(1);
      expect(calls[0]?.attributes).toMatchObject({ tool: 'list_projects', outcome: 'ok' });
    } finally {
      await recording.app.close();
    }

    const silent = await createServer({
      registry: createToolRegistry(),
      config: { port: 0, logging: QUIET_LOGGING },
    });
    try {
      const app = silent.app as Injectable;
      const listed = await app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      expect(listed.body).toBe(listWithRecorder);
      const answer = await app.inject({ method: 'GET', url: '/api/v1/telemetry/snapshot' });
      expect(answer.statusCode).toBe(200);
      expect(JSON.parse(answer.body) as SnapshotBody).toMatchObject({
        enabled: false,
        recording: false,
        attributes: {},
        totals: { spans: 0, points: 0, events: 0 },
        spans: [],
        points: [],
      });
    } finally {
      await silent.app.close();
    }
  });
});
