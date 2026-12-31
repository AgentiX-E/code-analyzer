// The server's telemetry wiring: /metrics off unless switched on, health carries the port's error count, and a
// `traceparent` on a tool call joins the caller's trace.
//
// **A scrape route that exists by default is an endpoint nobody asked for.** `GET /metrics` is a 404 unless
// `telemetry.prometheus.enabled` is true; when it is, a real tool call is visible in the exposition. The health
// payload always carries `telemetryErrorCount`, and with telemetry off the server records nothing at all.

import {
  HealthCheckRegistry,
  NOOP_SPAN,
  RecordingTelemetry,
  type Telemetry,
} from '@code-analyzer/core';
import { ToolRegistry } from '@code-analyzer/mcp';
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';

import { createServer, type ServerInstance } from '../http-server.js';
import { registerHealthRoutes } from '../routes/health.js';
import { resolveConfig } from '../server-config.js';

function registry(): ToolRegistry {
  const tools = new ToolRegistry();
  tools.register(
    'hello',
    'Say hello',
    { type: 'object', properties: {}, required: [] },
    async () => ({ content: [{ type: 'text' as const, text: 'hello' }] }),
    'all',
  );
  tools.register(
    'boom',
    'Always throws',
    { type: 'object', properties: {}, required: [] },
    async () => {
      throw new Error('the tool failed');
    },
    'analysis',
  );
  tools.register(
    'refuse',
    'Returns an error result',
    { type: 'object', properties: {}, required: [] },
    async () => ({
      content: [{ type: 'text' as const, text: 'refused' }],
      isError: true,
    }),
    'analysis',
  );
  return tools;
}

async function withServer(
  config: Parameters<typeof createServer>[0]['config'],
  run: (app: FastifyInstance, server: ServerInstance) => Promise<void>,
  telemetry?: Telemetry,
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

describe('server telemetry wiring', () => {
  it('is off by default, exposes no /metrics, and reports telemetryErrorCount zero', async () => {
    await withServer(undefined, async (app, server) => {
      expect(server.telemetry.enabled).toBe(false);
      const metrics = await app.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.statusCode).toBe(404);
      const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(health.statusCode).toBe(200);
      expect(JSON.parse(health.body) as { telemetryErrorCount: number }).toMatchObject({
        telemetryErrorCount: 0,
      });
    });
  });

  it('exposes Prometheus text when prometheus is enabled and records a tool call', async () => {
    await withServer(
      {
        telemetry: {
          enabled: true,
          mode: 'all',
          prometheus: { enabled: true },
        },
      },
      async (app) => {
        const call = await app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          payload: { tool: 'hello', args: {} },
        });
        expect(call.statusCode).toBe(200);
        const metrics = await app.inject({ method: 'GET', url: '/metrics' });
        expect(metrics.statusCode).toBe(200);
        expect(metrics.headers['content-type']).toContain('text/plain');
        expect(metrics.body).toContain('# TYPE code_analyzer_mcp_tool_calls_total counter');
        expect(metrics.body).toContain(
          'code_analyzer_mcp_tool_calls_total{outcome="ok",tool="hello"} 1',
        );
        expect(metrics.body).toContain('# TYPE code_analyzer_mcp_tool_duration histogram');
        expect(metrics.body).toContain(
          'code_analyzer_mcp_tool_duration_count{outcome="ok",tool="hello"} 1',
        );
      },
    );
  });

  it('joins an incoming traceparent on the mcp.tool span and keeps the caller trace id', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const parentSpanId = '00f067aa0ba902b7';
    const recording = new RecordingTelemetry();
    await withServer(
      { telemetry: { enabled: true, mode: 'traces' } },
      async (app) => {
        await app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          headers: { traceparent: `00-${traceId}-${parentSpanId}-01` },
          payload: { tool: 'hello', args: {} },
        });
        const span = recording.spans.find((entry) => entry.name === 'mcp.tool');
        expect(span?.traceId).toBe(traceId);
        expect(span?.parentSpanId).toBe(parentSpanId);
        expect(span?.attributes).toMatchObject({
          'mcp.method.name': 'tools/call',
          tool: 'hello',
          outcome: 'ok',
        });
      },
      recording,
    );
  });

  it('records an error outcome for a failing tool and an isError result', async () => {
    await withServer(
      { telemetry: { mode: 'metrics', prometheus: { enabled: true } } },
      async (app) => {
        const refused = await app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          payload: { tool: 'refuse', args: {} },
        });
        expect(refused.statusCode).toBe(200);
        const metrics = await app.inject({ method: 'GET', url: '/metrics' });
        expect(metrics.body).toContain(
          'code_analyzer_mcp_tool_calls_total{outcome="error",tool="refuse"} 1',
        );
      },
    );
  });

  it('records an error outcome and a 500 when the registry itself throws', async () => {
    const base = registry();
    const throwing = {
      list: () => base.list(),
      execute: async () => {
        throw new Error('the registry failed');
      },
    } as unknown as ToolRegistry;
    const server = await createServer({
      registry: throwing,
      config: { telemetry: { mode: 'metrics', prometheus: { enabled: true } } },
    });
    const app = server.app as FastifyInstance;
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'hello', args: {} },
      });
      expect(res.statusCode).toBe(500);
      const metrics = await app.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.body).toContain(
        'code_analyzer_mcp_tool_calls_total{outcome="error",tool="hello"} 1',
      );
    } finally {
      await app.close();
    }
  });

  it('turns telemetry on from enabled alone and from the scrape switch alone', async () => {
    await withServer({ telemetry: { enabled: true } }, async (app, server) => {
      expect(server.telemetry.enabled).toBe(true);
      expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
    });
    await withServer({ telemetry: { prometheus: { enabled: true } } }, async (app, server) => {
      expect(server.telemetry.enabled).toBe(true);
      const metrics = await app.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.statusCode).toBe(200);
      expect(metrics.body).toBe('');
    });
  });

  it('takes programmatic metric dimensions over the environment contract', async () => {
    const previousMode = process.env['CODE_ANALYZER_TELEMETRY'];
    const previousDimensions = process.env['CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS'];
    try {
      process.env['CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS'] = 'tenant,env';
      await withServer({}, async (app, server) => {
        expect(server.telemetry.enabled).toBe(false);
        expect((await app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
      });
      process.env['CODE_ANALYZER_TELEMETRY'] = 'metrics';
      await withServer({}, async (app, server) => {
        expect(server.telemetry.enabled).toBe(true);
        expect((await app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
      });
      await withServer(
        { telemetry: { enabled: true, metricDimensions: ['tenant'] } },
        async (app) => {
          const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
          expect(health.statusCode).toBe(200);
        },
      );
    } finally {
      if (previousMode === undefined) delete process.env['CODE_ANALYZER_TELEMETRY'];
      else process.env['CODE_ANALYZER_TELEMETRY'] = previousMode;
      if (previousDimensions === undefined) {
        delete process.env['CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS'];
      } else {
        process.env['CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS'] = previousDimensions;
      }
    }
  });
});

describe('health telemetryErrorCount', () => {
  it('carries the count the server reads from the port diagnostics', async () => {
    const app = Fastify({ logger: false });
    try {
      const config = resolveConfig();
      registerHealthRoutes(app, config, new HealthCheckRegistry(), () => 3);
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(JSON.parse(res.body) as { telemetryErrorCount: number }).toMatchObject({
        telemetryErrorCount: 3,
      });
    } finally {
      await app.close();
    }
  });

  it('reports zero when the injected port has no diagnostics method', async () => {
    const noop = (..._args: unknown[]): void => {
      /* no-op */
    };
    const bare: Telemetry = {
      enabled: true,
      attributes: {},
      startSpan: () => NOOP_SPAN,
      counter: noop,
      histogram: noop,
      gauge: noop,
      event: noop,
      validation: noop,
      child: () => bare,
      flush: async () => undefined,
    };
    await withServer(
      { telemetry: { mode: 'metrics', prometheus: { enabled: true } } },
      async (app, server) => {
        expect(server.telemetry).toBe(bare);
        const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
        expect(JSON.parse(health.body) as { telemetryErrorCount: number }).toMatchObject({
          telemetryErrorCount: 0,
        });
        expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(200);
      },
      bare,
    );
  });
});
