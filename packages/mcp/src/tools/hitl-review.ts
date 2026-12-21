// @code-analyzer/mcp — HITL review task tools
//
// Three agent-facing tools over the single HITL task model: `review_task_open` creates a durable
// review task with a revision snapshot, `review_task_annotate` attaches a finding to an open task,
// and `review_task_feedback` reads the human decision and the deterministic regeneration request.

import { HitlBridgeError } from './hitl-bridge.js';
import { ToolContextImpl } from './tool-context.js';

import type { HitlBridge } from './hitl-bridge.js';
import type { ToolResult } from './registry.js';

function bridgeFor(store?: unknown): HitlBridge | null {
  if (!ToolContextImpl.isToolContext(store)) return null;
  return store.getHitlBridge === undefined ? null : store.getHitlBridge();
}

function unconfigured(): ToolResult {
  return {
    content: [
      {
        type: 'text',
        text: 'HITL server is not configured. Set CODE_ANALYZER_SERVER_URL (and CODE_ANALYZER_API_KEY when auth is enabled) to use review task tools.',
      },
    ],
    isError: true,
  };
}

function failure(error: unknown): ToolResult {
  if (error instanceof HitlBridgeError) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: error.message,
            status: error.status,
            code: error.code,
            details: error.details,
          }),
        },
      ],
      isError: true,
      metadata: { status: error.status, code: error.code },
    };
  }
  return {
    content: [{ type: 'text', text: `HITL bridge error: ${String(error)}` }],
    isError: true,
  };
}

function success(payload: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

// ---------------------------------------------------------------------------
// review_task_open
// ---------------------------------------------------------------------------

export const reviewTaskOpenSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Review task title' },
    files: {
      type: 'array',
      description:
        'Revision snapshot files: { path, before?, after?, role? }. Each file becomes one reviewable diff',
    },
    id: { type: 'string', description: 'Optional explicit task id' },
    kind: {
      type: 'string',
      description: 'HITL kind (default artifact-review)',
    },
    revision: { type: 'number', description: 'Revision number (default 1)' },
    changeSetId: {
      type: 'string',
      description: 'Change set id shared across revisions of the same artifact',
    },
    previousRevision: {
      type: 'number',
      description: 'Earlier revision whose annotations should be migrated into this one',
    },
    subjectDigest: { type: 'string', description: 'Digest of the reviewed artifact' },
    binding: { type: 'object', description: 'Free-form task binding metadata' },
    prompt: { type: 'object', description: 'Prompt metadata shown to the reviewer' },
    assignment: { type: 'object', description: 'Reviewer assignment (approvers, minApprovers)' },
    decisionSchema: { type: 'object', description: 'Partial decision schema overrides' },
  },
  required: ['title', 'files'],
};

const OPEN_OPTIONAL_FIELDS = [
  'id',
  'kind',
  'revision',
  'changeSetId',
  'previousRevision',
  'subjectDigest',
  'binding',
  'prompt',
  'assignment',
  'decisionSchema',
] as const;

export async function reviewTaskOpen(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const bridge = bridgeFor(store);
  if (bridge === null) return unconfigured();
  const payload: Record<string, unknown> = { title: args['title'], files: args['files'] };
  for (const field of OPEN_OPTIONAL_FIELDS) {
    if (args[field] !== undefined) payload[field] = args[field];
  }
  try {
    const created = await bridge.openTask(payload);
    const task = created['task'] as Record<string, unknown> | undefined;
    const taskId = typeof task?.['id'] === 'string' ? task['id'] : null;
    return {
      ...success(created),
      metadata: {
        ...(taskId === null ? {} : { taskId }),
        endpoint: `${bridge.endpointBase}/hitl/tasks`,
      },
    };
  } catch (error) {
    return failure(error);
  }
}

// ---------------------------------------------------------------------------
// review_task_annotate
// ---------------------------------------------------------------------------

export const reviewTaskAnnotateSchema = {
  type: 'object',
  properties: {
    taskId: { type: 'string', description: 'HITL task id' },
    path: { type: 'string', description: 'File path in the revision snapshot' },
    startLine: { type: 'number', description: 'First line of the quoted range' },
    endLine: { type: 'number', description: 'Last line of the quoted range' },
    quote: { type: 'string', description: 'Exact text the annotation anchors to' },
    body: { type: 'string', description: 'Annotation comment' },
    suggestion: { type: 'string', description: 'Optional replacement suggestion' },
    source: { type: 'string', description: 'Annotation source tag (default external)' },
  },
  required: ['taskId', 'path', 'startLine', 'endLine', 'quote', 'body'],
};

export async function reviewTaskAnnotate(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const bridge = bridgeFor(store);
  if (bridge === null) return unconfigured();
  const payload: Record<string, unknown> = {
    path: args['path'],
    startLine: args['startLine'],
    endLine: args['endLine'],
    quote: args['quote'],
    body: args['body'],
  };
  if (args['suggestion'] !== undefined) payload['suggestion'] = args['suggestion'];
  if (args['source'] !== undefined) payload['source'] = args['source'];
  try {
    const annotated = await bridge.annotate(String(args['taskId']), payload);
    return success(annotated);
  } catch (error) {
    return failure(error);
  }
}

// ---------------------------------------------------------------------------
// review_task_feedback
// ---------------------------------------------------------------------------

export const reviewTaskFeedbackSchema = {
  type: 'object',
  properties: {
    taskId: { type: 'string', description: 'HITL task id' },
  },
  required: ['taskId'],
};

export async function reviewTaskFeedback(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const bridge = bridgeFor(store);
  if (bridge === null) return unconfigured();
  try {
    return success(await bridge.feedback(String(args['taskId'])));
  } catch (error) {
    return failure(error);
  }
}
