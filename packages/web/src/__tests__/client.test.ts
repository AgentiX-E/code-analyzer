// @code-analyzer/web — API Client Tests
import { describe, it, expect, beforeEach, vi } from 'vitest';
// `client` is a value, so `client.ApiError` is usable as a value but not as a type; the module
// namespace supplies the type positions.
import * as clientApi from '../api/client';

// We need to mock fetch before importing the module
const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

interface ToolCallBody {
  tool: string;
  args: Record<string, unknown>;
}

/** The JSON body of the nth fetch call, typed once so each test reads fields without repeating the walk. */
function requestBody(callIndex = 0): ToolCallBody {
  const init = mockFetch.mock.calls[callIndex]?.[1] as RequestInit | undefined;
  return JSON.parse(init?.body as string) as ToolCallBody;
}

// ---------------------------------------------------------------------------
// Health endpoints
// ---------------------------------------------------------------------------

describe('getHealth', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should return health response on success', async () => {
    const healthData = {
      status: 'ok',
      timestamp: '2025-01-01T00:00:00Z',
      uptime: 123456,
      version: '0.1.0',
      name: 'code-analyzer',
      environment: 'production',
      checks: {
        server: { status: 'ok', uptime: 123456 },
        memory: { status: 'ok', heapUsedMB: 50, heapTotalMB: 200, rssMB: 150 },
      },
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(healthData),
    });

    const result = await client.getHealth();
    expect(result.status).toBe('ok');
    expect(result.uptime).toBe(123456);
    expect(result.checks.memory.heapUsedMB).toBe(50);
  });

  it('normalizes the registry payload /api/v1/health actually sends', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'healthy',
          uptime: 12000,
          timestamp: '2026-12-29T00:00:00Z',
          version: '0.1.0',
          name: 'code-analyzer',
          environment: 'production',
          checks: [
            {
              name: 'memory-usage',
              status: 'pass',
              details: { heapUsed: 1048576, heapTotal: 4194304, rss: 2097152 },
            },
          ],
        }),
    });

    const result = await client.getHealth();
    expect(result.status).toBe('ok');
    expect(result.checks.memory).toEqual({
      status: 'ok',
      heapUsedMB: 1,
      heapTotalMB: 4,
      rssMB: 2,
    });
  });

  it('should throw ApiError on non-ok response', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      json: () => Promise.resolve({ message: 'Server down' }),
    });

    try {
      await client.getHealth();
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(client.ApiError);
      expect((err as clientApi.ApiError).status).toBe(503);
      expect((err as clientApi.ApiError).message).toBe('Server down');
    }
  });

  it('should throw NetworkError on fetch failure', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Connection refused'));

    try {
      await client.getHealth();
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(client.NetworkError);
      expect((err as clientApi.NetworkError).message).toBe('Connection refused');
    }
  });

  it('should throw NetworkError on non-Error fetch failure', async () => {
    mockFetch.mockRejectedValueOnce('just a string error');

    try {
      await client.getHealth();
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(client.NetworkError);
      expect((err as clientApi.NetworkError).message).toBe('Network request failed');
    }
  });

  it('should handle non-JSON error body gracefully', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      json: () => Promise.reject(new Error('Not JSON')),
    });

    try {
      await client.getHealth();
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(client.ApiError);
      expect((err as clientApi.ApiError).message).toContain('HTTP 500');
    }
  });
});

describe('getApiHealth', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should fetch from /api/v1/health', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          timestamp: '',
          uptime: 0,
          version: '',
          name: '',
          environment: '',
          checks: {
            server: { status: 'ok' as const, uptime: 0 },
            memory: { status: 'ok' as const, heapUsedMB: 0, heapTotalMB: 0, rssMB: 0 },
          },
        }),
    });

    await client.getApiHealth();
    const url = mockFetch.mock.calls[0]![0];
    expect(url).toBe('/api/v1/health');
  });
});

describe('getServiceInfo', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should return service info from root endpoint', async () => {
    const info = {
      service: 'code-analyzer',
      version: '0.1.0',
      docs: '/api/v1/tools/list',
      health: '/api/v1/health',
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(info),
    });

    const result = await client.getServiceInfo();
    expect(result.service).toBe('code-analyzer');
    expect(result.version).toBe('0.1.0');
  });
});

// ---------------------------------------------------------------------------
// Tool endpoints
// ---------------------------------------------------------------------------

describe('getToolList', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should return tool list', async () => {
    const toolList = {
      total: 3,
      tools: [
        { name: 'search_code', description: 'Search code', category: 'analysis' },
        { name: 'analyze_repository', description: 'Analyze repo', category: 'all' },
        { name: 'index_status', description: 'Get status', category: 'all' },
      ],
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(toolList),
    });

    const result = await client.getToolList();
    expect(result.total).toBe(3);
    expect(result.tools).toHaveLength(3);
    expect(result.tools[0]!.name).toBe('search_code');
    expect(mockFetch.mock.calls[0]![0]).toBe('/api/v1/tools/list');
  });

  it('should throw on error', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Error',
      json: () => Promise.resolve({ message: 'fail' }),
    });

    try {
      await client.getToolList();
      expect.fail('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(client.ApiError);
    }
  });
});

describe('callTool', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should call a tool with args', async () => {
    const response = {
      tool: 'search_code',
      success: true,
      isError: false,
      content: [{ type: 'text' as const, text: 'result' }],
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    const result = await client.callTool('search_code', { query: 'test' });
    expect(result.tool).toBe('search_code');
    expect(result.success).toBe(true);
    expect(result.content[0]!.text).toBe('result');
    expect(mockFetch.mock.calls[0]![0]).toBe('/api/v1/tools/call');

    // Verify request body
    const body = requestBody();
    expect(body.tool).toBe('search_code');
    expect(body.args['query']).toBe('test');
  });

  it('should call a tool without args', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ tool: 'list', success: true, content: [] }),
    });

    await client.callTool('list');
    const body = requestBody();
    expect(body.args).toEqual({});
  });

  it('should handle tool error response', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'bad_tool',
          success: false,
          isError: true,
          content: [{ type: 'text', text: 'Tool not found' }],
        }),
    });

    const result = await client.callTool('bad_tool');
    expect(result.success).toBe(false);
    expect(result.isError).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Domain-specific helpers
// ---------------------------------------------------------------------------

describe('getIndexStatus', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('reads the count names index_status actually sends', async () => {
    // The server's index_status names its counts `nodeCount` / `edgeCount` / `fileCount`; a named project is one call.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                projectId: 'p1',
                status: 'ready',
                nodeCount: 100,
                edgeCount: 200,
                fileCount: 50,
              }),
            },
          ],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result.nodes).toBe(100);
    expect(result.edges).toBe(200);
    expect(result.files).toBe(50);
    const body = requestBody();
    expect(body.tool).toBe('index_status');
    expect(body.args['projectId']).toBe('p1');
  });

  it('still reads the older nodes/edges/files names', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [{ type: 'text', text: JSON.stringify({ nodes: 100, edges: 200, files: 50 }) }],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result.nodes).toBe(100);
    expect(result.edges).toBe(200);
    expect(result.files).toBe(50);
  });

  it('sums the project list when no projectId is named', async () => {
    // **index_status refuses a call without a projectId**, so the whole-graph reading is list_projects summed.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                items: [
                  {
                    projectId: 'alpha',
                    nodeCount: 40,
                    edgeCount: 90,
                    fileCount: 6,
                    status: 'ready',
                  },
                  { projectId: 'beta', nodeCount: 2, edgeCount: 9, fileCount: 1, status: 'ready' },
                ],
                total: 2,
                returned: 2,
                hasMore: false,
              }),
            },
          ],
        }),
    });

    const result = await client.getIndexStatus();
    expect(result).toEqual({
      nodes: 42,
      edges: 99,
      files: 7,
      projects: ['alpha', 'beta'],
    });
    const body = requestBody();
    expect(body.tool).toBe('list_projects');
  });

  it('should handle missing fields with zeros', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [{ type: 'text', text: JSON.stringify({}) }],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result.nodes).toBe(0);
    expect(result.edges).toBe(0);
    expect(result.files).toBe(0);
  });

  it('should return zeros on unparseable content', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [{ type: 'text', text: 'Not JSON' }],
        }),
    });

    const result = await client.getIndexStatus();
    expect(result.nodes).toBe(0);
    expect(result.edges).toBe(0);
    expect(result.files).toBe(0);
    expect(result.projects).toEqual([]);
  });

  it('should handle empty content array', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [],
        }),
    });

    const result = await client.getIndexStatus();
    expect(result.nodes).toBe(0);
    expect(result.edges).toBe(0);
    expect(result.files).toBe(0);
  });

  it('returns the raw text as a project when index_status answers with prose', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: false,
          content: [{ type: 'text', text: 'Missing required parameter: "projectId"' }],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result).toEqual({
      nodes: 0,
      edges: 0,
      files: 0,
      projects: ['Missing required parameter: "projectId"'],
    });
  });

  it('skips non-text and empty content items before reading the index payload', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [
            { type: 'image', data: 'base64' },
            { type: 'text', text: '' },
            {
              type: 'text',
              text: JSON.stringify({
                nodeCount: 7,
                edgeCount: 8,
                fileCount: 9,
                projects: ['p1'],
              }),
            },
          ],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result).toEqual({ nodes: 7, edges: 8, files: 9, projects: ['p1'] });
  });

  it('returns zeros with no project when a named project answers with no text', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [{ type: 'image', data: 'base64' }],
        }),
    });

    const result = await client.getIndexStatus('p1');
    expect(result).toEqual({ nodes: 0, edges: 0, files: 0, projects: [] });
  });

  it('treats a project entry with no counts as zero', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                items: [{ projectId: 'bare' }],
                total: 1,
                returned: 1,
                hasMore: false,
              }),
            },
          ],
        }),
    });

    const result = await client.getIndexStatus();
    expect(result).toEqual({ nodes: 0, edges: 0, files: 0, projects: ['bare'] });
  });

  it('should pass projectId when provided', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'index_status',
          success: true,
          content: [
            { type: 'text', text: JSON.stringify({ nodeCount: 1, edgeCount: 0, fileCount: 1 }) },
          ],
        }),
    });

    await client.getIndexStatus('my-project');
    const body = requestBody();
    expect(body.args['projectId']).toBe('my-project');
  });
});

describe('normalizeProjects', () => {
  it('reads the server items envelope, naming projectId as id', () => {
    const projects = clientApi.normalizeProjects({
      items: [
        {
          projectId: 'tasks',
          nodeCount: 5,
          edgeCount: 7,
          fileCount: 2,
          status: 'ready',
        },
      ],
      total: 1,
      returned: 1,
      hasMore: false,
    });
    expect(projects).toEqual([
      {
        id: 'tasks',
        name: 'tasks',
        path: '',
        status: 'ready',
        nodeCount: 5,
        edgeCount: 7,
        fileCount: 2,
      },
    ]);
  });

  it('reads a bare legacy array', () => {
    const projects = clientApi.normalizeProjects([
      { id: '1', name: 'test', path: '/test', status: 'indexed', timestamp: '2025-01-01' },
    ]);
    expect(projects).toEqual([
      { id: '1', name: 'test', path: '/test', status: 'indexed', timestamp: '2025-01-01' },
    ]);
  });

  it('reads real language counts and drops malformed entries', () => {
    const projects = clientApi.normalizeProjects({
      items: [
        {
          projectId: 'polyglot',
          status: 'ready',
          languages: [
            { language: 'typescript', nodeCount: 8 },
            { language: 'kotlin', nodeCount: 4 },
            { language: '  ', nodeCount: 2 },
            { language: 'java', nodeCount: -1 },
            { language: 'python', nodeCount: '3' },
            null,
          ],
        },
      ],
    });
    expect(projects[0]?.languages).toEqual([
      { language: 'typescript', nodeCount: 8 },
      { language: 'kotlin', nodeCount: 4 },
    ]);
    expect(
      clientApi.normalizeProjects({ items: [{ projectId: 'plain', languages: 'typescript' }] })[0]
        ?.languages,
    ).toBeUndefined();
  });

  it('skips entries with no identity and payloads of another shape', () => {
    expect(clientApi.normalizeProjects({ items: [{ nodeCount: 1 }, null, 'x'] })).toEqual([]);
    expect(clientApi.normalizeProjects({ nodes: 1 })).toEqual([]);
    expect(clientApi.normalizeProjects(null)).toEqual([]);
  });
});

describe('normalizeHealth', () => {
  it('reads the registry payload: healthy, an array of checks, bytes in MB', () => {
    const health = clientApi.normalizeHealth({
      status: 'healthy',
      uptime: 65000,
      timestamp: '2026-12-29T00:00:00Z',
      version: '0.1.0',
      name: 'code-analyzer',
      environment: 'production',
      checks: [
        { name: 'disk-space', status: 'pass' },
        {
          name: 'memory-usage',
          status: 'pass',
          details: {
            heapUsed: 64 * 1024 * 1024,
            heapTotal: 512 * 1024 * 1024,
            rss: 128 * 1024 * 1024,
          },
        },
      ],
    });
    expect(health.status).toBe('ok');
    expect(health.name).toBe('code-analyzer');
    expect(health.environment).toBe('production');
    expect(health.checks.server).toEqual({ status: 'ok', uptime: 65000 });
    expect(health.checks.memory).toEqual({
      status: 'ok',
      heapUsedMB: 64,
      heapTotalMB: 512,
      rssMB: 128,
    });
  });

  it('maps degraded and unhealthy, and a failed memory check is a warning', () => {
    const health = clientApi.normalizeHealth({
      status: 'degraded',
      checks: [{ name: 'memory-usage', status: 'fail', details: { heapUsed: 10, heapTotal: 20 } }],
    });
    expect(health.status).toBe('degraded');
    expect(health.checks.memory.status).toBe('warn');
    expect(health.checks.memory.rssMB).toBe(0);
    expect(clientApi.normalizeHealth({ status: 'unhealthy' }).status).toBe('unhealthy');
    expect(clientApi.normalizeHealth({ status: 'healthy' }).status).toBe('ok');
  });

  it('falls back to the defaults when a legacy memory block carries a non-numeric field', () => {
    const health = clientApi.normalizeHealth({
      status: 'ok',
      checks: { memory: { heapUsedMB: 'oops', heapTotalMB: 2, rssMB: 3 } },
    });
    expect(health.checks.memory).toEqual({
      status: 'warn',
      heapUsedMB: 0,
      heapTotalMB: 0,
      rssMB: 0,
    });
  });

  it('passes the legacy object shape through and fills a missing payload with stated defaults', () => {
    const legacy = clientApi.normalizeHealth({
      status: 'ok',
      uptime: 1000,
      timestamp: 't',
      version: '1',
      name: 'n',
      environment: 'e',
      checks: {
        server: { status: 'ok', uptime: 1000 },
        memory: { status: 'warn', heapUsedMB: 1, heapTotalMB: 2, rssMB: 3 },
      },
    });
    expect(legacy.checks.memory).toEqual({
      status: 'warn',
      heapUsedMB: 1,
      heapTotalMB: 2,
      rssMB: 3,
    });
    const empty = clientApi.normalizeHealth(null);
    expect(empty).toMatchObject({
      status: 'unhealthy',
      name: 'code-analyzer',
      environment: 'server',
      checks: { memory: { status: 'warn', heapUsedMB: 0, heapTotalMB: 0, rssMB: 0 } },
    });
  });
});

describe('searchCode', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should search with query and options', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_code',
          success: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                results: [{ name: 'foo', type: 'function', file: 'a.ts', line: 1 }],
                total: 1,
                query: 'foo',
              }),
            },
          ],
        }),
    });

    const result = await client.searchCode('foo', { limit: 10 });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.name).toBe('foo');
    expect(result.total).toBe(1);

    const body = requestBody();
    expect(body.args['query']).toBe('foo');
    expect(body.args['limit']).toBe(10);
  });

  it('should return empty results on error', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_code',
          success: true,
          content: [{ type: 'text', text: 'error occurred' }],
        }),
    });

    const result = await client.searchCode('nothing');
    expect(result.results).toEqual([]);
    expect(result.total).toBe(0);
  });
});

describe('searchGraph', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should return graph data', async () => {
    const graphData = {
      nodes: [{ id: '1', label: 'App', type: 'class' }],
      edges: [{ source: '1', target: '2', type: 'import' }],
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_graph',
          success: true,
          content: [{ type: 'text', text: JSON.stringify(graphData) }],
        }),
    });

    const result = await client.searchGraph('*');
    expect(result.nodes).toHaveLength(1);
    expect(result.edges).toHaveLength(1);
    expect(result.nodes[0]!.label).toBe('App');
  });

  it('should return empty graph on unparseable content', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_graph',
          success: true,
          content: [],
        }),
    });

    const result = await client.searchGraph('*');
    expect(result.nodes).toEqual([]);
    expect(result.edges).toEqual([]);
  });

  it('should handle options without projectId', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_graph',
          success: true,
          content: [{ type: 'text', text: JSON.stringify({ nodes: [], edges: [] }) }],
        }),
    });

    await client.searchGraph('*', { limit: 20 });
    const body = requestBody();
    expect(body.args['limit']).toBe(20);
    expect(body.args['projectId']).toBeUndefined();
  });

  it('should pass projectId when provided', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'search_graph',
          success: true,
          content: [{ type: 'text', text: JSON.stringify({ nodes: [], edges: [] }) }],
        }),
    });

    await client.searchGraph('*', { projectId: 'p1' });
    const body = requestBody();
    expect(body.args['projectId']).toBe('p1');
  });
});

describe('listProjects', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should list projects', async () => {
    const projects = [{ id: '1', name: 'test', path: '/test', status: 'indexed' }];
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [{ type: 'text', text: JSON.stringify(projects) }],
        }),
    });

    const result = await client.listProjects();
    expect(result).toHaveLength(1);
    expect(result[0]!.name).toBe('test');
  });

  it('should return empty array when content is unparseable', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'list_projects',
          success: true,
          content: [{ type: 'text', text: 'garbage' }],
        }),
    });

    const result = await client.listProjects();
    expect(result).toEqual([]);
  });
});

describe('analyzeRepository', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('should analyze a repository', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'analyze_repository',
          success: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                projectId: 'p1',
                status: 'completed',
                nodes: 50,
                edges: 100,
                files: 10,
              }),
            },
          ],
        }),
    });

    const result = await client.analyzeRepository('/path/to/repo', { projectName: 'my-repo' });
    expect(result.status).toBe('completed');
    expect(result.nodes).toBe(50);

    const body = requestBody();
    expect(body.args['path']).toBe('/path/to/repo');
    expect(body.args['projectName']).toBe('my-repo');
  });

  it('should return unknown status when content unparseable', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'analyze_repository',
          success: true,
          content: [],
        }),
    });

    const result = await client.analyzeRepository('/bad');
    expect(result.status).toBe('unknown');
  });

  it('should analyze without projectName', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          tool: 'analyze_repository',
          success: true,
          content: [{ type: 'text', text: JSON.stringify({ status: 'running' }) }],
        }),
    });

    await client.analyzeRepository('/path');
    const body = requestBody();
    expect(body.args['projectName']).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

describe('ApiError', () => {
  it('should be an instance of Error', async () => {
    const { ApiError } = await import('../api/client.js');
    const err = new ApiError(404, 'Not found');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('ApiError');
    expect(err.status).toBe(404);
    expect(err.message).toBe('Not found');
  });
});

describe('NetworkError', () => {
  it('should be an instance of Error', async () => {
    const { NetworkError } = await import('../api/client.js');
    const err = new NetworkError('Offline');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('NetworkError');
    expect(err.message).toBe('Offline');
  });
});

describe('exploreArchitecture', () => {
  let client: typeof import('../api/client');

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    client = await import('../api/client.js');
  });

  it('posts only the topology by default and returns html plus summary', async () => {
    const payload = {
      html: '<html></html>',
      summary: {
        title: 'Acme',
        root: 'system.acme',
        commit: null,
        nodes: 5,
        relations: 1,
        scopes: 5,
        levels: 5,
        issues: 0,
        rootChildren: 1,
      },
    };
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(payload) });
    const result = await client.exploreArchitecture({ edges: [] });
    expect(result.summary.relations).toBe(1);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/architecture/explore');
    expect(JSON.parse(init.body as string)).toEqual({ topology: { edges: [] } });
  });

  it('forwards title, systemName and commit when provided', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          html: '<html></html>',
          summary: {
            title: 'T',
            root: 'system.x',
            commit: '0123456789abcdef0123456789abcdef01234567',
            nodes: 1,
            relations: 0,
            scopes: 1,
            levels: 1,
            issues: 0,
            rootChildren: 0,
          },
        }),
    });
    await client.exploreArchitecture(
      { edges: [] },
      { title: 'T', systemName: 'x', commit: '0123456789abcdef0123456789abcdef01234567' },
    );
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      topology: { edges: [] },
      title: 'T',
      systemName: 'x',
      commit: '0123456789abcdef0123456789abcdef01234567',
    });
  });
});
