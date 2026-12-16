// @code-analyzer/server — Architecture explorer route
//
// **The story.** The CLI writes a drill-down architecture map and the MCP tool returns one over the agent surface;
// the web dashboard had no way to show the same map. This route compiles an inline topology with the one shared
// compiler, validates it with the same second pass the CLI enforces, and answers with the self-contained explorer
// HTML plus the counted summary the dashboard header renders. There is no second analysis, no filesystem read and no
// model call.

import {
  buildArchitectureExplorer,
  parseArchitectureTopologyValue,
  renderArchitectureExplorerHtml,
  validateArchitectureExplorer,
} from '@code-analyzer/intelligence';

import type { ServerConfig } from '../server-config.js';
import type { ArchitectureExplorer, ArchitectureNode } from '@code-analyzer/intelligence';
import type { FastifyInstance, FastifyReply } from 'fastify';

/** Optional non-empty text field shared by the title, system name and commit overrides. */
function optionalText(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${key}" must be a non-empty string`);
  }
  return value;
}

/** Fail closed when the second validation pass reports an issue (exported so the refusal is testable directly). */
export function assertValidArchitectureModel(model: ArchitectureExplorer): void {
  const issues = validateArchitectureExplorer(model);
  if (issues.length > 0) {
    throw new Error(
      `architecture model failed validation: ${issues
        .map((issue) => `${issue.code}@${issue.location}`)
        .join(', ')}`,
    );
  }
}

export interface ArchitectureExploreResponse {
  readonly html: string;
  readonly summary: {
    readonly title: string;
    readonly root: string;
    readonly commit: string | null;
    readonly nodes: number;
    readonly relations: number;
    readonly scopes: number;
    readonly levels: number;
    readonly issues: number;
    readonly rootChildren: number;
  };
}

/** Compile and render the explorer from a parsed request body; throws on any malformed input. */
export function compileArchitectureDocument(body: unknown): ArchitectureExploreResponse {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('request body must be a JSON object');
  }
  const record = body as Record<string, unknown>;
  if (record['topology'] === undefined) {
    throw new Error('request body must include a "topology" field');
  }
  const title = optionalText(record, 'title');
  const systemName = optionalText(record, 'systemName');
  const commit = optionalText(record, 'commit');
  const topology = parseArchitectureTopologyValue(record['topology']);
  const model = buildArchitectureExplorer(topology, {
    ...(title === undefined ? {} : { title }),
    ...(systemName === undefined ? {} : { systemName }),
    ...(commit === undefined ? {} : { commit }),
  });
  assertValidArchitectureModel(model);
  const html = renderArchitectureExplorerHtml(model, title === undefined ? {} : { title });
  const root = model.nodes.find((node) => node.fqn === model.root) as ArchitectureNode;
  return {
    html,
    summary: {
      title: model.title,
      root: model.root,
      commit: model.commit,
      nodes: model.nodes.length,
      relations: model.relations.length,
      scopes: model.nodes.length,
      levels: new Set(model.nodes.map((node) => node.level)).size,
      issues: 0,
      rootChildren: root.children.length,
    },
  };
}

function refuse(reply: FastifyReply, message: string): FastifyReply {
  return reply.status(400).send({
    error: 'INVALID_TOPOLOGY',
    message,
    statusCode: 400,
  });
}

/**
 * Register the architecture explorer route.
 *
 * POST {prefix}/architecture/explore — compile an inline topology and return HTML plus summary.
 */
export function registerArchitectureRoutes(app: FastifyInstance, config: ServerConfig): void {
  const prefix = config.apiPrefix;

  app.post(`${prefix}/architecture/explore`, async (request, reply) => {
    try {
      return reply.status(200).send(compileArchitectureDocument(request.body));
    } catch (error) {
      return refuse(reply, (error as Error).message);
    }
  });
}
