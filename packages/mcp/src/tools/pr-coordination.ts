// @code-analyzer/mcp — cross-PR coordination and review precedent tools (R-272)
//
// **Why two tools rather than extending `review_pr`.** Both capabilities answer questions a single-pull-request
// review never asks: `coordinate_prs` compares concurrent pull requests and returns what each author must be told;
// `review_precedent` learns a team standard from a resolved review thread and reapplies it to a later change. They
// share a deterministic core in `intelligence` and a durable store in `infra`, and exposing them separately keeps each
// input schema narrow enough for an agent to fill without guessing.
//
// **What counts as a valid request.** Every payload is validated before it reaches the engine: a malformed patch list
// returns `isError` with the offending index instead of an engine exception, and an outcome outside the five known
// values is refused rather than coerced, so a rejected thread can never be stored as accepted by typo.

import {
  analyzeCrossRepoChangeSet,
  applyReviewPrecedents,
  detectCrossPrConflicts,
  learnReviewPrecedents,
} from '@code-analyzer/intelligence';

import { ToolContextImpl } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { PrecedentCommentInput } from '@code-analyzer/intelligence';
import type {
  CrossRepoDependencyEdge,
  CrossRepoDependencyKind,
  CrossRepoTopology,
  PrecedentOutcome,
  PrFilePatch,
  PullRequestChange,
  ReviewPrecedent,
} from '@code-analyzer/shared';

const OUTCOMES: readonly PrecedentOutcome[] = [
  'accepted',
  'resolved',
  'closed',
  'rejected',
  'open',
];

/** Schema of `coordinate_prs`. */
export const coordinatePrsSchema = {
  type: 'object',
  properties: {
    pullRequests: {
      type: 'array',
      description:
        'Concurrent pull requests against the same base, each with repo, number, title, author, baseRef, headRef and files[{path, patch}].',
      items: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          number: { type: 'number' },
          title: { type: 'string' },
          author: { type: 'string' },
          baseRef: { type: 'string' },
          headRef: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                patch: { type: 'string' },
              },
              required: ['path', 'patch'],
            },
          },
        },
        required: ['repo', 'number', 'title', 'author', 'baseRef', 'headRef', 'files'],
      },
    },
  },
  required: ['pullRequests'],
};

/** Schema of `review_precedent`. */
export const reviewPrecedentSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['learn', 'apply', 'list', 'stats'],
      description:
        'learn: turn settled review comments into stored precedents; apply: match stored precedents against a new change; list: read stored precedents; stats: count them.',
    },
    comments: {
      type: 'array',
      description:
        'Historical review comments for learn: repo, prNumber, sourceAuthor, commenter, path, line, body, createdAt, outcome.',
      items: {
        type: 'object',
        properties: {
          id: { type: ['string', 'number'] },
          repo: { type: 'string' },
          prNumber: { type: 'number' },
          sourceAuthor: { type: 'string' },
          commenter: { type: 'string' },
          path: { type: 'string' },
          line: { type: ['number', 'null'] },
          body: { type: 'string' },
          createdAt: { type: 'string' },
          outcome: { type: 'string', enum: [...OUTCOMES] },
        },
        required: [
          'repo',
          'prNumber',
          'sourceAuthor',
          'commenter',
          'path',
          'body',
          'createdAt',
          'outcome',
        ],
      },
    },
    repo: {
      type: 'string',
      description: 'Repository the new change (or the listing filter) belongs to.',
    },
    prNumber: { type: 'number', description: 'Pull request the precedents are applied to.' },
    change: {
      type: 'object',
      description:
        'The new pull request for apply: repo, number, title, author, baseRef, headRef, files[{path, patch}].',
    },
    outcome: {
      type: 'string',
      enum: [...OUTCOMES],
      description: 'Optional outcome filter for list.',
    },
    projectId: {
      type: 'string',
      description:
        'Choose the database under this project root when the context has no explicit precedent path.',
    },
  },
  required: ['action'],
};

function failure(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

function success(body: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePullRequest(raw: unknown, label: string): PullRequestChange | string {
  if (!isRecord(raw)) return `${label} must be an object`;
  const strings = ['repo', 'title', 'author', 'baseRef', 'headRef'] as const;
  for (const key of strings) {
    if (typeof raw[key] !== 'string') return `${label}.${key} must be a string`;
  }
  if (typeof raw['number'] !== 'number' || !Number.isInteger(raw['number'])) {
    return `${label}.number must be an integer`;
  }
  if (!Array.isArray(raw['files'])) return `${label}.files must be an array`;
  const files: PrFilePatch[] = [];
  for (const [index, entry] of raw['files'].entries()) {
    if (
      !isRecord(entry) ||
      typeof entry['path'] !== 'string' ||
      typeof entry['patch'] !== 'string'
    ) {
      return `${label}.files[${index}] must have string path and patch`;
    }
    files.push({ path: entry['path'], patch: entry['patch'] });
  }
  return {
    repo: raw['repo'] as string,
    number: raw['number'],
    title: raw['title'] as string,
    author: raw['author'] as string,
    baseRef: raw['baseRef'] as string,
    headRef: raw['headRef'] as string,
    files,
  };
}

/** Execute one `coordinate_prs` call. */
export async function coordinatePrsHandler(args: Record<string, unknown>): Promise<ToolResult> {
  if (!Array.isArray(args['pullRequests'])) {
    return failure('pullRequests must be an array');
  }
  const pullRequests: PullRequestChange[] = [];
  for (const [index, raw] of args['pullRequests'].entries()) {
    const parsed = parsePullRequest(raw, `pullRequests[${index}]`);
    if (typeof parsed === 'string') return failure(parsed);
    pullRequests.push(parsed);
  }
  const report = detectCrossPrConflicts(pullRequests);
  return success({
    ...report,
    conflicts: report.conflicts,
    notificationCount: report.notifications.length,
  });
}

const CROSS_REPO_KINDS: readonly CrossRepoDependencyKind[] = [
  'import',
  'call',
  'http',
  'event',
  'schema',
];

/** Schema of `coordinate_cross_repo_prs`. */
export const coordinateCrossRepoPrsSchema = {
  type: 'object',
  properties: {
    changes: {
      type: 'array',
      description:
        'Concurrent pull requests across repositories, each with repo, number, title, author, baseRef, headRef and files[{path, patch}].',
      items: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          number: { type: 'number' },
          title: { type: 'string' },
          author: { type: 'string' },
          baseRef: { type: 'string' },
          headRef: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, patch: { type: 'string' } },
              required: ['path', 'patch'],
            },
          },
        },
        required: ['repo', 'number', 'title', 'author', 'baseRef', 'headRef', 'files'],
      },
    },
    topology: {
      type: 'object',
      description:
        'Consumer -> provider dependency edges: { consumerRepo, providerRepo, kind, symbols, consumerFiles?, providerFiles? }.',
      properties: {
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              consumerRepo: { type: 'string' },
              providerRepo: { type: 'string' },
              kind: { type: 'string', enum: [...CROSS_REPO_KINDS] },
              symbols: { type: 'array', items: { type: 'string' } },
              consumerFiles: { type: 'array', items: { type: 'string' } },
              providerFiles: { type: 'array', items: { type: 'string' } },
            },
            required: ['consumerRepo', 'providerRepo', 'kind', 'symbols'],
          },
        },
      },
      required: ['edges'],
    },
    maxDepth: { type: 'number', description: 'Propagation depth, default 3.' },
    decay: { type: 'number', description: 'Per-hop score decay in (0, 1], default 0.7.' },
  },
  required: ['changes', 'topology'],
};

function parseTopology(raw: unknown): CrossRepoTopology | string {
  if (!isRecord(raw)) return 'topology must be an object';
  if (!Array.isArray(raw['edges'])) return 'topology.edges must be an array';
  const edges: CrossRepoDependencyEdge[] = [];
  for (const [index, entry] of raw['edges'].entries()) {
    const label = `topology.edges[${index}]`;
    if (!isRecord(entry)) return `${label} must be an object`;
    if (typeof entry['consumerRepo'] !== 'string' || entry['consumerRepo'].length === 0) {
      return `${label}.consumerRepo must be a non-empty string`;
    }
    if (typeof entry['providerRepo'] !== 'string' || entry['providerRepo'].length === 0) {
      return `${label}.providerRepo must be a non-empty string`;
    }
    if (
      typeof entry['kind'] !== 'string' ||
      !(CROSS_REPO_KINDS as readonly string[]).includes(entry['kind'])
    ) {
      return `${label}.kind must be one of ${CROSS_REPO_KINDS.join(', ')}`;
    }
    if (
      !Array.isArray(entry['symbols']) ||
      entry['symbols'].some((value) => typeof value !== 'string')
    ) {
      return `${label}.symbols must be an array of strings`;
    }
    const files = (key: 'consumerFiles' | 'providerFiles'): string[] | string | undefined => {
      const value = entry[key];
      if (value === undefined) return undefined;
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        return `${label}.${key} must be an array of strings`;
      }
      return value as string[];
    };
    const consumerFiles = files('consumerFiles');
    if (typeof consumerFiles === 'string') return consumerFiles;
    const providerFiles = files('providerFiles');
    if (typeof providerFiles === 'string') return providerFiles;
    edges.push({
      consumerRepo: entry['consumerRepo'],
      providerRepo: entry['providerRepo'],
      kind: entry['kind'] as CrossRepoDependencyKind,
      symbols: entry['symbols'] as string[],
      ...(consumerFiles === undefined ? {} : { consumerFiles }),
      ...(providerFiles === undefined ? {} : { providerFiles }),
    });
  }
  return { edges };
}

/** Execute one `coordinate_cross_repo_prs` call. */
export async function coordinateCrossRepoPrsHandler(
  args: Record<string, unknown>,
): Promise<ToolResult> {
  if (!Array.isArray(args['changes'])) return failure('changes must be an array');
  const changes: PullRequestChange[] = [];
  for (const [index, raw] of args['changes'].entries()) {
    const parsed = parsePullRequest(raw, `changes[${index}]`);
    if (typeof parsed === 'string') return failure(parsed);
    changes.push(parsed);
  }
  const topology = parseTopology(args['topology']);
  if (typeof topology === 'string') return failure(topology);
  const maxDepth = args['maxDepth'];
  if (
    maxDepth !== undefined &&
    (typeof maxDepth !== 'number' || !Number.isInteger(maxDepth) || maxDepth < 1)
  ) {
    return failure('maxDepth must be a positive integer');
  }
  const decay = args['decay'];
  if (decay !== undefined && (typeof decay !== 'number' || decay <= 0 || decay > 1)) {
    return failure('decay must be a number in (0, 1]');
  }
  const report = analyzeCrossRepoChangeSet(changes, topology, {
    ...(maxDepth === undefined ? {} : { maxDepth }),
    ...(decay === undefined ? {} : { decay }),
  });
  return success({
    ...report,
    conflictCount: report.conflicts.length,
    notificationCount: report.notifications.length,
  });
}

/** The registered definition. **Effect `read`**, because analysing supplied changes mutates nothing.** */
export const coordinateCrossRepoPrsTool = {
  name: 'coordinate_cross_repo_prs',
  description:
    'Detect conflicts between concurrent pull requests in different repositories, map blast radius and return the notification each author is owed',
  inputSchema: coordinateCrossRepoPrsSchema,
  handler: coordinateCrossRepoPrsHandler,
} as const;

/** The registered definition. **Effect `read`**, because comparing supplied changes mutates nothing.** */
export const coordinatePrsTool = {
  name: 'coordinate_prs',
  description:
    'Detect logic and design conflicts between concurrent pull requests and return the notification each author is owed',
  inputSchema: coordinatePrsSchema,
  handler: coordinatePrsHandler,
} as const;

function parseComment(raw: unknown, index: number): PrecedentCommentInput | string {
  const label = `comments[${index}]`;
  if (!isRecord(raw)) return `${label} must be an object`;
  const strings = ['repo', 'sourceAuthor', 'commenter', 'path', 'body', 'createdAt'] as const;
  for (const key of strings) {
    if (typeof raw[key] !== 'string') return `${label}.${key} must be a string`;
  }
  if (typeof raw['prNumber'] !== 'number' || !Number.isInteger(raw['prNumber'])) {
    return `${label}.prNumber must be an integer`;
  }
  if (
    typeof raw['outcome'] !== 'string' ||
    !(OUTCOMES as readonly string[]).includes(raw['outcome'])
  ) {
    return `${label}.outcome must be one of ${OUTCOMES.join(', ')}`;
  }
  if (raw['line'] !== undefined && raw['line'] !== null && typeof raw['line'] !== 'number') {
    return `${label}.line must be a number or null`;
  }
  if (raw['id'] !== undefined && typeof raw['id'] !== 'string' && typeof raw['id'] !== 'number') {
    return `${label}.id must be a string or number`;
  }
  return {
    ...(raw['id'] === undefined ? {} : { id: raw['id'] }),
    repo: raw['repo'] as string,
    prNumber: raw['prNumber'],
    sourceAuthor: raw['sourceAuthor'] as string,
    commenter: raw['commenter'] as string,
    path: raw['path'] as string,
    line: typeof raw['line'] === 'number' ? raw['line'] : null,
    body: raw['body'] as string,
    createdAt: raw['createdAt'] as string,
    outcome: raw['outcome'] as PrecedentOutcome,
  };
}

function storeFor(
  params: Record<string, unknown>,
  storeOrContext?: unknown,
): { store: ReturnType<ToolContextImpl['getPrecedentStore']> } | { error: string } {
  if (!ToolContextImpl.isToolContext(storeOrContext)) {
    return { error: 'review_precedent needs a tool context with a precedent store' };
  }
  if (typeof storeOrContext.getPrecedentStore !== 'function') {
    return { error: 'review_precedent is not available in this tool context' };
  }
  const projectId = typeof params['projectId'] === 'string' ? params['projectId'] : undefined;
  try {
    return { store: storeOrContext.getPrecedentStore(projectId) };
  } catch (error) {
    return { error: `precedent store could not be opened: ${String(error)}` };
  }
}

/** Execute one `review_precedent` call. */
export async function reviewPrecedentHandler(
  args: Record<string, unknown>,
  storeOrContext?: unknown,
): Promise<ToolResult> {
  const action = args['action'];
  if (typeof action !== 'string') return failure('action is required');
  const resolved = storeFor(args, storeOrContext);
  if ('error' in resolved) return failure(resolved.error);
  const { store } = resolved;

  if (action === 'learn') {
    if (!Array.isArray(args['comments'])) return failure('comments must be an array');
    const inputs: PrecedentCommentInput[] = [];
    for (const [index, raw] of args['comments'].entries()) {
      const parsed = parseComment(raw, index);
      if (typeof parsed === 'string') return failure(parsed);
      inputs.push(parsed);
    }
    const precedents: ReviewPrecedent[] = learnReviewPrecedents(inputs);
    const stored = store.upsertMany(precedents);
    return success({ action, learned: stored, precedents });
  }

  if (action === 'apply') {
    if (typeof args['repo'] !== 'string' || args['repo'].length === 0) {
      return failure('repo is required to apply precedents');
    }
    if (typeof args['prNumber'] !== 'number' || !Number.isInteger(args['prNumber'])) {
      return failure('prNumber must be an integer');
    }
    const change = parsePullRequest(args['change'], 'change');
    if (typeof change === 'string') return failure(change);
    const report = applyReviewPrecedents({
      repo: args['repo'],
      prNumber: args['prNumber'],
      change,
      precedents: store.list({ repo: args['repo'] }),
    });
    return success({ action, ...report });
  }

  if (action === 'list') {
    if (args['repo'] !== undefined && typeof args['repo'] !== 'string') {
      return failure('repo must be a string');
    }
    if (
      args['outcome'] !== undefined &&
      (typeof args['outcome'] !== 'string' ||
        !(OUTCOMES as readonly string[]).includes(args['outcome']))
    ) {
      return failure(`outcome must be one of ${OUTCOMES.join(', ')}`);
    }
    const precedents = store.list({
      ...(typeof args['repo'] === 'string' ? { repo: args['repo'] } : {}),
      ...(typeof args['outcome'] === 'string'
        ? { outcome: args['outcome'] as PrecedentOutcome }
        : {}),
    });
    return success({ action, count: precedents.length, precedents });
  }

  if (action === 'stats') {
    return success({ action, ...store.stats() });
  }

  return failure(`unknown action ${JSON.stringify(action)}`);
}

/** The registered definition. **Effect `write`**, because `learn` persists precedents.** */
export const reviewPrecedentTool = {
  name: 'review_precedent',
  description:
    'Learn a team review standard from a resolved pull-request comment and apply it to a later change with the same direction',
  inputSchema: reviewPrecedentSchema,
  handler: reviewPrecedentHandler,
} as const;
