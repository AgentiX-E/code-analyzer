// @code-analyzer/server — Tools Routes
// MCP tool listing and invocation via REST API.

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { ToolContextImpl } from '@code-analyzer/mcp';

import type { ServerConfig } from '../server-config.js';
import type { ToolRegistry } from '@code-analyzer/mcp';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** Schema for tool call request body. */
interface ToolCallBody {
  tool: string;
  args?: Record<string, unknown>;
  store?: unknown;
}

/** Schema for tool list response item. */
interface ToolListItem {
  name: string;
  description: string;
  category: string;
}

/**
 * **The route hands tools a context, not a bare store.**
 *
 * The server's default store is an `InMemoryGraphStore`. Several tools (`review_pr`, `cross_repo_search`,
 * `find_dead_code` scans, `ask_codebase`, the reports) test the store argument with
 * `ToolContextImpl.isToolContext` before taking their graph-backed branch. Handed a bare store those tools
 * silently took their degraded branch, so a browser asking over HTTP saw zeros while an MCP client with a
 * context saw the full graph answer. One context per store instance keeps the search and review engines (and
 * their indexes) warm across requests and makes both callers see the same answer. A caller-supplied value
 * that is not an `InMemoryGraphStore` passes through untouched.
 */
const contexts = new WeakMap<InMemoryGraphStore, ToolContextImpl>();

function contextFor(value: unknown): unknown {
  if (!(value instanceof InMemoryGraphStore)) return value;
  const existing = contexts.get(value);
  if (existing !== undefined) return existing;
  const context = new ToolContextImpl(value);
  contexts.set(value, context);
  return context;
}

/**
 * Register tool-related API routes.
 * GET  {prefix}/tools/list  — list all registered tools
 * POST {prefix}/tools/call  — invoke a specific tool
 */
export function registerToolRoutes(
  app: FastifyInstance,
  config: ServerConfig,
  getRegistry: () => ToolRegistry,
  getDefaultStore?: () => unknown,
): void {
  const prefix = config.apiPrefix;

  // GET /tools/list — list all available tools with metadata
  app.get(`${prefix}/tools/list`, async (_req, reply) => {
    const registry = getRegistry();
    const tools = registry.list();
    const items: ToolListItem[] = tools.map(
      (t: { name: string; description: string; profile: string }) => ({
        name: t.name,
        description: t.description,
        category: t.profile,
      }),
    );

    return reply.status(200).send({
      total: items.length,
      tools: items,
    });
  });

  // POST /tools/call — invoke a named tool with arguments
  app.post(`${prefix}/tools/call`, async (request: FastifyRequest, reply) => {
    const body = request.body as ToolCallBody;

    if (!body || typeof body.tool !== 'string' || body.tool.length === 0) {
      return reply.status(400).send({
        error: 'INVALID_REQUEST',
        message: 'Request body must include a "tool" field with the tool name.',
        statusCode: 400,
      });
    }

    const registry = getRegistry();
    const tool = registry.list().find((t: { name: string }) => t.name === body.tool);
    if (!tool) {
      return reply.status(404).send({
        error: 'TOOL_NOT_FOUND',
        message: `Tool "${body.tool}" not found. Use GET ${prefix}/tools/list to see available tools.`,
        statusCode: 404,
      });
    }

    try {
      // **A request without a store reaches the server's own default store**, so a browser client that
      // cannot serialise an InMemoryGraphStore still runs the store-backed tools (the Ask console, the
      // Tool Workbench) against the graph the server already indexed. An explicit `store` still wins.
      // A real store is handed to the tool as a context, so the tool takes its graph-backed branch.
      const fallback = getDefaultStore === undefined ? undefined : getDefaultStore();
      const result = await registry.execute(
        body.tool,
        body.args ?? {},
        contextFor(body.store ?? fallback),
      );
      return reply.status(200).send({
        tool: body.tool,
        success: !result.isError,
        isError: result.isError ?? false,
        content: result.content,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.status(500).send({
        error: 'TOOL_EXECUTION_FAILED',
        message,
        tool: body.tool,
        statusCode: 500,
      });
    }
  });
}
