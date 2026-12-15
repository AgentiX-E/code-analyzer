// @code-analyzer/mcp — `session_memory`: the cross-session memory surface
//
// **What the question-answering surface could not do before this tool.** `ask_codebase` answers from the graph and
// forgets the exchange; an agent starting a new session has no way to read what was asked before, what a pull request
// changed, or what was ingested from another checkout. This tool writes those turns into the Cortex session corpus
// and recalls them by deterministic lexical relevance.
//
// **The three provenance kinds are explicit** - `chat`, `pr`, `code` - because a remembered sentence is only useful
// to a reviewer who knows whether it came from a conversation, a pull request, or an indexed code note. The kind is
// stored in the corpus session key (`pr:owner/repo#42`), keeping the row format identical to Cortex's `Corpus`.
//
// **Every mutation is an explicit action.** `record` appends (idempotent on identical text at the same ordinal),
// `forget` erases by exact text across every session, and `recall`/`list`/`history`/`stats` only read. There is no
// action that rewrites a stored turn, matching the corpus contract that makes a transcript reproducible.

import { ToolContextImpl } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { MemoryKind, SessionMemory } from '@code-analyzer/infra';

const KINDS: readonly MemoryKind[] = ['chat', 'pr', 'code'];

/** Schema of `session_memory`. */
export const sessionMemorySchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['record', 'recall', 'list', 'history', 'forget', 'stats'],
      description:
        'What to do: record turns, recall relevant turns, list sessions, read one session, erase exact texts, or report counts.',
    },
    kind: {
      type: 'string',
      enum: ['chat', 'pr', 'code'],
      description: 'Where the turns came from (default: chat). Filters list/recall when given.',
    },
    sessionId: {
      type: 'string',
      description: 'The conversation, pull request or code note a turn belongs to.',
    },
    texts: {
      type: 'array',
      items: { type: 'string' },
      description: 'Turns to record, or exact texts to erase with forget.',
    },
    text: {
      type: 'string',
      description: 'A single turn to record; shorthand for texts: [text].',
    },
    query: {
      type: 'string',
      description: 'What to recall. Empty recalls the most recent turns.',
    },
    limit: {
      type: 'number',
      description: 'Maximum recalled turns (default: 5, maximum: 20).',
    },
    projectId: {
      type: 'string',
      description:
        'Choose the database under this project root when the context has no explicit memory path.',
    },
  },
  required: ['action'],
};

interface SessionMemoryParams {
  action?: unknown;
  kind?: unknown;
  sessionId?: unknown;
  texts?: unknown;
  text?: unknown;
  query?: unknown;
  limit?: unknown;
  projectId?: unknown;
}

function failure(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

function success(body: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }] };
}

function kindOf(raw: unknown): MemoryKind {
  return typeof raw === 'string' && (KINDS as readonly string[]).includes(raw)
    ? (raw as MemoryKind)
    : 'chat';
}

/** Parse and validate a list of non-empty strings. */
function stringsOf(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.some((entry) => typeof entry !== 'string')) return null;
  return raw as string[];
}

/** Resolve the session memory a handler call should use, or the reason it cannot. */
async function memoryFor(
  params: SessionMemoryParams,
  storeOrContext?: unknown,
): Promise<{ memory: SessionMemory } | { error: string }> {
  if (!ToolContextImpl.isToolContext(storeOrContext)) {
    return { error: 'session_memory needs a tool context with a session memory' };
  }
  if (typeof storeOrContext.getSessionMemory !== 'function') {
    return { error: 'session_memory is not available in this tool context' };
  }
  const projectId = typeof params.projectId === 'string' ? params.projectId : undefined;
  try {
    return { memory: await storeOrContext.getSessionMemory(projectId) };
  } catch (error) {
    return {
      error: `session memory could not be opened: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Execute one `session_memory` call. */
export async function sessionMemoryHandler(
  args: Record<string, unknown>,
  storeOrContext?: unknown,
): Promise<ToolResult> {
  const params = args as SessionMemoryParams;
  const action = params.action;
  if (typeof action !== 'string') return failure('action is required');

  const resolved = await memoryFor(params, storeOrContext);
  if ('error' in resolved) return failure(resolved.error);
  const { memory } = resolved;
  const kind = kindOf(params.kind);

  if (action === 'record') {
    if (typeof params.sessionId !== 'string' || params.sessionId.length === 0) {
      return failure('sessionId is required to record a turn');
    }
    const listed = params.texts === undefined ? [] : stringsOf(params.texts);
    if (listed === null) return failure('texts must be an array of strings');
    const turns =
      typeof params.text === 'string' && params.text.length > 0 ? [...listed, params.text] : listed;
    if (turns.length === 0) return failure('text or texts is required to record a turn');
    const report = await memory.remember(kind, params.sessionId, turns);
    return success({
      action,
      kind,
      sessionId: params.sessionId,
      appended: report.appended,
      duplicates: report.duplicates,
      ordinals: report.ordinals,
      implementation: report.implementation,
    });
  }

  if (action === 'recall') {
    const query = typeof params.query === 'string' ? params.query : '';
    const rawLimit = typeof params.limit === 'number' ? Math.floor(params.limit) : 5;
    const limit = Math.min(Math.max(rawLimit, 1), 20);
    const matches = await memory.recall(query, {
      ...(params.kind === undefined ? {} : { kind }),
      limit,
    });
    return success({
      action,
      kind: params.kind === undefined ? null : kind,
      query,
      count: matches.length,
      matches,
      implementation: memory.implementation,
    });
  }

  if (action === 'list') {
    const sessions = await memory.listSessions(params.kind === undefined ? undefined : kind);
    return success({
      action,
      sessions,
      count: sessions.length,
      implementation: memory.implementation,
    });
  }

  if (action === 'history') {
    if (typeof params.sessionId !== 'string' || params.sessionId.length === 0) {
      return failure('sessionId is required');
    }
    const turns = await memory.history(params.sessionId, kind);
    return success({
      action,
      kind,
      sessionId: params.sessionId,
      turns,
      count: turns.length,
      implementation: memory.implementation,
    });
  }

  if (action === 'forget') {
    const texts = stringsOf(params.texts);
    if (texts === null || texts.length === 0) {
      return failure('texts must be a non-empty array of strings');
    }
    const held = await memory.held(texts);
    const erased = await memory.forget(texts);
    return success({ action, held, erased, implementation: memory.implementation });
  }

  if (action === 'stats') {
    const stats = await memory.stats();
    return success({ action, ...stats });
  }

  return failure(`unknown action ${JSON.stringify(action)}`);
}

/** The registered definition. **Effect `write`**, because record and forget mutate the store. */
export const sessionMemoryTool = {
  name: 'session_memory',
  description:
    'Remember and recall cross-session context (past chats, pull requests, code notes) through the Cortex session corpus',
  inputSchema: sessionMemorySchema,
  handler: sessionMemoryHandler,
} as const;
