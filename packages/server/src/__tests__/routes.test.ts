// @code-analyzer/server — Routes Tests

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';

import { registerHealthRoutes, buildHealthResponse } from '../routes/health.js';
import { registerToolRoutes } from '../routes/tools.js';
import { registerSSERoutes, sendSSEEvent } from '../routes/sse.js';
import { registerErrorHandler } from '../middleware/error-handler.js';
import { resolveConfig } from '../server-config.js';
import { ToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { HealthCheckRegistry } from '@code-analyzer/core';

// ---------------------------------------------------------------------------
// Health Routes
// ---------------------------------------------------------------------------

describe('registerHealthRoutes', () => {
  let app: FastifyInstance;
  const config = resolveConfig();

  beforeEach(() => {
    app = Fastify({ logger: false });
    const health = new HealthCheckRegistry();
    registerHealthRoutes(app, config, health);
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET / should return service info', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.service).toBe('code-analyzer');
    expect(body.version).toBeDefined();
    expect(body.docs).toBeDefined();
    expect(body.health).toBeDefined();
  });

  it('GET /health should return health status', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toMatch(/^(healthy|degraded|unhealthy)$/);
    // Finite and non-negative: a registry created and read inside the same clock tick reports 0.
    expect(Number.isFinite(body.uptime)).toBe(true);
    expect(body.uptime).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(body.checks)).toBe(true);
  });

  it('GET /api/v1/health should return full health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      version: unknown;
      checks: unknown;
      name: string;
      environment: string;
    };
    expect(body.version).toBeDefined();
    expect(Array.isArray(body.checks)).toBe(true);
    // The payload names the service it belongs to, so a client does not have to default those two fields itself.
    expect(body.name).toBe('code-analyzer');
    expect(body.environment).toBe('production');
  });

  it('GET /api/v1/health/live should return alive status', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/live' });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('alive');
  });

  it('GET /api/v1/health/ready should return ready status', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/ready' });
    expect(res.statusCode).toBe(200);
  });

  it('GET /api/v1/health/ready should return 503 when not ready', async () => {
    // Create a separate app with a custom health registry where readiness is false
    const app2 = Fastify({ logger: false });
    const health2 = new HealthCheckRegistry();
    // Register a critical check that always fails to force unhealthy status
    health2.register({
      name: 'failing_critical',
      critical: true,
      timeout: 1000,
      check: async () => ({ name: 'failing_critical', status: 'fail', message: 'Always fails' }),
    });
    registerHealthRoutes(app2, config, health2);
    await app2.ready();

    const res = await app2.inject({ method: 'GET', url: '/api/v1/health/ready' });
    expect(res.statusCode).toBe(503);

    await app2.close();
  });

  it('GET /custom/health/ready should work with custom apiPrefix', async () => {
    const app2 = Fastify({ logger: false });
    const customConfig = resolveConfig({ apiPrefix: '/custom' });
    const health2 = new HealthCheckRegistry();
    registerHealthRoutes(app2, customConfig, health2);
    await app2.ready();

    const res = await app2.inject({ method: 'GET', url: '/custom/health/ready' });
    expect(res.statusCode).toBe(200);

    await app2.close();
  });
});

// ---------------------------------------------------------------------------
// buildHealthResponse helper
// ---------------------------------------------------------------------------

describe('buildHealthResponse', () => {
  it('should include memory metrics', () => {
    const result = buildHealthResponse(resolveConfig(), Date.now());
    expect(result.checks.memory.heapUsedMB).toBeGreaterThan(0);
    expect(result.checks.memory.heapTotalMB).toBeGreaterThan(0);
    expect(result.checks.memory.rssMB).toBeGreaterThan(0);
  });

  // The heap is stubbed so that both arms are actually taken.
  //
  // The previous version of this test re-implemented the production condition as a
  // test-side `if`, so it asserted whatever the machine happened to be at: on a normal
  // heap it only ever checked the `else` branch, and the `'degraded'` / `'warn'` paths
  // had never executed. If the condition itself were wrong, the test would still pass.
  function stubHeap(heapUsedMB: number, heapTotalMB: number): void {
    vi.spyOn(process, 'memoryUsage').mockReturnValue({
      rss: 0,
      heapTotal: heapTotalMB * 1024 * 1024,
      heapUsed: heapUsedMB * 1024 * 1024,
      external: 0,
      arrayBuffers: 0,
    } as NodeJS.MemoryUsage);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should mark degraded when heap is above 90%', () => {
    stubHeap(95, 100);

    const result = buildHealthResponse(resolveConfig(), Date.now());

    expect(result.status).toBe('degraded');
    expect(result.checks.memory.status).toBe('warn');
  });

  it('should report ok on a healthy heap', () => {
    stubHeap(10, 100);

    const result = buildHealthResponse(resolveConfig(), Date.now());

    expect(result.status).toBe('ok');
    expect(result.checks.memory.status).toBe('ok');
  });

  it('should have valid timestamp', () => {
    const result = buildHealthResponse(resolveConfig(), Date.now());
    expect(new Date(result.timestamp).getTime()).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Tool Routes
// ---------------------------------------------------------------------------

describe('registerToolRoutes', () => {
  let app: FastifyInstance;
  let registry: ToolRegistry;
  const config = resolveConfig();

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerErrorHandler(app);

    // Create a minimal registry with mock tools
    registry = new ToolRegistry();
    registry.register(
      'hello',
      'Say hello',
      { type: 'object', properties: {}, required: [] },
      async (_args) => ({
        content: [{ type: 'text', text: 'Hello, world!' }],
      }),
      'all',
    );
    registry.register(
      'echo',
      'Echo input',
      { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
      async (args) => ({
        content: [{ type: 'text', text: `Echo: ${args['message']}` }],
      }),
      'analysis',
    );
    registry.register(
      'error_tool',
      'Always errors',
      { type: 'object', properties: {}, required: [] },
      async () => {
        throw new Error('Simulated failure');
      },
      'analysis',
    );

    registerToolRoutes(app, config, () => registry);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/tools/list', () => {
    it('should list all tools', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.total).toBe(3);
      expect(body.tools.length).toBe(3);
      expect(body.tools.map((t: { name: string }) => t.name)).toContain('hello');
      expect(body.tools.map((t: { name: string }) => t.name)).toContain('echo');
    });

    it('should include tool metadata', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      const body = JSON.parse(res.body);
      const helloTool = body.tools.find((t: { name: string }) => t.name === 'hello');
      expect(helloTool.description).toBe('Say hello');
      expect(helloTool.category).toBe('all');
    });
  });

  describe('POST /api/v1/tools/call', () => {
    it('should call a tool and return result', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'hello', args: {} },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.tool).toBe('hello');
      expect(body.success).toBe(true);
      expect(body.content[0].text).toBe('Hello, world!');
    });

    it('should pass arguments to the tool', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'echo', args: { message: 'test' } },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.content[0].text).toBe('Echo: test');
    });

    it('should return 400 when tool name is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { args: {} },
      });
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error).toBe('INVALID_REQUEST');
    });

    it('should return 400 when body is empty', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    });

    it('should return 404 for unknown tool', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'nonexistent' },
      });
      expect(res.statusCode).toBe(404);
      const body = JSON.parse(res.body);
      expect(body.error).toBe('TOOL_NOT_FOUND');
    });

    it('should handle tool errors gracefully', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'error_tool' },
      });
      // The registry catches the error and returns it as an error content item
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(false);
      expect(body.isError).toBe(true);
    });

    it('should mark error results appropriately', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'echo' }, // missing required 'message' param
      });
      // Tool validation error will produce isError result
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.tool).toBe('echo');
    });

    it('returns 500 when the registry itself rejects with an Error', async () => {
      // ToolRegistry.execute swallows tool-handler errors internally, so the
      // route's try/catch only triggers when execute itself rejects — a
      // contract-level failure worth defending against.
      vi.spyOn(registry, 'execute').mockRejectedValue(new Error('registry exploded'));
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'hello', args: {} },
      });
      expect(res.statusCode).toBe(500);
      const body = JSON.parse(res.body);
      expect(body.error).toBe('TOOL_EXECUTION_FAILED');
      expect(body.message).toBe('registry exploded');
      expect(body.tool).toBe('hello');
    });

    it('stringifies a non-Error rejection from the registry', async () => {
      vi.spyOn(registry, 'execute').mockRejectedValue('non-error rejection');
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'hello', args: {} },
      });
      expect(res.statusCode).toBe(500);
      const body = JSON.parse(res.body);
      expect(body.error).toBe('TOOL_EXECUTION_FAILED');
      expect(body.message).toBe('non-error rejection');
    });
  });
});

// ---------------------------------------------------------------------------
// SSE Routes
// ---------------------------------------------------------------------------

describe('registerSSERoutes', () => {
  let app: FastifyInstance;
  let registry: ToolRegistry;
  const config = resolveConfig();

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerErrorHandler(app);

    registry = new ToolRegistry();
    registry.register(
      'ping',
      'Send ping',
      { type: 'object', properties: {}, required: [] },
      async () => ({
        content: [{ type: 'text', text: 'pong' }],
      }),
      'all',
    );

    registerSSERoutes(app, config, () => registry);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/v1/sse should register SSE route (streaming connection)', async () => {
    // SSE endpoints keep the connection open, so we verify the route is registered via route listing
    const routes = app.printRoutes();
    expect(routes).toContain('api/v1/sse');
  }, 15000);

  it('POST /api/v1/sse/event should process tool calls', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/sse/event',
      payload: { tool: 'ping' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.processed).toBe(true);
    expect(body.result.success).toBe(true);
    expect(body.result.tool).toBe('ping');
  });

  it('POST /api/v1/sse/event should return 400 without tool', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/sse/event',
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET /api/v1/sse/connections should return connection count', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/sse/connections' });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(typeof body.activeConnections).toBe('number');
    expect(Array.isArray(body.connections)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// sendSSEEvent helper
// ---------------------------------------------------------------------------

describe('sendSSEEvent', () => {
  it('should write SSE formatted event', () => {
    const chunks: string[] = [];
    const mockRes = {
      write: (chunk: string): boolean => {
        chunks.push(chunk);
        return true;
      },
    };

    sendSSEEvent(mockRes, 'test_event', { key: 'value' });

    const output = chunks.join('');
    expect(output).toContain('event: test_event');
    expect(output).toContain('data: {"key":"value"}');
  });

  it('should handle complex data objects', () => {
    const chunks: string[] = [];
    const mockRes = {
      write: (chunk: string) => {
        chunks.push(chunk);
        return true;
      },
    };

    sendSSEEvent(mockRes, 'update', { items: [1, 2, 3]!, nested: { a: 1 } });
    expect(chunks.join('')).toContain('data: {"items":[1,2,3],"nested":{"a":1}}');
  });
});

// ---------------------------------------------------------------------------
// Tool routes — the server's default store
// ---------------------------------------------------------------------------

interface ProbeReply {
  success: boolean;
  content: { text: string }[];
}

describe('registerToolRoutes default store', () => {
  let app: FastifyInstance;
  let registry: ToolRegistry;
  const defaultStore = { name: 'server-default-store' };
  const config = resolveConfig();

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerErrorHandler(app);
    registry = new ToolRegistry();
    registry.register(
      'store_probe',
      'Report the store the tool was handed',
      { type: 'object', properties: {}, required: [] },
      async (_args, store) => ({
        content: [{ type: 'text', text: JSON.stringify({ received: store ?? null }) }],
      }),
      'all',
    );
    registerToolRoutes(
      app,
      config,
      () => registry,
      () => defaultStore,
    );
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('hands the server default store to a tool call that carries none of its own', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tools/call',
      payload: { tool: 'store_probe', args: {} },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as ProbeReply;
    expect(body.success).toBe(true);
    const payload = JSON.parse(body.content[0]!.text) as { received: unknown };
    expect(payload.received).toEqual(defaultStore);
  });

  it('lets an explicit body store win over the server default', async () => {
    const explicit = { name: 'caller-store' };
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tools/call',
      payload: { tool: 'store_probe', args: {}, store: explicit },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as ProbeReply;
    const payload = JSON.parse(body.content[0]!.text) as { received: unknown };
    expect(payload.received).toEqual(explicit);
  });
});

describe('registerToolRoutes default store as a context', () => {
  const config = resolveConfig();

  it('wraps the server graph store in one ToolContext shared across calls', async () => {
    const app = Fastify({ logger: false });
    registerErrorHandler(app);
    const registry = new ToolRegistry();
    const store = new InMemoryGraphStore();
    store.insertNode({
      projectId: 'route-probe',
      label: 'Function',
      name: 'probe',
      qualifiedName: 'route-probe.probe',
      filePath: '/route-probe/probe.ts',
      startLine: 1,
      endLine: 2,
      language: 'typescript',
      properties: { name: 'probe' },
      complexity: 1,
      isExported: true,
    });
    const handed: unknown[] = [];
    registry.register(
      'context_probe',
      'Report whether the store arrived as a ToolContext',
      { type: 'object', properties: {}, required: [] },
      async (_args, storeArg) => {
        handed.push(storeArg);
        const isContext = ToolContextImpl.isToolContext(storeArg);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                isContext,
                nodeCount: isContext ? storeArg.store.getAllNodes().length : 0,
              }),
            },
          ],
        };
      },
      'all',
    );
    registerToolRoutes(
      app,
      config,
      () => registry,
      () => store,
    );
    await app.ready();
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'context_probe', args: {} },
      });
      const second = await app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'context_probe', args: {} },
      });
      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      const payload = JSON.parse((JSON.parse(first.body) as ProbeReply).content[0]!.text) as {
        isContext: boolean;
        nodeCount: number;
      };
      expect(payload).toEqual({ isContext: true, nodeCount: 1 });
      expect(handed[0]).toBe(handed[1]);
      expect(handed[0]).toBeInstanceOf(ToolContextImpl);
    } finally {
      await app.close();
    }
  });
});
