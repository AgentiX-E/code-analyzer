// @code-analyzer/analyzer — Pipeline Phase: Parse

import { UnsupportedLanguageError } from '@code-analyzer/core';
import {
  PhaseLogger,
  createNoopPhaseLogger,
  EDGE_DEFINES,
  EDGE_HAS_METHOD,
} from '@code-analyzer/shared';

import { GraphBuilder } from '../../graph/graph-builder.js';
import {
  attachDecorators,
  getOrLoadProvider,
  groupCaptures,
  toPhaseFailure,
} from '../phase-helpers.js';

import type {
  TaintProvider,
  TaintSanitizer,
  TaintSink,
  TaintSource,
} from '../../languages/tree-sitter-base.js';
import type { ExecutablePhase, PhaseExecutionResult } from '../phase-helpers.js';
import type {
  PipelinePhaseId,
  PipelineContext,
  DiscoveredFile,
  ParsedFile,
  NodeProperties,
} from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Phase 3: parse — Parse source files with language providers
// ---------------------------------------------------------------------------

/** How much of a symbol's own source is kept. **A page, not a file** - see `bodyOf`. */
const MAX_BODY_CHARS = 800;

/** How many per-file failures are carried with their message. **The count is not bounded, the messages are.** */
const MAX_FAILURE_PATHS = 20;

/**
 * The source lines a symbol spans, bounded.
 *
 * **`body` is what the retriever reads when the question is about behaviour** rather than about a name, and it is the
 * only such text the graph holds for a symbol that has no doc comment.
 */
function bodyOf(lines: string[], startLine: number, endLine: number): { body?: string } {
  const start = Math.max(0, startLine - 1);
  const end = Math.min(lines.length, Math.max(endLine, startLine));
  const text = lines.slice(start, end).join('\n').trim();
  return text.length > 0 ? { body: text.slice(0, MAX_BODY_CHARS) } : {};
}

export class ParsePhase implements ExecutablePhase {
  readonly id: PipelinePhaseId = 'parse';
  readonly dependencies: PipelinePhaseId[] = ['scan', 'structure'];
  readonly description = 'Parse source files using language-specific parsers';
  readonly parallelizable = true;
  private logger: PhaseLogger = createNoopPhaseLogger();

  async execute(ctx: PipelineContext): Promise<PhaseExecutionResult> {
    try {
      const scanData = ctx.phaseData.get('scan') as
        { discoveredFiles: DiscoveredFile[] } | undefined;

      if (!scanData || !scanData.discoveredFiles) {
        return { phaseId: this.id, status: 'success', output: { filesParsed: 0 } };
      }

      const parsedFiles: ParsedFile[] = [];
      // Extraction results, keyed by file, for whoever runs the taint analysis later.
      const taintExtraction = new Map<
        string,
        { sources: TaintSource[]; sinks: TaintSink[]; sanitizers: TaintSanitizer[] }
      >();
      let taintExtractedCount = 0;
      let successCount = 0;
      /**
       * Files the providers could not read, and the reason for the first few.
       *
       * **The output has always had a `filesFailed` field and it always said zero**, because the only way to fail was
       * to throw out of the phase, and a phase that throws reports a failure rather than a count. Two figures and not
       * one: the count says whether an index is complete, and the messages say what to fix.
       */
      let filesFailed = 0;
      const failurePaths: Array<{ filePath: string; message: string }> = [];
      /**
       * Files the scan admitted whose language has no parser, and the stable code that names the case.
       *
       * **A skipped file and a parsed file were the same answer from this phase.** The scan reads a `.pdf` into text
       * and admits it by extension; `getOrLoadProvider('pdf')` answers null; the loop did `continue`, so the index
       * held no symbols for the file and `filesFailed` stayed zero. The file is not a parse failure - nothing threw -
       * and it is not absent - the scan found it. It is a file this engine cannot analyse, which a caller needs told,
       * so the count is reported and each path carries `CA_LANGUAGE_UNSUPPORTED` rather than a message to parse.
       */
      let filesUnsupported = 0;
      const unsupportedPaths: Array<{ filePath: string; language: string; code: string }> = [];

      const regexFallbackFiles: string[] = [];

      for (const file of scanData.discoveredFiles) {
        const lang = file.language;
        if (!lang) continue;

        const provider = await getOrLoadProvider(lang);
        if (!provider) {
          filesUnsupported++;
          if (unsupportedPaths.length < MAX_FAILURE_PATHS) {
            const refusal = new UnsupportedLanguageError(`no parser for language "${lang}"`, {
              language: lang,
              filePath: file.filePath,
            });
            unsupportedPaths.push({
              filePath: file.filePath,
              language: lang,
              code: refusal.code,
            });
          }
          continue;
        }

        // **One file's failure is not the phase's.** The try this replaces was wrapped around the whole loop, so
        // a single input the grammar could not survive ended the phase and every other file went unparsed: measured
        // on `redis/ioredis@5.4.2`, where 174 files were discovered and **the call graph came out empty** because a
        // generated API page overflowed the stack in the doc-comment pass. A repository is a set of files, and the
        // index reports how many it could not read rather than losing all of them.
        try {
          const captures = provider.parse(file.content, file.filePath);

          // **A file whose symbols came from the regex reader rather than the grammar.** The provider reports it, and
          // nothing was reading that report - so "how much of this index is a fallback" had no answer. **The symbols a
          // fallback produces are a smaller and differently-shaped set**, which makes the count something a caller
          // needs rather than a curiosity: an index that is 30% regex-derived is a different product from one that is
          // not, and both report identical success.
          if (provider.lastParseWasARegularExpressionFallback === true) {
            regexFallbackFiles.push(file.filePath);
          }

          // Determine if items are exported. Providers may emit captures
          // without a `name` (e.g. regex docstring/decorator captures), which
          // cannot be export-checked and are skipped.
          // **The set, in one walk, instead of a question per name.** Two earlier fixes removed most of this cost -
          // **a cache so the file is parsed once**, and **deduplication so each name is asked about once** - and the
          // remainder was the shape of the check itself: **`checkExported` is a predicate that recurses the whole tree
          // for every name**, so 66 names meant 66 walks. **Measured at 10,036ms of a 20,908ms index on a real
          // repository, and this is the replacement.**
          //
          // **The set is collected once and the loop reads from it**, and **`exported-names.test.ts` is a differential
          // rather than a fixture** - it compares the set against the predicate on real files, **because a faster
          // wrong answer is worse than a slow right one.**
          // **The set when the provider provides one**, and **the predicate when it does not** - because a provider
          // that cannot answer is better than one that guesses, **and a fallback is what makes the method safe to add
          // as optional rather than as a breaking change across the interface.**
          const exportedNames = provider.exportedNames?.(file.content) ?? null;
          const exportedBy = new Map<string, boolean>();
          for (const capture of captures) {
            if (capture.name && capture.properties) {
              let isExported: boolean;
              if (exportedNames) {
                isExported = exportedNames.has(capture.name);
              } else {
                const known = exportedBy.get(capture.name);
                isExported = known ?? provider.isExported(file.content, capture.name);
                exportedBy.set(capture.name, isExported);
              }
              // Every named capture carries a `properties` bag.
              capture.properties['exported'] = String(isExported);
            }
          }

          // **The decorators the providers emitted and no phase had ever read.** Attached here, before grouping, so
          // the symbol carries the facts a framework-invoked function needs: `@app.route`, `@pytest.fixture` and
          // `@Test` are all invocations with no call site, and reachability asks exactly that question.
          attachDecorators(captures);

          const { symbols, references, scopeTree, parents } = groupCaptures(
            captures,
            file.filePath,
          );

          // Taint sources and sinks, from the provider that just parsed this file — the only code that sees its text.
          // They are stored per file rather than per function, because the extraction knows lines and the function
          // boundaries are known downstream; joining them is `buildOccurrences`' job.
          // Not every provider implements the taint capability — `TaintProvider` is a separate interface — so the
          // call is guarded rather than assumed. A provider that does not implement it contributes nothing.
          const taintProvider = provider as Partial<TaintProvider>;
          const taintSources: TaintSource[] =
            taintProvider.extractTaintSources?.(file.content) ?? [];
          const taintSinks: TaintSink[] = taintProvider.extractTaintSinks?.(file.content) ?? [];
          // Sanitizers are the third of the trio and were the last to be extracted. **Without them the propagator's
          // sanitizer index is empty and every finding is reported unsanitized**, which is what happened until now.
          const taintSanitizers: TaintSanitizer[] =
            taintProvider.extractSanitizers?.(file.content) ?? [];
          if (taintSources.length > 0 || taintSinks.length > 0 || taintSanitizers.length > 0) {
            taintExtraction.set(file.filePath, {
              sources: taintSources,
              sinks: taintSinks,
              sanitizers: taintSanitizers,
            });
          }
          taintExtractedCount += taintSources.length + taintSinks.length + taintSanitizers.length;

          parsedFiles.push({
            filePath: file.filePath,
            language: lang,
            symbols,
            references,
            scopeTree,
            ast: captures, // Use capture array as AST representation
          });

          // Add symbol nodes to the graph
          if (ctx.graph) {
            const builder = // **No store, and the type now says so.** This phase builds nodes and never dumps, so an optional
              // parameter describes it exactly - where a cast to a non-null store described the opposite.
              new GraphBuilder();
            const fileNodeId = ctx.graph.fileIndex.get(file.filePath);

            if (fileNodeId) {
              // **Split once per file, not once per symbol**: the body of every symbol in a thousand-line file would
              // otherwise cost a thousand splits of the same text.
              const fileLines = file.content.split('\n');

              /** The node each symbol became, so the edge pass can point at the declaration rather than at its name. */
              const nodeIds = new Array<number>(symbols.length);

              for (const [index, symbol] of symbols.entries()) {
                const label = symbol.kind;
                const qualifiedName = `project:${ctx.projectId}:${symbol.qualifiedName}`;

                const properties: NodeProperties = {
                  name: symbol.name,
                  filePath: file.filePath,
                  startLine: symbol.startLine,
                  endLine: symbol.endLine,
                  language: lang,
                  isExported: symbol.isExported,
                  signature: symbol.signature,
                  returnType: symbol.returnType,
                  docstring: symbol.docstring,
                  ...symbol.properties,
                  // **The implementation, because nothing else in the graph holds it.** A search for what a function
                  // *does* had only its name and its types to match against: on a paraphrase corpus (the question written
                  // by a model from the documentation, with no doc comment in the index) that answered **12.2 % at top
                  // 20**, and a vector built from the same three fields could not do better - there was no text about the
                  // behaviour anywhere in the index. Bounded, because a body is a page and the vector is one string.
                  ...bodyOf(fileLines, symbol.startLine, symbol.endLine),
                };

                const node = builder.addNode(
                  ctx.graph,
                  label,
                  symbol.name,
                  properties,
                  qualifiedName,
                );
                nodeIds[index] = node.id;
              }

              // **The edges are a second pass, because a declaration's container may be declared after it.** The
              // previous version kept a `currentClassNodeId` and attached every method to the last class it had seen,
              // which is the same answer only when a file declares one class and nothing after it: `app.use = …` and a
              // module-level object literal both inherited whichever class happened to come first. The container is
              // the declaration whose span contains this one, and `groupCaptures` has already computed it.
              //
              // **A method is filed with `HAS_METHOD` and everything else with `DEFINES`**, which is the distinction the
              // reachability pass reads: a class runs its members, a file does not run its functions.
              for (const [index, symbol] of symbols.entries()) {
                const owner = parents[index] as number;
                const ownerId = owner >= 0 ? (nodeIds[owner] as number) : fileNodeId;
                // **The holder decides the edge, not the held.** A method of a class is a member of it and runs when
                // the class runs; a method whose holder is a *file* is a construct the parser could not place, and
                // `HAS_METHOD` from a file says the file runs it — which is how two object-literal accessors became
                // reachable and stopped being reported, for a reason no reader could have found.
                const holder = ctx.graph.nodes.get(ownerId);
                // **An enum holds methods the same way a class does.** `TimeZoneId` declares `implements
                // InternalPrinter, InternalParser` and its implicit `values()` / `valueOf()` are members of it;
                // filing them with `DEFINES` made them the file's rather than the enum's, so an enum that runs did
                // not run them — `DateTimeFormatterBuilder.TimeZoneId.values` was a finding on
                // `JodaOrg/joda-time@v2.13.0`. `Enum` is the label the providers give an enum declaration.
                const heldByType =
                  holder !== undefined &&
                  (holder.label === 'Class' ||
                    holder.label === 'Struct' ||
                    holder.label === 'Interface' ||
                    holder.label === 'Enum');
                builder.addEdge(
                  ctx.graph,
                  ownerId,
                  nodeIds[index] as number,
                  heldByType && (symbol.kind === 'Method' || symbol.kind === 'Constructor')
                    ? EDGE_HAS_METHOD
                    : EDGE_DEFINES,
                  ctx.projectId,
                );
              }
            }
          }

          successCount++;
        } catch (err) {
          filesFailed++;
          if (failurePaths.length < MAX_FAILURE_PATHS) {
            failurePaths.push({
              filePath: file.filePath,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      ctx.phaseData.set('parse', {
        parsedFiles,
        taintExtraction,
        taintExtractedCount,
        // **The count and the paths**, because a count alone does not say which files to look at.
        regexFallbackFiles: regexFallbackFiles.length,
        regexFallbackPaths: regexFallbackFiles.slice(0, 20),
        filesFailed,
        failurePaths,
        filesUnsupported,
        unsupportedPaths,
      });

      return {
        phaseId: this.id,
        status: 'success',
        output: { filesParsed: successCount, filesFailed, filesUnsupported },
      };
    } catch (err) {
      return toPhaseFailure(err, this.id, this.logger, ctx?.rootPath);
    }
  }
}
