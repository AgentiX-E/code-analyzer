// @code-analyzer/mcp — Architecture explorer over the agent surface (R-280)
//
// **The story.** The CLI writes the five-level architecture map to a file a person opens; an agent living in the MCP
// tool surface had no way to ask the same question. `get_architecture` reports what the graph holds per project, and
// the explorer's drill-down model — semantic upstream/downstream roles, per-scope folded edges with file evidence,
// breadcrumbs — had no tool at all. This module adds one read-only tool, `explore_architecture`, that wraps the same
// deterministic compiler, validator, view and renderer the CLI uses; there is no second analysis and no store.
//
// **Why the topology is inline.** A tool offered to every client must not read an arbitrary filesystem path (the same
// reason `analyze_repository` left the `all` profile): the caller passes the topology object, the handler validates it
// with the shared parser (`parseArchitectureTopologyValue`), builds, validates in the second pass and answers with a
// summary, one scope view, or the self-contained page. No filesystem read, no network, no model call, no mutation.
// The shape follows the MCP-style subgraph summary with scope and role markers that LikeC4's explorer documents.

import {
  buildArchitectureExplorer,
  parseArchitectureTopologyValue,
  renderArchitectureExplorerHtml,
  validateArchitectureExplorer,
  viewArchitecture,
} from '@code-analyzer/intelligence';

import type { McpToolDefinition, ToolResult } from './registry.js';
import type { ArchitectureExplorer } from '@code-analyzer/intelligence';

const FORMATS = ['summary', 'view', 'html'] as const;
type ArchitectureFormat = (typeof FORMATS)[number];

function optionalText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function parseFormat(value: unknown): ArchitectureFormat {
  if (value === undefined) return 'summary';
  if (typeof value === 'string' && (FORMATS as readonly string[]).includes(value)) {
    return value as ArchitectureFormat;
  }
  throw new Error(`format must be one of ${FORMATS.join(', ')}`);
}

/** Fail closed when the second validation pass reports an issue (exported so the refusal is testable directly). */
export function assertArchitectureModelValid(model: ArchitectureExplorer): void {
  const issues = validateArchitectureExplorer(model);
  if (issues.length > 0) {
    throw new Error(
      `architecture model failed validation: ${issues
        .map((issue) => `${issue.code}@${issue.location}`)
        .join(', ')}`,
    );
  }
}

/** Compile the explorer from an inline topology and answer in the requested form. Pure: no store, no I/O. */
export async function exploreArchitecture(args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const topology = parseArchitectureTopologyValue(args['topology']);
    const title = optionalText(args, 'title');
    const systemName = optionalText(args, 'systemName');
    const commit = optionalText(args, 'commit');
    const format = parseFormat(args['format']);
    const scope = optionalText(args, 'scope');

    const model = buildArchitectureExplorer(topology, {
      ...(title === undefined ? {} : { title }),
      ...(systemName === undefined ? {} : { systemName }),
      ...(commit === undefined ? {} : { commit }),
    });
    assertArchitectureModelValid(model);

    const counts = {
      nodes: model.nodes.length,
      relations: model.relations.length,
      scopes: model.nodes.length,
      validationIssues: 0,
    };

    if (format === 'html') {
      const html = renderArchitectureExplorerHtml(model, title === undefined ? {} : { title });
      return {
        content: [{ type: 'text', text: html }],
        metadata: { format, characters: html.length, ...counts },
      };
    }

    const view = viewArchitecture(model, scope);
    const payload =
      format === 'summary'
        ? {
            title: model.title,
            version: model.version,
            root: model.root,
            commit: model.commit,
            counts,
            specification: model.specification,
            scope: view.scope,
            view,
          }
        : {
            title: model.title,
            root: model.root,
            commit: model.commit,
            scope: view.scope,
            view,
          };
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      metadata: { format, scope: view.scope, nodes: counts.nodes, relations: counts.relations },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Architecture explorer error: ${message}` }],
      isError: true,
    };
  }
}

const EDGE_SCHEMA = {
  type: 'object',
  properties: {
    consumerRepo: { type: 'string', description: 'Repository that depends on the provider' },
    providerRepo: { type: 'string', description: 'Repository that provides the dependency' },
    kind: {
      type: 'string',
      enum: ['import', 'call', 'http', 'event', 'schema'],
      description: 'Dependency kind',
    },
    symbols: { type: 'array', items: { type: 'string' }, description: 'Symbols on the edge' },
    consumerFiles: {
      type: 'array',
      items: { type: 'string' },
      description: 'Consumer-side files (optional)',
    },
    providerFiles: {
      type: 'array',
      items: { type: 'string' },
      description: 'Provider-side files (optional)',
    },
  },
  required: ['consumerRepo', 'providerRepo', 'kind', 'symbols'],
} as const;

export const exploreArchitectureTool: McpToolDefinition = {
  name: 'explore_architecture',
  description:
    'Compile the deterministic five-level architecture map (system, repositories, packages, files, symbols) from an inline cross-repository topology and return a summary, one drill-down scope view with folder evidence, or the self-contained HTML page. Read-only, no filesystem or network access.',
  inputSchema: {
    type: 'object',
    properties: {
      topology: {
        type: 'object',
        description:
          'Cross-repository topology: { edges: [...] } or { topology: { edges: [...] } }',
        properties: {
          edges: { type: 'array', items: EDGE_SCHEMA },
          topology: { type: 'object' },
        },
        required: ['edges'],
      },
      format: {
        type: 'string',
        enum: [...FORMATS],
        description: 'summary (default), view (one scope) or html (self-contained page)',
      },
      scope: {
        type: 'string',
        description: 'Scope FQN to drill into (default: the system root)',
      },
      title: { type: 'string', description: 'Document title' },
      systemName: { type: 'string', description: 'System display name (default: workspace)' },
      commit: { type: 'string', description: 'Commit SHA to record on the model' },
    },
    required: ['topology'],
  },
  handler: exploreArchitecture,
};
