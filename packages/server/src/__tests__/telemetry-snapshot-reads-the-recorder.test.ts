// The server's snapshot route: what the port recorded, read back over HTTP for the web Telemetry tab.
//
// **The route is always there and says what it has**: with telemetry off it answers 200 with `recording: false`
// rather than a 404, so the panel can explain an empty page; with `telemetry.snapshot.enabled` the server records
// through a bounded recorder that also feeds the Prometheus sink, so a scrape and a snapshot describe one traffic
// stream. `?limit=` caps each family and `totals` still reports the whole ring.

import { RecordingTelemetry, createTelemetry } from '@code-analyzer/core';
import { ToolRegistry } from '@code-analyzer/mcp';
import { describe, expect, it } from 'vitest';

import { createServer, type ServerInstance } from '../http-server.js';
import {
  DEFAULT_SNAPSHOT_LIMIT,
  MAX_SNAPSHOT_LIMIT,
  buildTelemetrySnapshot,
  parseSnapshotLimit,
  type TelemetrySnapshotResponse,
} from '../routes/telemetry.js';

import type { FastifyInstance } from 'fastify';

function registry(): ToolRegistry {
  const tools = new ToolRegistry();
  tools.register(
    'hello',
    'Say hello',
    { type: 'object', properties: {}, required: [] },
    async () => ({ content: [{ type: 'text' as const, text: 'hello' }] }),
    'all',
  );
  return tools;
}

async function withServer(
  config: Parameters<typeof createServer>[0]['config'],
  run: (app: FastifyInstance, server: ServerInstance) => Promise<void>,
  telemetry?: Parameters<typeof createServer>[0]['telemetry'],
): Promise<void> {
  const server = await createServer({
    registry: registry(),
    config,
    ...(telemetry === undefined ? {} : { telemetry }),
  });
  const app = server.app as FastifyInstance;
  try {
    await run(app, server);
  } finally {
    await app.close();
  }
}

async function snapshot(
  app: FastifyInstance,
  query = '',
): Promise<{ status: number; body: TelemetrySnapshotResponse }> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/telemetry/snapshot${query}`,
  });
  return {
    status: response.statusCode,
    body: JSON.parse(response.body) as TelemetrySnapshotResponse,
  };
}

describe('parseSnapshotLimit', () => {
  it('defaults on absent or unparseable input and clamps everything else to 1..MAX', () => {
    expect(parseSnapshotLimit(undefined)).toBe(DEFAULT_SNAPSHOT_LIMIT);
    expect(parseSnapshotLimit(null)).toBe(DEFAULT_SNAPSHOT_LIMIT);
    expect(parseSnapshotLimit('')).toBe(DEFAULT_SNAPSHOT_LIMIT);
    expect(parseSnapshotLimit('many')).toBe(DEFAULT_SNAPSHOT_LIMIT);
    expect(parseSnapshotLimit('25')).toBe(25);
    expect(parseSnapshotLimit('2.9')).toBe(2);
    expect(parseSnapshotLimit('0')).toBe(1);
    expect(parseSnapshotLimit('-3')).toBe(1);
    expect(parseSnapshotLimit('999999')).toBe(MAX_SNAPSHOT_LIMIT);
  });
});

describe('the telemetry snapshot route', () => {
  it('answers recording false with telemetry off, instead of a 404', async () => {
    await withServer(undefined, async (app) => {
      const { status, body } = await snapshot(app);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        enabled: false,
        recording: false,
        attributes: {},
        limit: DEFAULT_SNAPSHOT_LIMIT,
        totals: { spans: 0, points: 0, events: 0 },
        evicted: { spans: 0, points: 0, events: 0 },
        spans: [],
        points: [],
        events: [],
      });
      expect(body.diagnostics).not.toBeNull();
    });
  });

  it('records a real tool call and serves its span and metric points', async () => {
    await withServer(
      {
        telemetry: {
          snapshot: { enabled: true },
          attributes: { 'deployment.environment': 'test', 'service.name': 'code-analyzer' },
        },
      },
      async (app, server) => {
        expect(server.telemetry.enabled).toBe(true);
        const call = await app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          payload: { tool: 'hello', args: {} },
        });
        expect(call.statusCode).toBe(200);
        const { body } = await snapshot(app);
        expect(body.enabled).toBe(true);
        expect(body.recording).toBe(true);
        expect(body.attributes).toMatchObject({
          'deployment.environment': 'test',
          'service.name': 'code-analyzer',
        });
        expect(body.spans.map((span) => span.name)).toContain('mcp.tool');
        expect(body.totals.spans).toBe(body.spans.length);
        expect(body.points.some((point) => point.name === 'code_analyzer.mcp.tool.calls')).toBe(
          true,
        );
        expect(body.totals.points).toBe(body.points.length);
        expect(body.totals.events).toBe(body.events.length);
      },
    );
  });

  it('caps each family at ?limit= while totals still report the full buffer', async () => {
    await withServer({ telemetry: { snapshot: { enabled: true } } }, async (app) => {
      for (let index = 0; index < 3; index += 1) {
        const call = await app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          payload: { tool: 'hello', args: {} },
        });
        expect(call.statusCode).toBe(200);
      }
      const all = (await snapshot(app)).body;
      const capped = (await snapshot(app, '?limit=1')).body;
      expect(all.totals.spans).toBe(3);
      expect(all.totals.points).toBeGreaterThan(3);
      expect(capped.limit).toBe(1);
      expect(capped.spans).toHaveLength(1);
      expect(capped.spans).toEqual([all.spans.at(-1)]);
      expect(capped.points).toHaveLength(1);
      expect(capped.points).toEqual([all.points.at(-1)]);
      expect(capped.totals).toEqual(all.totals);
    });
  });

  it('feeds the Prometheus scrape from the same recorder, so both describe one traffic stream', async () => {
    await withServer(
      { telemetry: { snapshot: { enabled: true }, prometheus: { enabled: true } } },
      async (app) => {
        for (let index = 0; index < 2; index += 1) {
          const call = await app.inject({
            method: 'POST',
            url: '/api/v1/tools/call',
            payload: { tool: 'hello', args: {} },
          });
          expect(call.statusCode).toBe(200);
        }
        const metrics = await app.inject({ method: 'GET', url: '/metrics' });
        expect(metrics.statusCode).toBe(200);
        expect(metrics.body).toContain(
          'code_analyzer_mcp_tool_calls_total{outcome="ok",tool="hello"} 2',
        );
        const { body } = await snapshot(app);
        const calls = body.points.filter((point) => point.name === 'code_analyzer.mcp.tool.calls');
        expect(calls).toHaveLength(2);
        expect(calls.reduce((sum, point) => sum + point.value, 0)).toBe(2);
      },
    );
  });

  it('reads a host-supplied recorder through the same route', async () => {
    const host = new RecordingTelemetry({ attributes: { 'tenant.id': 'acme' } });
    host.counter('host.calls', 1);
    await withServer(
      {},
      async (app) => {
        const { body } = await snapshot(app);
        expect(body.enabled).toBe(true);
        expect(body.recording).toBe(true);
        expect(body.attributes).toMatchObject({ 'tenant.id': 'acme' });
        expect(body.points.map((point) => point.name)).toContain('code_analyzer.host.calls');
      },
      host,
    );
  });

  it('reports recording false for an enabled port that keeps no recorder', async () => {
    const host = createTelemetry({ mode: 'all', sink: {} });
    await withServer(
      {},
      async (app) => {
        const { body } = await snapshot(app);
        expect(body.enabled).toBe(true);
        expect(body.recording).toBe(false);
        expect(body.spans).toEqual([]);
      },
      host,
    );
  });
});

describe('buildTelemetrySnapshot', () => {
  it('reports a null diagnostics when a port exposes none', () => {
    const minimal = {
      enabled: true,
      attributes: { env: 'x' },
      startSpan: () => {
        throw new Error('not called');
      },
      counter: () => undefined,
      histogram: () => undefined,
      gauge: () => undefined,
      event: () => undefined,
      validation: () => undefined,
      child: () => minimal,
      flush: async () => undefined,
    };
    const body = buildTelemetrySnapshot(minimal, '3');
    expect(body.diagnostics).toBeNull();
    expect(body.recording).toBe(false);
    expect(body.limit).toBe(3);
  });
});
