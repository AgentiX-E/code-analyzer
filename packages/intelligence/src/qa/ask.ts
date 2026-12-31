// @code-analyzer/intelligence — asking a codebase a question
//
// **The surface this project did not have, and the reason two cells of the competitor matrix were empty.** Every
// component of an answer existed - a hybrid retriever, a listwise reranker, a graph, a provider abstraction, a
// citation checker - and nothing composed them into "here is the answer and here is where it comes from". A user
// story is a composition, so the composition is a module rather than a wiring inside a tool handler.
//
// **The pipeline, in the order the evidence supports:**
//
// 1. **Retrieve** - BM25 and vectors, fused at weight 1, which is the configuration `docstring-search` swept and
//    `paraphrase-search` and CoSQA measured.
// 2. **Rerank** - listwise, over the fused pool, when a provider is present. Measured at +0.15 recall@20 and 2.2× MRR
//    on the paraphrase corpus, which is why it runs by default rather than behind a flag.
// 3. **Assemble** - a bounded, numbered context, with graph neighbours of the hits included and the edge recorded.
// 4. **Answer** - provider-agnostic, with a citation contract and an explicit abstention.
// 5. **Verify** - every citation id is checked against the blocks that were shown.
//
// **Every stage has a behaviour without a provider.** No provider means no rerank and no prose, and the result says
// `no-provider` rather than throwing: the retrieval arm is a legitimate answer, and a caller that wanted prose can see
// why it did not get any.

import { resolveHostContext } from '@code-analyzer/core';

import { hasGroundedClaim, verifyCitations } from './citations.js';
import { assembleContext, contextChars, filesOf, rankCandidates } from './context.js';
import { answerPrompt } from './prompt.js';
import { resolveScope } from './scope.js';
import { FILE_AGGREGATION, rankFiles } from '../search/file-ranking.js';
import { deriveVectorWeight } from '../search/fusion-weight.js';
import { reciprocalRankFusion } from '../search/fusion.js';
import { HybridSearchEngine } from '../search/hybrid-search.js';
import { rerankCandidates } from '../search/rerank.js';

import type {
  AnswerResult,
  AskOptions,
  ContextBlock,
  ContextOptions,
  ScopeReport,
} from './types.js';
import type { LLMProvider } from '../review/llm/provider.js';
import type { PoolEntry } from '../search/file-ranking.js';
import type { HostContextBlock, HostContextReceipt } from '@code-analyzer/core';
import type { InMemoryGraphStore } from '@code-analyzer/infra';
import type { GraphNode } from '@code-analyzer/shared';

/** What `askCodebase` needs. **The store and the engine are separate arguments because a caller may already own both.** */
export interface AskInput {
  question: string;
  store: InMemoryGraphStore;
  search: HybridSearchEngine;
  provider?: LLMProvider | null;
  options?: AskOptions;
  /**
   * Restrict the answer to one project's nodes.
   *
   * **Applied to the candidate list rather than to the BM25 index**, because the index is per store and the filter has
   * to hold for the vector half too - and a hit from another checkout in the same group would answer a question about
   * this one with code that is not here. **A group-wide question leaves it unset**, which is the cross-repository case.
   */
  projectId?: string;
  /**
   * Prior conversation turns from session memory, if the caller has any. **Not code evidence**: they are rendered as
   * context beside the blocks and the citation contract still applies only to blocks.
   */
  history?: readonly string[];
}

/** How many candidates retrieval returns before assembly trims them. **Sixty, because the rerank pool is fifty.** */
const DEFAULT_RETRIEVE_LIMIT = 60;

/** What `retrieveContext` returns: the context, the ranking, and the pool the ranking was read from. */
export interface RetrievalOnly {
  blocks: ContextBlock[];
  /** The fused list's files in rank order, **before `maxBlocks` truncates it** - see `AnswerResult.rankedFiles`. */
  rankedFiles: string[];
  /** The same ranking after `AskOptions.fileSignals` was fused in, or `rankedFiles` when no arm was supplied. */
  fusedFiles: string[];
  /** The file each candidate came from, with its fused score, **one entry per declaration**. */
  rankedPool: PoolEntry[];
  candidates: number;
  rerankApplied: boolean;
  rerankReason: string | null;
  scope: ScopeReport | null;
}

/**
 * The context for a question, with no model involved.
 *
 * **Exported separately** because the retrieval arm of a measurement - and a tool that wants to show a reader the
 * evidence before spending a completion - needs exactly this and nothing else.
 */
export async function retrieveContext(
  input: Omit<AskInput, 'question'> & { question: string },
): Promise<RetrievalOnly> {
  const options = input.options ?? {};
  const limit = options.retrieveLimit ?? DEFAULT_RETRIEVE_LIMIT;
  const scope = resolveContextScope(input.question, input.store, input.projectId, options);

  const lexical = input.search.bm25Search(input.question);
  const vector = await input.search.vectorSearch(input.question, limit, null);
  // **The weight is derived here too, and this is the site that made it necessary to say so.**
  //
  // `ask.ts` builds its own two lists rather than calling `search()`, so wiring the derived weight into `search()` left
  // *this* fusion at a constant one - the answer path would have kept the old behaviour while the benchmark measured the
  // new one, which is §26's defect (`the published arm is not the arm that ran`) with the sign flipped. **Both sites
  // now read the same function**, and `fusion-weight.ts` is the only place the three weights are written down.
  const fused = input.search.fuseResults(
    lexical.map((hit) => ({ node: hit.node, score: hit.score })),
    vector.map((hit) => ({ node: hit.node, score: hit.score })),
    60,
    limit,
    deriveVectorWeight(lexical, vector, input.question),
  );

  let compacted = rankCandidates(
    fused.map((hit) => ({ node: hit.node, score: hit.combinedScore })),
  );

  // **A directory is a node, and it is not a file.** The graph holds one per directory with the directory as its path,
  // and a question that matches the directory's name ranks it: measured on `netflix/dgs-framework` over the Long Code
  // Arena corpus, **three of the first ten entries were directories**. Nothing downstream can repair that - a slot
  // spent on a directory is a position the answer lost, and the answer arm spends a prompt block on a name no reader
  // can open - so the exclusion belongs where the candidates are made rather than in each consumer.
  compacted = compacted.filter((candidate) => candidate.node.label !== 'Folder');
  let rerankApplied = false;
  let rerankReason: string | null = null;

  // **The project filter runs before the rerank**, so the model is asked to order a list it could be shown rather than
  // a list the caller would then cut - an ordering of four candidates out of sixty is not an ordering of the four.
  if (scope) {
    const projectId = scope.projectId;
    compacted = compacted.filter((candidate) => candidate.node.projectId === projectId);
  }

  // **Reranking is a reorder of the pool, never a filter**: `rerankCandidates` appends every candidate it was not
  // told about, so a model that names three of sixty cannot lose the other fifty-seven.
  if (options.rerank !== false && input.provider && compacted.length > 1) {
    const result = await rerankCandidates(
      input.question,
      compacted.map((candidate, index) => ({ rank: index + 1, candidate })),
      (entry) => ({
        rank: entry.rank,
        name: entry.candidate.node.name,
        qualifiedName: entry.candidate.node.qualifiedName,
        filePath: entry.candidate.node.filePath,
        signature: entry.candidate.node.signature,
        excerpt:
          typeof entry.candidate.node.properties['body'] === 'string'
            ? entry.candidate.node.properties['body'].slice(0, 240)
            : null,
      }),
      input.provider,
      options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs },
    );
    rerankApplied = result.applied;
    rerankReason = result.reason ?? null;
    if (result.applied) compacted = result.ordered.map((entry) => entry.candidate);
  } else if (options.rerank !== false && !input.provider) {
    rerankReason = 'no LLM provider is configured';
  }

  const contextOptions: ContextOptions = { ...options };
  const blocks = assembleContext(input.store, compacted, contextOptions);
  // **The ranking as a file list, taken before the context budget is applied.** Two nodes in one file are one file and
  // the order is the order the retriever chose; a file that appears twice would otherwise occupy two positions in an
  // average precision that counts positions.
  //
  // **The pool is what the collapse reads, and it is published rather than kept.** A file's position is a function of
  // the declarations that live in it, and three iterations of "the answer is in the list but not first" cannot be
  // diagnosed from the file list alone: the reader needs the declarations, their scores, and the rule
  // (`search/file-ranking.ts`) that turns one into the other. One entry per candidate, in rank order.
  const rankedPool: PoolEntry[] = [];
  for (const candidate of compacted) {
    // **A node with no file cannot be ranked as one**: it is a synthetic or external declaration, and giving it a slot
    // would push a real candidate down for something no user could open.
    const file = candidate.node.filePath;
    if (file === null) continue;
    rankedPool.push({ filePath: file, score: candidate.score });
  }
  const rankedFiles = rankFiles(rankedPool, FILE_AGGREGATION).map((file) => file.filePath);
  // **The second arm, fused in after the collapse.** Measured on Long Code Arena, the declaration pool and a ranking
  // built from file paths and imports win on different bands - the pool by 0.15 on the smallest checkouts, the
  // file-level reading by 0.12 on the 200-500-file ones - so the product does not choose between them when a caller can
  // offer both. **Fused after the collapse rather than inside it**, because the collapse is a rule over declarations and
  // a file-level ranking has no declarations to collapse: fusing before it would put a path with no pool score into a
  // pool it does not belong to.
  const fusedFiles =
    options.fileSignals === undefined
      ? rankedFiles
      : [
          ...reciprocalRankFusion(
            [
              { name: 'declarations', ranked: rankedFiles },
              { name: 'file-level', ranked: options.fileSignals.ranked },
              // **Every further arm the caller holds, after the two the product has always fused.** The first two names
              // are fixed because the artifact's contribution report and the harness's weight ladder quote them; a
              // caller-supplied arm brings its own name, and a name that repeats one of the two replaces it in the
              // contribution record rather than adding a third - which is what `RankedArm`'s name has always meant.
              ...(options.fileSignals.arms ?? []),
            ],
            // **No cut.** The union of the arms is the ranking, and truncating it to the declaration list's length
            // would discard exactly the files the other arms were supplied to promote - on a checkout where the pool
            // reaches eight files and a file-level arm reaches a hundred, a cut at eight restores the recall the
            // fusion exists to repair. The caller's own depth (`retrieveLimit`) already bounded the pool.
            {
              ...(options.fileSignals.k === undefined ? {} : { k: options.fileSignals.k }),
              ...(options.fileSignals.weights === undefined
                ? {}
                : { weights: options.fileSignals.weights }),
            },
          ).ranked,
        ];
  return {
    blocks,
    rankedFiles,
    fusedFiles,
    rankedPool,
    candidates: fused.length,
    rerankApplied,
    rerankReason,
    scope,
  };
}

/**
 * Decide which repository a question is about, and say so.
 *
 * **Three inputs in priority order: what the caller asked for, what the question named, and nothing.** A caller that
 * passed `projectId` has decided already and is not second-guessed; `scope: 'workspace'` overrides only the second;
 * and a question that names two repositories is a comparison rather than a scope, so it resolves to `null` and searches
 * the workspace - picking one would answer half of it.
 */
function resolveContextScope(
  question: string,
  store: InMemoryGraphStore,
  requested: string | undefined,
  options: AskOptions,
): ScopeReport | null {
  if (requested !== undefined) return { projectId: requested, because: 'requested by the caller' };
  if (options.scope === 'workspace') return null;

  const projectIds = new Set<string>();
  for (const node of store.getAllNodes()) projectIds.add(node.projectId);
  // **One project is not a choice**, so a single-repository store never pays for the scan's result and never reports a
  // scope it did not have to make.
  if (projectIds.size < 2) return null;

  const named = resolveScope(question, [...projectIds]);
  return named ? { projectId: named.projectId, because: 'named in the question' } : null;
}

/**
 * Ask a question, and check the answer against what it was shown.
 *
 * **The result is never an exception.** A provider that times out, an answer that cites nothing, a repository whose
 * index is empty - each is a stated outcome, because a caller (a tool, a measurement, a CI job) has to be able to
 * report "no answer, and here is why" rather than crash.
 */
export async function askCodebase(input: AskInput): Promise<AnswerResult> {
  const started = Date.now();
  const options = input.options ?? {};
  const notes: string[] = [];
  if (input.history !== undefined && input.history.length > 0) {
    notes.push(`recalled ${String(input.history.length)} prior turn(s) as conversation context`);
  }

  const {
    blocks,
    rankedFiles,
    fusedFiles,
    rankedPool,
    candidates,
    rerankApplied,
    rerankReason,
    scope,
  } = await retrieveContext(input);
  if (rerankApplied) notes.push('the fused list was reordered by a listwise rerank');
  else if (rerankReason) notes.push(`the fused list kept its order: ${rerankReason}`);
  if (scope) {
    notes.push(
      scope.because === 'named in the question'
        ? `the question names ${scope.projectId}, so the workspace was narrowed to it`
        : `the caller asked for ${scope.projectId}`,
    );
  }

  const base = {
    question: input.question,
    context: blocks,
    retrievedFiles: filesOf(blocks),
    rankedFiles,
    fusedFiles,
    rankedPool,
    scope,
  };

  const counters = {
    retrieved: blocks.filter((block) => block.origin === 'retrieved').length,
    fromGraph: blocks.filter((block) => block.origin === 'graph').length,
    contextChars: contextChars(blocks),
  };

  /**
   * Complete a result with the latency this call actually took.
   *
   * **`latencyMs` is stamped once, here, so no branch can report a stale zero** - and the other three counters are
   * copied from `base` rather than re-derived, because re-deriving them per branch is how two branches end up counting
   * different things.
   */
  let hostContextReceipt: HostContextReceipt | undefined;
  const finish = (result: Omit<AnswerResult, 'stats'>): AnswerResult => ({
    ...result,
    ...(hostContextReceipt === undefined ? {} : { hostContext: hostContextReceipt }),
    stats: { ...counters, latencyMs: Date.now() - started },
  });

  const emptyGrounding = verifyCitations('', blocks);

  if (blocks.length === 0) {
    return finish({
      ...base,
      answer: '',
      citations: [],
      files: [],
      grounding: emptyGrounding,
      abstained: 'no-blocks-retrieved',
      notes: [...notes, `${candidates} candidates were retrieved and none had a file to cite`],
    });
  }

  if (options.generate === false) {
    return finish({
      ...base,
      answer: '',
      citations: [],
      files: [],
      grounding: emptyGrounding,
      abstained: 'no-provider',
      notes: [...notes, 'generation was not requested, so this is the retrieval arm'],
    });
  }

  if (!input.provider) {
    return finish({
      ...base,
      answer: '',
      citations: [],
      files: [],
      grounding: emptyGrounding,
      abstained: 'no-provider',
      notes: [...notes, 'no LLM provider is configured'],
    });
  }

  let hostContext: HostContextBlock | undefined;
  if (options.contextProvider !== undefined) {
    const resolved = await resolveHostContext(options.contextProvider, {
      task: 'qa.ask',
      text: input.question,
      scope: {},
      budgetChars: options.contextBudgetChars,
      timeoutMs: options.contextTimeoutMs,
      telemetry: options.telemetry,
    });
    hostContext = resolved.block;
    hostContextReceipt = resolved.receipt;
  }

  let answer: string;
  try {
    const completion = await input.provider.complete(
      answerPrompt(input.question, blocks, input.history, hostContext),
      {
        maxTokens: options.maxAnswerTokens ?? 700,
        temperature: 0,
        // **The answer is the one call a user causes directly**, so it is the tag a per-question cost is built from.
        tag: 'qa:answer',
        ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
      },
    );
    answer = completion.content.trim();
  } catch (error) {
    return finish({
      ...base,
      answer: '',
      citations: [],
      files: [],
      grounding: emptyGrounding,
      abstained: 'provider-failed',
      notes: [
        ...notes,
        `the provider rejected the request: ${error instanceof Error ? error.message : String(error)}`,
      ],
    });
  }

  if (answer.length === 0) {
    return finish({
      ...base,
      answer: '',
      citations: [],
      files: [],
      grounding: emptyGrounding,
      abstained: 'empty-answer',
      notes,
    });
  }

  const grounding = verifyCitations(answer, blocks);
  const files = [...new Set(grounding.cited.map((citation) => citation.filePath))];

  // **An answer with no resolving citation is reported, not discarded.** The prose is still worth reading, and a
  // measurement that silently dropped it would be measuring the citation parser instead of the model.
  const abstained = hasGroundedClaim(grounding) ? null : 'no-grounded-claim';
  if (!grounding.allCitationsResolve) {
    notes.push(
      `the answer cited ${String(grounding.unknownIds.length)} block(s) that do not exist: ${grounding.unknownIds.join(', ')}`,
    );
  }
  if (abstained) notes.push('no claim in the answer pointed at a block that exists');

  return finish({
    ...base,
    answer,
    citations: grounding.cited,
    files,
    grounding,
    abstained,
    notes,
  });
}

/** The nodes a set of paths names, for a caller that has paths and wants symbols. **Order is the file order given.** */
export function nodesForFiles(store: InMemoryGraphStore, files: string[]): GraphNode[] {
  const wanted = new Set(files);
  const found: GraphNode[] = [];
  for (const node of store.getAllNodes()) {
    if (node.filePath && wanted.has(node.filePath) && node.label !== 'Folder') found.push(node);
  }
  return found.sort((left, right) => left.id - right.id);
}
