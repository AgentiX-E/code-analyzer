// @code-analyzer/mcp — Ask the codebase
//
// **The tool an agent calls when it has a question rather than a search term.** Every other querying tool answers
// "here are nodes that match"; this one answers "here is what the code does, and here is the block each claim came
// from". An agent that has been handed three matching symbols still has to open three files to answer its user; this
// removes that round trip, which is the whole point of putting the surface behind MCP.
//
// **The answer is returned with its evidence, always** - the context blocks, the citations, the blocks the answer did
// not use, and the ids it cited that do not exist. A caller that does not trust the prose can read the blocks; a
// caller that does not want to pay for a completion passes `generate: false` and gets the retrieval alone.
//
// **Nothing here decides the vendor.** The provider comes from the context, which got it from `createLLMProvider`, so
// a deployment that registers another vendor changes one registry rather than this file.

import { HybridSearchEngine, askCodebase } from '@code-analyzer/intelligence';

import { ToolContextImpl } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { InMemoryGraphStore, SessionMemory } from '@code-analyzer/infra';
import type { AnswerResult } from '@code-analyzer/intelligence';

export const askCodebaseSchema = {
  type: 'object',
  properties: {
    question: {
      type: 'string',
      description:
        'A question about the indexed code, in natural language. E.g. "how is the session token parsed and where is it used?"',
    },
    projectId: {
      type: 'string',
      description:
        'Restrict the answer to one indexed project. Omit to ask across every repository in the store, which is the cross-repository case.',
    },
    maxBlocks: {
      type: 'number',
      description: 'How many code blocks to put in front of the model (default: 12, maximum: 40).',
    },
    generate: {
      type: 'boolean',
      description:
        'Whether to ask a model for prose (default: true). False returns the retrieved context and no answer, which costs nothing and is useful for showing a reader the evidence.',
    },
    rerank: {
      type: 'boolean',
      description:
        'Whether to reorder the retrieved blocks with a model before answering (default: true).',
    },
    scope: {
      type: 'string',
      enum: ['auto', 'workspace'],
      description:
        'Whether a repository named in the question narrows the answer to it (default: auto). Pass "workspace" to search every indexed repository even when the question names one.',
    },
    sessionId: {
      type: 'string',
      description:
        'A conversation id for cross-session memory. When given, relevant past turns are recalled into the prompt and this exchange is recorded.',
    },
    remember: {
      type: 'boolean',
      description:
        'Whether to record this question and answer in session memory when sessionId is given (default: true).',
    },
    recall: {
      type: 'boolean',
      description:
        'Whether to recall prior turns from session memory when sessionId is given (default: true).',
    },
  },
  required: ['question'],
};

interface AskCodebaseParams {
  question: string;
  projectId?: string;
  maxBlocks?: number;
  generate?: boolean;
  rerank?: boolean;
  scope?: string;
  sessionId?: string;
  remember?: boolean;
  recall?: boolean;
}

/** How many prior turns a question pulls from session memory. **Four**, so the prompt's code budget is unchanged. */
const MEMORY_RECALL_LIMIT = 4;

/** What session memory did around this answer. **Reported, never inferred from the prose.** */
export interface AskMemoryReport {
  sessionId: string;
  implementation: 'cortex-link' | 'cortex-compatible';
  recalled: Array<{
    kind: 'chat' | 'pr' | 'code';
    sessionId: string;
    ordinal: number;
    text: string;
    score: number;
  }>;
  recorded: { appended: number; duplicates: number } | null;
}

/** What the tool hands back. **A shape rather than a string of prose**, because every field is separately useful. */
export interface AskCodebaseResponse {
  question: string;
  answer: string;
  /** `null` when an answer was produced; otherwise why there is none. */
  abstained: string | null;
  citations: Array<{ id: number; filePath: string; startLine: number | null; name: string }>;
  files: string[];
  /**
   * **The retriever's ranking of files**, before the context budget cut it.
   *
   * `retrievedFiles` is the files of the blocks that survived `maxBlocks`, which is a *prompt* budget - on a real
   * repository it is five to nine files - so a caller that read it as the ranking was reading a budget. The ranking is
   * a different claim and it is now a separate field, in rank order, cut only by the retrieval depth.
   */
  rankedFiles: string[];
  /**
   * **The ranking after any file-level arm was fused in**, or `rankedFiles` when the caller supplied none.
   *
   * A separate field from `rankedFiles` because the two are different claims: one is what the declaration pool
   * produced, the other is what the product returns when a caller also has a file-level reading. A client that shows
   * the second while reporting the first would be describing a ranking that was never given to it.
   */
  fusedFiles: string[];
  /**
   * **The declarations the ranking was read from**, one entry per candidate, in rank order.
   *
   * A file's position is a function of the declarations that live in it, so a caller holding only `rankedFiles` cannot
   * tell a file that ranked first because one of its declarations did from one that would have ranked first under a
   * different reading of the same evidence. **This is the "why is that file first" answer**: the first entry names the
   * declaration that put a file there, and the count of entries in a file says how much of the file the question
   * reached.
   */
  rankedPool: Array<{ filePath: string; score: number }>;
  retrievedFiles: string[];
  /** The repository the answer was narrowed to, or `null` when the whole workspace was searched. */
  scope: { projectId: string; because: string } | null;
  grounding: { unknownIds: number[]; uncited: number[]; allCitationsResolve: boolean };
  context: Array<{
    id: number;
    name: string;
    qualifiedName: string;
    label: string;
    filePath: string;
    startLine: number | null;
    origin: string;
    reachedBy: string | null;
  }>;
  notes: string[];
  stats: AnswerResult['stats'];
  /** Present only when the caller supplied a `sessionId`. */
  memory?: AskMemoryReport;
}

/** Reduce an answer to what a client needs to act on, **keeping every block's place so a claim can be followed**. */
export function toResponse(result: AnswerResult): AskCodebaseResponse {
  return {
    question: result.question,
    answer: result.answer,
    abstained: result.abstained,
    citations: result.citations.map((citation) => ({
      id: citation.id,
      filePath: citation.filePath,
      startLine: citation.startLine,
      name: citation.name,
    })),
    files: result.files,
    rankedFiles: result.rankedFiles,
    fusedFiles: result.fusedFiles,
    rankedPool: result.rankedPool.map((entry) => ({
      filePath: entry.filePath,
      score: entry.score,
    })),
    retrievedFiles: result.retrievedFiles,
    scope: result.scope,
    grounding: {
      unknownIds: result.grounding.unknownIds,
      uncited: result.grounding.uncited,
      allCitationsResolve: result.grounding.allCitationsResolve,
    },
    context: result.context.map((block) => ({
      id: block.id,
      name: block.name,
      qualifiedName: block.qualifiedName,
      label: block.label,
      filePath: block.filePath,
      startLine: block.startLine,
      origin: block.origin,
      reachedBy: block.reachedBy
        ? `${block.reachedBy.relation} from [${String(block.reachedBy.from)}]`
        : null,
    })),
    notes: result.notes,
    stats: result.stats,
  };
}

/**
 * Answer a question from the indexed code.
 *
 * **The semantic engine is used when the index holds vectors and the lexical one otherwise**, through
 * `getSemanticSearchEngine()`, which reports which it gave rather than silently degrading - the same rule the rest of
 * the tool surface follows.
 */
export async function askCodebaseTool(
  args: Record<string, unknown>,
  storeOrContext?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as AskCodebaseParams;
  const question = params.question;

  if (typeof question !== 'string' || question.trim().length === 0) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'question is required' }, null, 2) }],
      isError: true,
    };
  }

  const context = ToolContextImpl.isToolContext(storeOrContext) ? storeOrContext : null;
  const store: InMemoryGraphStore | null = context
    ? context.store
    : storeOrContext instanceof Object && 'getAllNodes' in (storeOrContext as object)
      ? (storeOrContext as InMemoryGraphStore)
      : null;

  if (!store) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            { error: 'no graph store is available: index a repository first' },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }

  const { engine } = context
    ? await context.getSemanticSearchEngine()
    : { engine: lexicalEngine(store) };

  const provider = context?.getLLMProvider?.() ?? null;

  const sessionId =
    typeof params.sessionId === 'string' && params.sessionId.length > 0 ? params.sessionId : null;
  const memory = sessionId === null ? null : await openMemory(context, params.projectId);
  if (memory !== null && 'error' in memory) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: memory.error }, null, 2) }],
      isError: true,
    };
  }

  // **Recall happens before retrieval, and the turns are history rather than blocks.** The question is unchanged, so
  // the retrieval ranking stays a function of the question and the graph; the recalled turns only reach the prompt.
  const recalled =
    memory !== null && sessionId !== null && params.recall !== false
      ? await memory.memory.recall(question, { limit: MEMORY_RECALL_LIMIT })
      : [];

  const result = await askCodebase({
    question,
    store,
    search: engine,
    ...(provider ? { provider } : {}),
    ...(typeof params.projectId === 'string' ? { projectId: params.projectId } : {}),
    ...(recalled.length > 0 ? { history: recalled.map((turn) => turn.text) } : {}),
    options: {
      ...(typeof params.maxBlocks === 'number'
        ? { maxBlocks: Math.min(Math.max(params.maxBlocks, 1), 40) }
        : {}),
      ...(params.generate === false ? { generate: false } : {}),
      ...(params.rerank === false ? { rerank: false } : {}),
      ...(params.scope === 'workspace' ? { scope: 'workspace' as const } : {}),
    },
  });

  let recorded: { appended: number; duplicates: number } | null = null;
  if (memory !== null && sessionId !== null && params.remember !== false) {
    const answerLine =
      result.answer.length > 0
        ? `Assistant: ${result.answer}`
        : `Assistant: (no answer: ${result.abstained ?? 'unknown'})`;
    const sources = result.files.length > 0 ? `\nSources: ${result.files.join(', ')}` : '';
    const report = await memory.memory.remember('chat', sessionId, [
      `User: ${question}`,
      `${answerLine}${sources}`,
    ]);
    recorded = { appended: report.appended, duplicates: report.duplicates };
  }

  const response = toResponse(result);
  if (memory !== null && sessionId !== null) {
    response.memory = {
      sessionId,
      implementation: memory.memory.implementation,
      recalled,
      recorded,
    };
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(response, null, 2) }],
  };
}

/** Open the context's session memory, or explain why it cannot. **Only called when the caller named a session.** */
async function openMemory(
  context: unknown,
  projectId: unknown,
): Promise<{ memory: SessionMemory } | { error: string }> {
  if (context === null || typeof context !== 'object' || !('getSessionMemory' in context)) {
    return { error: 'sessionId was given but this tool context has no session memory' };
  }
  const opener = (
    context as {
      getSessionMemory?: (id?: string) => Promise<SessionMemory>;
    }
  ).getSessionMemory;
  if (typeof opener !== 'function') {
    return { error: 'sessionId was given but this tool context has no session memory' };
  }
  try {
    return {
      memory: await opener.call(context, typeof projectId === 'string' ? projectId : undefined),
    };
  } catch (error) {
    return {
      error: `session memory could not be opened: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * The lexical engine over a bare store.
 *
 * **Built here rather than refused**, because a caller that passed a store and no context is a caller that indexed a
 * repository through another path; an error would make the tool unusable from exactly the clients that use the rest of
 * the surface that way.
 */
function lexicalEngine(store: InMemoryGraphStore): HybridSearchEngine {
  const engine = new HybridSearchEngine(store);
  engine.initialize();
  return engine;
}
