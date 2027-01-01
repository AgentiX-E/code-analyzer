// Repository-wide module reachability — every module a package compiles is reachable from an entry the manifest names
//
// Iterations 86–95 built this instrument one package at a time, and it only ever walked `@code-analyzer/analyzer`:
// `src/index.ts`, relative imports, one `UNREACHABLE` table. That walk found ten orphans and iteration 94 deleted
// them. It never saw `@code-analyzer/intelligence`, where the same shape had 1443 lines — and it could not have,
// because the entry it walked was `analyzer`'s.
//
// This suite walks **every** package. Two things it takes from the manifests rather than from a list in this file:
//
//   1. **What an entry is.** `src/index.ts` is a convention, not a declaration. `@code-analyzer/vscode` has no
//      `activate` export by design — VS Code finds the extension through `package.json`'s `main`, which points at
//      `dist/extension/extension.js`, whose source is `src/extension/extension.ts`. A walk that assumed the barrel
//      would report the extension's own entry point as dead. `@code-analyzer/web` is the same story told by
//      `index.html`. So the entries are `main`, `bin`, `exports` and the `index.html` script, mapped back to `src/`.
//   2. **What a module is used for.** A module nothing in the product reaches may still be reached by a test. That is
//      not the same thing as being reachable — it is the exact shape of the defect this file exists to measure, at
//      one remove. It is recorded, per package, in `TEST_ONLY`, and the lists are asserted exactly, so the only way
//      this file goes green is by **removing** an entry from them.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, normalize, join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const PACKAGES = join(ROOT, 'packages');

const posix = (path: string): string => path.split(sep).join('/');
const repoPath = (absolute: string): string => posix(relative(ROOT, absolute));

/** Every `.ts`/`.tsx` file under `root`, as absolute paths. */
function walkTypeScript(root: string): string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.[cm]?tsx?$/.test(entry.name)) found.push(path);
    }
  };
  if (existsSync(root)) walk(root);
  return found;
}

/**
 * The relative specifiers a module names, in every form the compiler resolves.
 *
 * `import('…')` counts: `phases/embed.ts` loads the API embedding backend that way, and a graph that ignored the form
 * would report a live backend as dead. A specifier built from a variable is not resolved by the compiler either.
 */
function specifiersOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const pattern = /(?:from\s*|import\s*\(\s*|import\s+|require\s*\(\s*)['"](\.[^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]!);
}

/** The file a relative specifier resolves to, when it resolves to a module this repository compiles. */
function resolveSpecifier(
  from: string,
  specifier: string,
  known: ReadonlySet<string>,
): string | null {
  // A `.mjs` specifier keeps its extension: only `.js` and `.jsx` are stripped, and a second `replace` that mapped
  // `.mjs` to itself described that by doing nothing.
  const withoutExtension = specifier.replace(/\.jsx?$/, '');
  for (const candidate of [
    `${withoutExtension}.ts`,
    `${withoutExtension}.tsx`,
    `${withoutExtension}/index.ts`,
    `${withoutExtension}/index.tsx`,
  ]) {
    const absolute = posix(normalize(join(dirname(from), candidate)));
    if (known.has(absolute)) return absolute;
  }
  return null;
}

/** Everything reachable from `starts` by following relative imports. */
function reachableFrom(starts: readonly string[], known: ReadonlySet<string>): Set<string> {
  const reached = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (reached.has(current)) continue;
    reached.add(current);
    if (!existsSync(current)) continue;
    for (const specifier of specifiersOf(current)) {
      const target = resolveSpecifier(current, specifier, known);
      if (target && !reached.has(target)) queue.push(target);
    }
  }
  return reached;
}

/**
 * The entry points a package's own manifest declares, mapped back to `src/`.
 *
 * `dist/extension/extension.js` is `src/extension/extension.ts` — the build keeps the layout and changes the
 * extension, so the mapping is a rewrite and not a guess. A `.d.ts` target declares types, not an entry.
 */
function declaredEntries(packageDir: string): string[] {
  const manifestPath = join(packageDir, 'package.json');
  if (!existsSync(manifestPath)) return [];
  // Typed with the three fields this reads, so a manifest key is a property rather than an index signature.
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    main?: unknown;
    bin?: unknown;
    exports?: unknown;
  };
  const targets: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === 'string') targets.push(value);
    else if (value && typeof value === 'object')
      for (const nested of Object.values(value)) collect(nested);
  };
  collect(manifest.main);
  collect(manifest.bin);
  collect(manifest.exports);

  const entries = new Set<string>();
  for (const target of targets) {
    if (target.endsWith('.d.ts')) continue;
    const relativeTarget = posix(target).replace(/^\.\//, '');
    if (!relativeTarget.startsWith('dist/')) continue;
    const source = join(
      packageDir,
      'src',
      `${relativeTarget.slice('dist/'.length).replace(/\.js$/, '.ts')}`,
    );
    if (existsSync(source)) entries.add(repoPath(source));
  }

  // **`index.html` is a manifest too.** `@code-analyzer/web` declares no `main`; Vite is pointed at the HTML, and the
  // HTML names the entry. Without this line the dashboard's own `main.tsx` reads as an orphan.
  const html = join(packageDir, 'index.html');
  if (existsSync(html)) {
    for (const match of readFileSync(html, 'utf8').matchAll(
      /src=["']\.?\/?([^"']+\.[cm]?tsx?)["']/g,
    )) {
      const source = join(packageDir, match[1]!);
      if (existsSync(source)) entries.add(repoPath(source));
    }
  }

  const barrel = join(packageDir, 'src', 'index.ts');
  if (existsSync(barrel)) entries.add(repoPath(barrel));
  return [...entries].sort();
}

/**
 * **Modules that only a test reaches, per package.**
 *
 * A list here is not permission — it is a measured statement that the module is not part of the product path, and the
 * assertion compares it item for item, so the list can only get shorter. Iteration 96 is where it was first measured;
 * the seventy entries below are the next iteration's subject, one decision each: a caller, an export from the
 * package's declared entry, or a deletion with the tests that describe it.
 *
 * The shape is worth naming, because it is the whole reason this instrument was widened. The `intelligence` package
 * compiles Leiden community detection, a taint engine, a PDG builder, a multi-signal search and a SCIP exporter, and
 * **not one of them is reachable from its declared entry**: each has two to five test files and no caller. Iteration
 * 94 deleted ten modules of exactly this shape in `analyzer` and called them dead. These fifty are not declared dead
 * here — they are declared *unmeasured as product*, which is the thing that has to change next.
 */
const TEST_ONLY: Readonly<Record<string, readonly string[]>> = {
  core: [
    'cache/lru-cache.ts',
    'crash-recovery/checkpoint-store.ts',
    'crash-recovery/quarantine.ts',
    'crash-recovery/recovery-manager.ts',
    'operations/metrics-exporter.ts',
    'security/assurance-case.ts',
    'security/audit-logger.ts',
    'security/secret-scanner.ts',
  ],
  infra: [
    'binary-detector.ts',
    'generated-detector.ts',
    'lsp-manager.ts',
    'resilience/health-check.ts',
    'resilience/retry.ts',
    'workers/crash-supervisor.ts',
  ],
  intelligence: [
    // **The L4 task set is data for an instrument, not part of the product API.** `scripts/agentic-tools.ts` and the
    // three suites beside it are the only callers: the router the model is compared against, the arithmetic that turns
    // its choices into a rate, and the hundred tasks themselves. Exporting either from the package entry would put a
    // benchmark's answer key on the public surface to satisfy a reachability walk - the same judgement `lca-*` was
    // recorded under.
    'benchmark/agentic/lexical-router.ts',
    'benchmark/agentic/permission-score.ts',
    'benchmark/agentic/permissions.ts',
    'benchmark/agentic/prompt.ts',
    'benchmark/agentic/score.ts',
    'benchmark/agentic/tasks.ts',
    'benchmark/benchmark-fixtures.ts',
    'benchmark/code-review-benchmark.ts',
    // **Named by the two artifacts it stamps and by nothing in the product.** A corpus digest exists so a benchmark
    // can say which version of a directory it measured; no runtime path needs it, and exporting it from the package
    // entry would add a benchmark concern to the public API to satisfy a reachability walk.
    'benchmark/corpus-digest.ts',
    'benchmark/lca-baseline.ts',
    'benchmark/lca-fallback.ts',
    'benchmark/lca-fusion.ts',
    'benchmark/lca-measure.ts',
    'benchmark/lca-merge.ts',
    'benchmark/lca-sample.ts',
    'benchmark/lca-supervisor.ts',
    'benchmark/llm-benchmark-runner.ts',
    'benchmark/real-ground-truth-scoring.ts',
    'benchmark/scientific-benchmark.ts',
    'cfg/control-dependence.ts',
    'cfg/pdg-builder.ts',
    'cfg/post-dominators.ts',
    'community/aggregation.ts',
    'community/leiden-detector.ts',
    'community/louvain.ts',
    'cross-repo/contract-validator.ts',
    'cross-repo/impact-graph.ts',
    'cross-repo/pr-review-bridge.ts',
    'cross-service/cross-project.ts',
    'cross-service/graphql-linking.ts',
    'cross-service/grpc-linking.ts',
    'cross-service/http-linking.ts',
    'cross-service/types.ts',
    'embeddings/embedding-cache.ts',
    'embeddings/embedding-worker.ts',
    'impact/risk-scored-changes.ts',
    'impact/unreachable-functions.ts',
    'lsp/ts-resolver.ts',
    'lsp/type-registry.ts',
    'lsp/type-rep.ts',
    'review/comment-reflection.ts',
    'review/comment-relocator.ts',
    'review/compiler-comments.ts',
    // **`review/grounding-judge.ts` is no longer here**, and its removal is the point of §133: it was listed as reached
    // only from tests, which is exactly what §132.5 reported - a device with four test callers and no product caller.
    // `review/grounding-gate.ts` imports it, the gate is exported from the package entry, and `review pr` calls the
    // gate, so the walk now reaches the judge the way a reader would.
    'review/lenses/synthesis-lens.ts',
    'review/llm-review-pipeline.ts',
    'review/session-manager.ts',
    'scip/scip-exporter.ts',
    'search/flow-search.ts',
    'search/multi-signal-search.ts',
    'security/cross-repo-taint.ts',
    'security/rule-families.ts',
    'security/taint-engine.ts',
    'security/taint-models.ts',
    'similarity/near-clone-detector.ts',
  ],
  mcp: ['daemon/daemon.ts'],
  server: ['webhook/pr-review-handler.ts', 'webhook/status-check.ts', 'webhook/webhook-handler.ts'],
  web: ['components/Toast.tsx'],
};

interface Measured {
  modules: string[];
  entries: string[];
  reachable: Set<string>;
  testOnly: string[];
  orphans: string[];
}

function measure(name: string): Measured {
  const packageDir = join(PACKAGES, name);
  const srcDir = join(packageDir, 'src');
  const known = new Set(walkTypeScript(PACKAGES));
  const modules = walkTypeScript(srcDir)
    .filter(
      (path) =>
        !path.endsWith('.d.ts') &&
        !/\.(test|spec)\.tsx?$/.test(path) &&
        !path.includes('__tests__/'),
    )
    .sort();

  const entries = declaredEntries(packageDir);
  const reachable = reachableFrom(
    entries.map((entry) => join(ROOT, entry)),
    known,
  );

  const testFiles = walkTypeScript(srcDir).filter(
    (file) => file.includes(`${sep}__tests__${sep}`) || /\.(test|spec)\.tsx?$/.test(file),
  );
  const fromTests = reachableFrom(testFiles, known);

  const testOnly: string[] = [];
  const orphans: string[] = [];
  for (const module of modules) {
    if (reachable.has(module)) continue;
    if (/(^|\/)(fixtures|__fixtures__)\//.test(module)) continue;
    if (fromTests.has(module)) testOnly.push(module);
    else orphans.push(module);
  }
  return {
    modules: modules.map(repoPath),
    entries,
    reachable: new Set([...reachable].map(repoPath)),
    testOnly: testOnly.map(repoPath),
    orphans: orphans.map(repoPath),
  };
}

/** A module path as the register writes it: relative to the package's `src/`. */
const withinPackage = (name: string, path: string): string =>
  path.slice(`packages/${name}/src/`.length);

const NAMES = readdirSync(PACKAGES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(PACKAGES, entry.name, 'src')))
  .map((entry) => entry.name)
  .sort();

const MEASURED = Object.fromEntries(NAMES.map((name) => [name, measure(name)]));

describe('every module a package compiles is reachable from an entry its manifest declares', () => {
  it('walks every package, and each one resolves at least one entry', () => {
    expect(NAMES.length).toBeGreaterThanOrEqual(10);
    for (const name of NAMES) {
      expect(MEASURED[name]!.entries.length, `${name} declares no entry`).toBeGreaterThan(0);
      expect(MEASURED[name]!.modules.length, `${name} compiles no modules`).toBeGreaterThan(0);
    }
  });

  /**
   * **The entry is a declaration, not a convention.** If a package's `main` stopped resolving to a source file, every
   * module behind it would read as an orphan, and the fix would look like deleting a subsystem. This asserts the
   * mapping once per package so that failure says what it is.
   */
  it('maps each declared entry back to a source file that exists', () => {
    const missing = NAMES.flatMap((name) =>
      MEASURED[name]!.entries.filter((entry) => !existsSync(join(ROOT, entry))),
    );
    expect(missing, 'declared entries with no source').toEqual([]);
  });

  /**
   * **No orphans.** A module nothing reaches — not the product, not a test — is a file with no consumer at all. The
   * ten that used to be listed here were deleted in iteration 94; the eleven a first cross-package run found were
   * barrels nothing imported and two startup files no manifest named, and iteration 96 gave each of them a caller, a
   * `bin` declaration, or a `git rm`.
   */
  it('no package has a module that neither the product nor a test reaches', () => {
    const orphans = NAMES.flatMap((name) => MEASURED[name]!.orphans);
    expect(orphans, 'modules with no consumer at all').toEqual([]);
  });

  /**
   * **The measurement, package by package.** These numbers are asserted so that the walk cannot quietly stop finding
   * files — a broken `walkTypeScript` would report zero orphans and pass every assertion above.
   */
  it('measures the same number of modules in each package as it did when the register was written', () => {
    const counts = Object.fromEntries(NAMES.map((name) => [name, MEASURED[name]!.modules.length]));
    expect(counts).toEqual({
      // **92 since iteration 121**, which added `languages/html-script-blocks.ts`: the scan that finds where an inline
      // `<script>` block starts and ends. It is a module rather than a pattern in `svelte.ts` because **the pattern was
      // wrong in three ways a real component produces** - a `>` inside a quoted attribute, an end tag carrying
      // attributes, and a tag whose name merely begins with `script` - and because the provider asked the same question
      // a second time with two `lastIndexOf` calls, which is the copy that would have kept the old rule. (91 was
      // iteration 120, which added `languages/doc-comments.ts`: the scanner that replaced the doc-comment pattern in
      // the PHP and TypeScript parsers.)
      // **93 since iteration 140**, which added `pipeline/persist-graph.ts`. Writing a pipeline result into a store is
      // arithmetic over a `PipelineResult` and an `InMemoryGraphStore`, and it lived in the MCP tool that needed it
      // first - which meant the CLI could only index a checkout by depending on the server package, and its image
      // carried a graph server and a transport to answer one question about one directory.
      // **95 since R-376**, which added `languages/grammar-module.ts`: the synchronous loader for a grammar package
      // whose entry is an ES module with top-level await (its prebuilt addon opened with `process.dlopen` and the
      // package's own node-types table), so `tree-sitter-c-sharp` moves to 0.25.1 without making the parse path
      // asynchronous.
      analyzer: 95,
      // **16 since §211 / R-205**, which added `commands/formal-annotate.ts`: the `formal annotate` CLI surface that
      // renders the R-203 delivery as GitHub Checks/PR annotations, the second runnable surface over the same bundle.
      // It is exported from the CLI entry because a command anyone can invoke is a product surface, not a test-only
      // name; the register records the decision. (15 was §210 / R-204, which added `commands/formal.ts`: the
      // `formal verify` CLI surface over the R-203 delivery bundle, the first surface a maintainer can actually run.
      // 14 was iteration 112, which added `commands/config.ts`; 13 was iteration 111, which added the three commands
      // five documents already called — `change-set.ts`, `pr-review.ts`, `standards-check.ts` — and their severity bridge.)
      // **17 since R-274**, which added `commands/coordinate-cross-repo.ts`: `review cross-repo` ingestion, workspace
      // topology derivation and notification delivery.
      // **18 since R-277**, which added `commands/architecture-explore.ts`: the `architecture explore` CLI surface
      // that compiles a deterministic five-level architecture explorer SPA from a cross-repo topology.
      // **20 since R-300**, which added `commands/formal-view.ts`: the `formal view` (project/theme/
      // audit/diff) and `formal from-chart` CLI surfaces over the R-299 projection layer.
      // **21 since R-302**, which added `commands/formal-discover.ts`: the `formal discover` CLI
      // surface over R-301 spec discovery with explicit candidate decisions.
      // **22 since R-308**, which added `commands/hitl.ts`: the standalone `hitl open/annotate/feedback`
      // terminal client over the shared HITL HTTP client and the deterministic regeneration request.
      // **23 since R-373**, which added `telemetry.ts`: the CLI's telemetry-from-env entry point, a module so the
      // off-by-default switch can be tested without booting a command.
      // **24 since R-393**, which added `commands/learn.ts`: the cited learning tour as text, JSON or a
      // self-contained HTML report, a module so the tour planner stays in `intelligence` and the CLI only renders.
      cli: 24,
      // **56 since R-370**, which added the eleven modules of `telemetry/`: the vendor-neutral port,
      // its attribute rules, Noop/Recording/Core implementations, the factory, env parsing, the semantic
      // convention constants and the structural OTEL bridge. They are modules because the port must be
      // testable without a host SDK and each rule (dimensions, caps, reserved prefixes) is enforced once.
      // **60 since R-372**, which added `context/host-context.ts` (the fail-open resolver and renderer the review
      // and ask surfaces share). 59 since R-371 added the three `context/` port modules: the `ContextProvider`/`FeedbackSink`
      // port types, their no-op defaults and the barrel that exports both. They are modules for the same
      // reason: the seam must be testable without a host store, and the engine imports the port only.
      // **61 since R-373**, which added `telemetry/prometheus.ts`: the optional Prometheus exposition sink behind
      // the server's opt-in `/metrics` route, a module so the exposition contract is testable without a server.
      // **62 since R-374**, which added `context/conformance.ts`: the probe suite a host runs against its own
      // `ContextProvider` / `FeedbackSink` outside this repository. A module because the contract a host adapter
      // is held to has to be checkable from the host's side, with no test-only import into core internals.
      core: 62,
      // **31 since iteration 177**, which added `cache/incremental-index-coordinator.ts`: the decision layer that makes
      // the three existing incremental engines reachable from the indexing lifecycle (capability #30). It is a module
      // rather than a branch inside the MCP tool because the decision is pure and must be testable without a pipeline —
      // and a rule copied into a second place is a rule that will diverge from the first.
      // **36 since R-270**, which added the five `memory/` modules: `storage.ts`, `sqlite-memory-storage.ts`,
      // `session-corpus.ts`, `cortex-link.ts`, `session-memory.ts` - the cross-session corpus, its `node:sqlite`
      // storage adapter, the local-linking hook and the recall layer, all exported from the package entry.
      // (30 since iteration 119 added `git/assert-git-argument.ts`: the check that a ref reaching git cannot be read
      // as an option. 29 was iteration 113.)
      // **37 since R-272**, which added `memory/precedent-store.ts`: the SQLite catalogue of learned review precedents.
      // **38 since R-275**, which added `memory/recall-comparison.ts`: the single rank/metric arithmetic shared by the
      // shipped comparator and the official recall-eval baseline, exported from the entry so it is reachable.
      infra: 38,
      // **159 since iteration 119**, which added `review/category-prior.ts`: **the measured acceptance of each category,
      // and the profile that emits the ones a corpus with an answer key accepted** - data with a provenance rather than
      // a weight in `actionability.ts`, because the table is a measurement and a measurement that lives inside a score
      // cannot be checked against the artifact it came from. (158 was iteration 113, which added `review/llm/cost.ts`:
      // the price table, the ledger and the ceiling are one module because they are one question - what did this run
      // spend - and **a ledger that lived beside the provider it accounts for would have been a second place to look
      // for a bill.** 157 was iteration 110, which added `review/llm/language-rules.ts`: the per-language checklist is
      // content rather than plumbing, and this register is what makes that a decision somebody took rather than a file
      // that appeared.)
      // **168 since iteration 127**, which added `review/agent/patch.ts`: the split of a patch into one chunk per file.
      // It is a module rather than a function inside the command because **the command's job is to resolve a change and
      // the patch is part of what it resolved** - and because the alternative to splitting git's own text is rendering a
      // second diff from line ranges, which is a renderer that has to agree with git's and cannot be proved to.
      //
      // **167 since iteration 126**, which added the five modules of `review/agent/`: `repository.ts` (the code a review
      // may read, with a byte budget), `grounding.ts` (the quote-to-line locator), `budget.ts` (what an agent may
      // spend), `tools.ts` (the five tools and the one dispatcher that owns every effect they can have) and
      // `review-agent.ts` (the loop). **Five modules rather than one because they fail independently** - a locator that
      // is wrong files findings at the wrong line, a repository that escapes its root reads `../../etc/passwd`, and a
      // budget that is a constant inside a loop is a bill with no ceiling - and each is tested against the thing it
      // guards rather than through a model call.
      //
      // **162 was iteration 123**, which added `review/llm/code-context.ts`: the block each hunk sits in, headed by
      // the coordinates a model cannot recover from the text. It is a module because the alternative was a private
      // method on the review engine, and **a window that can only be tested through a provider call is a window nobody
      // tests** - the 21 cases beside it need a file and a diff, not a model.
      //
      // **171 since iteration 132**, which added `search/paired-stats.ts`: the paired tests every comparison in this
      // repository needed and none had. `found@10` is a count per question, so its test is exact McNemar; MRR is a mean
      // of reciprocals, so its test is a seeded bootstrap over questions. **A separate module because it is arithmetic
      // about rank lists rather than about retrieval**, and because an analysis that lives inside the harness it
      // analyses is an analysis nobody can rerun on a published artifact.
      //
      // **170 since iteration 131**, which added `search/fusion-weight.ts` and `search/text-tokens.ts`. The first is
      // the weight the question chooses rather than the engine - two sweeps disagreed by five points in opposite
      // directions and a single constant had to be wrong for one of them - and the second is `tokenize` moved out of
      // `hybrid-search.ts` **so that the classifier and the index agree about what a word is without the two modules
      // importing each other**. A shared tokenizer reached through a cycle is a tokenizer with two definitions waiting
      // to happen.
      // **172 since iteration 133**, which added `cross-repo/search-scope.ts`. A selector compared to `node.projectId`
      // is the whole defect: `repoFilter: ['flask']` answered 0 of 469 questions inside the repository that held the
      // answer, while the same questions unscoped answered 454. The rules of what a selector *means* are a module
      // because they are arithmetic over identifiers, and the federated engine is not the only reader they will have.
      // **173 since iteration 138**, which added `search/fusion-rules.ts`. §39 measured five weights of one fusion rule
      // and retired both candidates for choosing among them; the mechanism itself was never a variable, so the four
      // mechanisms the retrieval literature carries are a module rather than a branch inside `fuseResults` - **a
      // candidate that a corpus has not scored cannot become the product's order**, and a candidate behind an `if` in
      // the engine is a candidate the product already runs.
      // **174 since iteration 140**, which added `search/engine-for-store.ts`. The engine was constructed once per
      // caller, so the CLI built one per command, the MCP context one per session and the GraphQL resolver one per
      // request - each recomputing field lengths over the whole store. A ranking is a property of the index, so the
      // engine is now obtained from the store rather than built beside it, and the module is where that sentence lives.
      // **179 since iteration 141**, which added the claim-adjudication pass in `review/adjudication/`. Five modules
      // rather than one, because the pass is four decisions and a coordinate system: which sentences are not claims
      // (`narration.ts`, a measurement table), what the second reader's answer may be (`verdict.ts`), what it is asked
      // (`prompt.ts`), how it is run and what a run counts (`adjudicator.ts`), and where the diff's added lines actually
      // are (`patch-lines.ts`). The last one is a module for the reason the other four are: `diff.ranges` counts the
      // *patch's* lines when the diff was built from a patch, and the engine has already lost a correct finding at file
      // line 900 to that confusion once.
      // **180 since iteration 142**, which added `review/idiom-rules.ts`: the six checks a maintainer writes in a review
      // comment that no semantic defect detector would ever emit - a commented-out block, a `float` literal in `float`
      // arithmetic, an `async` with no `await`, a loose comparison against a number. The corpus this repository scores
      // against is 82% these, and §47.2 measured the engine at zero on them. **A module rather than six branches in the
      // engine** because the rules are content with a quoted source for each one, and because a lane that can only be
      // exercised through a provider call is a lane whose every regression costs a run.
      // **183 since iteration 144**, which added `review/merge-reviewers.ts`: the one place two reviewers' comments become
      // one list. §56 prices the union at F1 0.2243 and the merged list at up to 0.2422 against the lanes' 0.2121, and
      // **a merge spelled out in the harness and again in the command would be two figures about two products**.
      // **184 since iteration 146**, which added `review/adjudication/falsifier.ts`: the gate that keeps by default and
      // removes a claim only when a line the diff added is quoted against it (§73). **A module rather than a fifth branch
      // of the adjudicator** for the reason §45 already paid for: the two devices have opposite contracts - one removes on
      // the reader's word, one only on a quote it can verify - and a file that held both would be a file where the
      // lenient branch and the strict one are one `if` apart.
      // **190 since iteration 148**, which added `review/index/lexemes.ts` and `review/index/symbols-langs.ts`: the
      // arithmetic five scanners share, and the five themselves. They are modules rather than branches of `symbols.ts`
      // because **a file is library input and the alternative was a 1 200-line scanner whose four languages were tested
      // against one another's fixtures** - §84 records the count that forced them: 81 % of the corpus's findings stood
      // in a file whose declarations the index could not name.
      // **191 since iteration 149**, which added `review/index/repo-index.ts`: the reference half of the index - which
      // file an import names, and which names cross. **A module rather than a function inside `symbols.ts`** because the
      // two answer different questions with different failure directions: a scanner that misses a declaration hides a
      // guard, and a resolver that invents an edge tells a review a change reaches a file it does not. §95.1 scores the
      // second against `ts.resolveModuleName` rather than against its own rules, which is only possible while the two are
      // separate modules with separate tests. **192 since §97**, which added `imports-langs.ts`: five more languages'
      // import syntax, in a module of its own because it is judged by a second implementation (`scripts/import-oracle.ts`)
      // and a judge and its subject have to be separable files. **193 since §100**, which added
      // `review/index/cross-file.ts`: the reach a prompt carries. A module rather than a function in `repo-index.ts`
      // because the two answer different questions - the index answers *which file*, this one answers *what a sentence
      // can say about it* - and because the rendering is the part a token budget is set against, which is a testable
      // claim only while it is separable from the graph. **194 since §101**, which added `review/index/repo-files.ts`:
      // the reader that turns a checkout into the pairs `buildRepoIndex` takes. It is a module rather than a loop in the
      // report script because **what a walk refuses to read is a decision the product and the measurement must share** -
      // a report that skips `node_modules` while the product does not is two corpora, and the difference would be exactly
      // the files one of them forgot.
      // **195 since §130**, which added `review/llm/review-defaults.generated.ts`: the module the engine compiles from
      // `packages/intelligence/config/review-defaults.json`. It is a generated file and it is still a module because
      // **the alternative was two literals** - `DEFAULT_PULL_REQUEST_BUDGET` in the engine and `DEFAULT_PR_BUDGET` in the
      // harness, compared by a regular expression that would have accepted `= compute();` - and a rendered module is the
      // only shape that `tsc` inlines without pointing at a JSON file the build never copies. The guard test in
      // `tests/unit/scripts/the-configuration-the-product-ships-is-the-one-a-promotion-wrote.test.ts` re-renders it and
      // fails when the two disagree, so the file is generated and asserted rather than generated and trusted.
      // **196 since §133**, which added `review/grounding-gate.ts`: the rule that decides whether the grounding checks
      // may delete anything. It is a module rather than a conditional inside `review pr` because **the same decision has
      // to be read by the command, by the harness and by the report** - a gate applied in one and recorded in another is
      // the §130 defect, a score computed from a filter the product did not run - and because the refusal
      // (`withheld: no-readable-arm`) is a state a test can construct without a git checkout.
      // **197 since §148**, which added `review/evidence.ts`: the anchor a comment carries - the lines, the revision
      // and the name of the rule that resolved them - plus the marker that keeps a derived quotation out of the
      // scoring term that is supposed to measure the reviewer. (196 was §130.)
      // **198 since iteration 162**, which added `review/symbol-crosscheck.ts`: the two-sided verifier §167 registers. It
      // is a module rather than a paragraph in the harness because it may only edit - one comment in, one out, same anchor -
      // and that invariant is a property of a type rather than of a file that promises it.
      // **201 since §187 / R-181b**, which added `review/multi-round-review-session.ts`: the orchestration seam that
      // folds the tracker's per-round classifications into session-level state (openNow / forgotten / reReportRisks),
      // making capability #66 reachable from the package entry rather than an orphaned decision layer. It is a module
      // rather than a function in the tracker because a fold that carries state across rounds fails independently of
      // the classification it folds — and a capability only a unit test can name is one the product never had.
      // **200 since §186 / R-181**, which added `review/cross-turn-state-tracker.ts`: the pure decision layer for
      // MCR-Bench's defect state machine (introduced/carry-forward/suppress, plus cross-round forgetting). It is
      // exported from the package entry, not reached only by a test, because it is a product capability a future
      // multi-round session will call — and a capability only a test can name is one the product never had.
      // (199 was §183 / R-180, `review/synthesize-reviews.ts`.)
      // **202 since §193 / R-187**, which added `cross-service/http-taint.ts`: the pure join from a single-service
      // taint finding across an HTTP hop into another service (register #33). It is exported from the package entry
      // because it is a product capability a caller in the MCP layer will reach, not a module only a test can name.
      // The engine's `TaintFinding` stays test-only: the join declares a structural input subset instead of importing
      // the engine's types, so exporting the join does not widen the reachable surface to a benchmark instrument.
      // **203 since §204 / R-198**, which added `formal/cross-check.ts`: the pure decision layer that reconciles two
      // independent reachability engines rule by rule before a state-machine verdict is trusted (register #39, the
      // last `NONE`, now `DONE`). It is exported from the package entry because it is a product capability a caller
      // can offer, not a module only a unit test can name — the same reachability discipline as the tracker and the
      // taint join. Source extraction stays open; this module is the signed core.
      // **204 since §206 / R-200**, which added `formal/fsm-extract.ts`: the F2 minimum slice that extracts a
      // state machine from a real TypeScript switch reducer and re-reads the source at every counterexample hop
      // before a finding is spoken (the false-positive oracle §204 deferred). It is exported from the package entry
      // because it is a product capability a caller can offer, not a module only a test can name — the same
      // reachability discipline as the cross-check core it wires to.
      // **205 since §207 / R-201**, which added `formal/sarif.ts`: the M3 delivery slice that turns a grounded
      // finding into a SARIF 2.1.0 log with a stable fsmTrace/v1 fingerprint (the reporting surface §206 deferred).
      // It is exported from the package entry because code scanning and check runs are product surfaces a caller
      // reaches, not a module only a unit test can name; a non-finding verdict yields zero results.
      // **206 since §208 / R-202**, which added `formal/report.ts`: the three §5.2.9 report/test-generation
      // renderers (reader report, Mermaid chart, Vitest replay) over one already-gated verdict. It is exported
      // because a maintainer reading, seeing and re-running a finding is a product surface, not a test-only name.
      // **207 since §209 / R-203**, which added `formal/deliver.ts`: the single public entry that composes the
      // already-gated verdict into all four §5.2.9 artefacts from ONE source, so a chart cannot be paired with a
      // drifted IR and a suppressed verdict speaks no defect in any artefact. It is exported because every future
      // surface (MCP/CLI/PR/Web) reaches the formal capability through this bundle, not a test-only name.
      // **208 since §211 / R-205**, which added `formal/annotation.ts`: the pure renderer that turns one grounded
      // delivery into GitHub Checks annotations and Actions workflow commands, the PR surface `formal annotate`
      // calls. It is exported because a finding a reviewer sees inline on the diff is a product surface, not a
      // test-only name; a non-finding verdict yields zero annotations in both formats.
      // **209 since §212 / R-206**, which added `formal/java-fsm-extract.ts`: the second extraction
      // class, a Java enum/switch reducer read into the SAME language-neutral replay oracle the TS
      // reader uses. It is exported because a Java finding on a PR is a product surface a caller
      // reaches through the package entry — only the reader differs, the trust never does.
      // **210 since R-207**: the THIRD extraction class (`python-fsm-extract.ts`) — a Python
      // match/case reducer read into that same oracle, with an optional multi-line `guard` on the
      // anchor so the separate `case` label is re-read too. A Python finding on a PR is a product
      // surface reached through the package entry; extraction differs, trust does not.
      // **211 since R-208**: the FOURTH extraction class (`groovy-fsm-extract.ts`) — a Groovy
      // switch reducer with double-quoted string labels on a separate line, read into that same
      // oracle and reusing the R-207 `guard` unchanged (a second language proving the guard is
      // language-neutral). A Groovy finding on a PR is a product surface reached through the
      // package entry; only the reader differs, trust does not.
      // **212 since R-209**: the FIFTH extraction class (`kotlin-fsm-extract.ts`) — a Kotlin `when`
      // reducer whose branches are ARROW clauses (`PayState.IDLE ->`) with no `case` keyword, read
      // into that same oracle and reusing the R-207 `guard` unchanged (a third language proving the
      // guard is a "separate label line" primitive, not a `case …:` spelling). A Kotlin finding on a
      // PR is a product surface reached through the package entry; only the reader differs, trust
      // never does.
      // **213 since R-210**: the SIXTH extraction class (`swift-fsm-extract.ts`) — a Swift `switch`
      // reducer whose labels are dot-prefixed lowerCamelCase cases (`case .idle:` / `state = .paying`),
      // read into that same oracle and reusing the R-207 `guard` unchanged (a FOURTH language proving
      // the guard is label-spelling-neutral, and the first with lowercase state names — proving the
      // R-200 oracle never assumed an uppercase alphabet). A Swift finding on a PR is a product
      // surface reached through the package entry; only the reader differs, trust never does.
      // **214 since R-211**: the SEVENTH extraction class (`javascript-fsm-extract.ts`) — a JavaScript
      // `switch` reducer whose labels are quoted strings on a separate line with a terminating
      // semicolon on the assignment (`case 'idle':` / `state = 'paying';`), read into that same oracle
      // and reusing the R-207 `guard` unchanged (a FIFTH language proving the guard is neutral to
      // quote style, and the first with a required statement terminator). A JavaScript finding on a
      // PR is a product surface reached through the package entry; only the reader differs, trust
      // never does.
      // **215 since R-212**: the EIGHTH extraction class (`arkts-fsm-extract.ts`) — an ArkTS / ArkUI
      // `switch` reducer whose machine variable is an `@State`-decorated field of an arbitrary name
      // (`@State currentState: PayState = ...`), inferred from the decorator rather than hardcoded as
      // `state`, read into that same oracle and reusing the R-207 `guard` unchanged (a SIXTH language
      // proving the guard is independent of the machine variable's NAME — the field never enters the
      // FSM state set — and of dot placement, qualifier-first here versus shorthand-first in Swift).
      // An ArkTS finding on a PR is a product surface reached through the package entry; only the
      // reader differs, trust never does.
      // **216 since R-215**: the FIFTH delivery surface (`formal/web-view.ts`) — a self-contained, clickable
      // HTML view of the same already-gated FormalDelivery. It is a module rather than a string in report.ts
      // because it is a pure renderer over the gated verdict, reachable from the package entry, with its own
      // 100% four-dimension coverage and a Runner gate. It adds no extraction class, scoring or model.
      // **217 since R-216**: `formal/liveness.ts` — the complementary liveness verdict over the same
      // extracted machine. It asks whether every reachable state can reach a caller-declared terminal,
      // reports the sink SCC of the deadlock region, and grounds the counterexample with the SAME R-200
      // replay oracle. A module rather than a function in fsm-extract.ts because it is a distinct decision
      // (liveness, not safety) with its own 100% four-dimension coverage, E2E story and Runner gate.
      // **218 since R-235**: `review/llm/fold-same-site.ts` - the fold that reports every concern the cap kept at a
      // site as one comment. A module rather than a branch inside `deduplicateAcrossLanes` because the text it composes
      // is the only part of the device a judge ever reads, so it has to be testable without a provider, a diff or a
      // merge; and because the engine's own merge is already the longest function in the file.
      // **222 since R-268**, which added the diff-context compressor (`context-economy/diff-context.ts`) that wires
      // the context-economy layer into the review prompt path behind a switch. R-267 had added the other three
      // modules of `context-economy/`: the byte-level projection (`projection.ts`), its eight frozen invariants
      // (`invariants.ts`) and the barrel that exports them. Every projection module is a pure function over strings
      // and a compressor, so it is testable without a provider, a diff or a network; the corpus and the CLI beside it
      // in `scripts/` remain the versioned proof.
      // **225 since R-273**, which added `review/cross-repo-change-set.ts`: cross-repository blast radius and
      // change-set conflicts (224 was R-272).
      // **226 since R-274**, which added `review/cross-repo-coordination-ingest.ts`: GitHub pull-request reading,
      // change conversion and idempotent notification delivery.
      // **227 since R-277**, which added `architecture/architecture-explorer.ts`: the deterministic five-level
      // explorer model, second validation pass, semantic view builder, layout and self-contained SPA renderer.
      // **230 since R-279**, which added `architecture/architecture-differential.ts` (the independent checkout scanner and
      // conflict queue); before that **229 since R-278**, which added `architecture/evidence-locator.ts` (commit/line/content-hash locators and
      // re-open verification) and `architecture/architecture-drift.ts` (added/removed/moved drift compiler).
      // **231 since R-281**, which added `architecture/architecture-recovery.ts`: physical-boundary gold, deterministic
      // label-propagation recovery, MoJoFM and Boundary-F1 with a bootstrap interval.
      // **234 since R-285**, which added `architecture/architecture-drift-score.ts`: paired-commit DriftF1 scoring
      // against independent tree-diff gold facts (the recovery metric suite extended the existing module in R-282/284).
      // **235 since R-286**, which added `architecture/architecture-lifecycle.ts`: repository file inventory and
      // lifecycle-aware drift classification.
      // **236 since R-287**, which added `architecture/service-graph-recovery.ts`: deterministic service-level
      // dependency recovery from deployment manifest bindings and source literals.
      // **237 since R-288**, which added `review/reviewbench.ts`: the ReviewBench contract — fail-closed corpus and
      // golden parsers, submission validation and deterministic corpus summaries.
      // **241 since R-315**, which added the published host adapter contract as four modules under `host-contract/`:
      // `contract.ts` (shapes, detection handshake, decision map, canonical JSON), `provider.ts` (the engine and
      // reference providers), `schema.ts` (JSON Schema plus its dependency-free validator) and the `index.ts` export
      // barrel that `packages/intelligence/src/index.ts` re-exports.
      // **242 since R-316**, which added `review/agent/call-graph.ts`: bounded, deterministic caller and callee
      // lookups that mask comments and strings while keeping template interpolation code visible, and report the
      // file/character/hit ceiling that stopped a scan.
      // **243 since R-328**, which added `review/agent/fold-file.ts`: the per-file fold - one comment carrying every
      // concern a file's findings filed, anchor first - priced against the Martian all-173 floor (§374).
      // **244 since R-330**, which added `review/complement-lane.ts`: the at-line complement rails and prompt - one
      // extra call per commented file asking for a different concrete issue within three lines of a posted comment,
      // dropping duplicates and capping what one file can add (§379).
      // **246 since R-333**, which added `architecture/spring-workspace.ts` and `architecture/spring-service-recovery.ts`:
      // the Spring/JVM alias protocol, workspace/config/scanner layer and deterministic recovery exported from the
      // package entry (§383).
      // **247 since R-340**, which added `review/agent/discovery.ts`: the discovery prompt - one further call per pull
      // request after the reading rounds, shown the comments already filed and the clipped diffs, offered only
      // `file_comment` / `task_done` and capped at two new claims (§397).
      // **248 since R-373**, which added `review/llm/validation.ts`: the one refusal classifier/recorder the parse
      // sites outside the lane engine share.
      // **258 since R-393**, which added the teaching layer (`learn/tour.ts`, `lesson.ts`, `concepts.ts`, `prose.ts`,
      // `paths.ts`, `diagram.ts`) and the drawing pipeline (`diagram/spec.ts`, `layout.ts`, `motion.ts`, `svg.ts`):
      // ten modules because each contract — planner, lesson, concepts, prose verifier, spec, layout, motion, renderer
      // — has to be testable without a store, a browser or a model.
      // **259 since R-394**, which added `diagram/viewer.ts`: the interactive viewer fragment, its embedded payload
      // and its one inline script, so the controls are asserted in unit tests and the browser gate reads one module.
      // **261 since R-395**, which added `diagram/panorama.ts` (the five-stage walkthrough — same nodes, same ids,
      // camera tween, autoplay and stage deep link) and `diagram/architecture.ts` (the explorer scope view compiled
      // into the shared `DiagramSpec`): two modules because the walkthrough and the explorer bridge each have their
      // own contract and neither may drag the other's browser concerns into a unit test.
      // **263 since R-396**, which added `learn/language-profiles.ts` (the compact token profiles for the twenty-two
      // languages without hand-authored cards, compiled by one generator) and `learn/glossary.ts` (the project
      // glossary ranked from graph relations): each has its own contract and is tested without a store or a browser.
      intelligence: 263,
      // **41 since R-214**, which added `tools/formal-verify.ts`: the 52nd MCP tool, the agent-facing surface for the
      // grounded formal verdict. It is a module rather than a handler inside index.ts because it wraps the single
      // `deliverFormalVerdict` gate and must be unit-tested on its own — the surface an agent calls is the one place a
      // gate refusal could be promoted into a finding by a sloppy mapper. (40 was §188 / R-182's evidence-graph renderer.)
      // **42 since R-223**, which added `tools/architecture-view.ts`: the package-view projector, its second validation
      // pass and its section renderer. A module rather than helpers inside the evidence report because the projector and
      // the validator are pure decisions over `GraphNode`/`GraphEdge` that must be tested without a store, and because
      // the same model is what a later evidence/scope gate will read. (41 since R-214's `tools/formal-verify.ts`.)
      // **43 since R-270**, which added `tools/session-memory.ts`: the 53rd tool, the record/recall surface over the
      // session corpus.
      // **45 since R-280**, which added `tools/architecture-explorer.ts`: the read-only `explore_architecture` tool
      // over the same compiler, validator, view and renderer the CLI uses.
      // **44 since R-272**, which added `tools/pr-coordination.ts`: the `coordinate_prs` and `review_precedent`
      // handlers.
      // **47 since R-306**, which added `tools/hitl-bridge.ts` and `tools/hitl-review.ts`: the agent-facing
      // `review_task_open` / `review_task_annotate` / `review_task_feedback` tools over the HITL server routes.
      // **48 since R-393**, which added `tools/learn.ts`: the three teaching tools (`learn_tour`, `explain_node`,
      // `code_lesson`) over the shared planner, lesson and diagram modules.
      mcp: 48,
      // **25 since R-287**, which added `routes/architecture.ts`: the dashboard HTTP surface over the shared explorer
      // compiler, mounted beside the graph routes and refusing malformed topology with a named 400.
      // **30 since R-297**, which added the HITL review hub, review model, service, route table and contract types.
      // **31 since R-298**, which added `hitl/policy.ts`: RBAC permission checks and principal-bound identities.
      // **32 since R-305**, which added `proxy/auth-proxy.ts`: the same-origin key-injecting proxy that
      // serves the built review bundle and its authenticated SSE stream.
      // **33 since R-374**, which added `routes/telemetry.ts`: `GET {prefix}/telemetry/snapshot`, the read-back the
      // web Telemetry tab draws. A module so the response shape, the `?limit=` clamp and the `recording: false`
      // payload are testable without booting a server.
      // **34 since R-375**, which added `routes/benchmarks.ts`: `GET {prefix}/benchmarks/dead-code`, the read-only
      // normalised view of the published dead-code record the Dead Code panel draws beside the live scan. A module
      // so the four unavailable states and the row normalisation are testable without a server.
      server: 34,
      // **11 since iteration 121**, which added `utils/type-text.ts`: the depth-counted removal of type arguments and
      // the simple name that follows it. It is a module rather than a private function because **five readers across
      // three packages carried the same one-line `replace` that leaves `Map>` for `Map<String, List<Integer>>`**, and a
      // correctness rule copied that many times is a rule whose copies disagree. (10 was iteration 118.)
      // **12 since iteration 134**, which added `utils/concurrency.ts`. A bounded queue is a module rather than a loop
      // inside the harness because the recursion it replaces was the reason a wider ladder was unaffordable, and the
      // property that makes it safe - results in input order - is the property a second caller will need too.
      // **14 since R-273**, which added `types/cross-repo-coordination.ts` (13 was R-272).
      // **15 since R-308**, which added `http/hitl-bridge.ts`: the one HITL task-model HTTP client,
      // shared by the MCP review tools and the standalone CLI `hitl` command.
      // **16 since R-309**, which added `http/rate-limit.ts`: the shared `Retry-After` parser, bounded
      // exponential backoff with downward jitter, and request pacer used by the LLM transport and the
      // embedding client. (15 was R-308.)
      // **18 since R-370**, which added `types/telemetry.ts` and `types/pipeline-hooks.ts`: the port
      // and observer contracts both `core` (plugin interface) and `analyzer` (orchestrator) name, in the
      // shared layer because `core` may not import `analyzer`.
      // **19 since R-393**, which added `types/learn.ts`: the tour, lesson and concept-card contracts shared by the
      // planner, the CLI, the MCP tools and the web panel.
      shared: 19,
      vscode: 16,
      // **24 since R-300**, which added `backends/process.ts`: the process-level external checker
      // adapter speaking `code-analyzer/backend-protocol/1` with timeout/refusal mapping. (23 was
      // R-299, which added the verification obligation runtime: VIR bus, in-repo formal adapter,
      // trust/ledger/four-label/claim/receipt evidence gates, cache/provision/maintain helpers and
      // projection-only view modules, all exported from the `@code-analyzer/verify` entry.)
      // **26 since R-302**, which added `provision/manifest.ts`: SHA-256-pinned backend manifest
      // parsing, verification and integrity-gated registry registration.
      // **27 since R-304**, which added `cache/verdict-cache.ts`: the `code-analyzer/verify-cache/1`
      // file format, exact-key lookup and immutable store behind `formal verify --cache`.
      // **29 since R-307**, which added `backends/cbmc.ts`: the real CBMC external model-checker
      // adapter with a deterministic C harness and grounded trace interpretation, and
      // `provision/release.ts`: release-pinned asset/executable verification and gated registration.
      // **32 since R-324**, which added the three issue #102 evidence-contract modules:
      // `evidence/metrics.ts` (pure retrieval/set metrics), `evidence/probes.ts` (versioned probe
      // schema, threshold table, canonical evidence report) and `evidence/decision-trace.ts`
      // (digest-bearing decision trace and boundary-matrix runner), all exported from the entry.
      verify: 32,
      // **19 since R-287**, which added `components/ArchitecturePanel.tsx`: the seventh dashboard tab that posts a
      // topology to the server route and embeds the compiled page in a sandboxed frame.
      // **21 since R-297**, which added `api/hitl.ts` and `components/HitlReviewPanel.tsx`: the HITL Review tab.
      // **22 since R-351**, which added `components/ToolWorkbench.tsx`: the Tools tab running any MCP tool from the
      // browser with its JSON arguments, pretty reply and run history.
      // **23 since R-352**, which added `components/AskPanel.tsx`: the Ask tab putting a natural-language question to
      // `ask_codebase` and drawing the prose, citations, evidence blocks and file ranking it returns.
      // **28 since R-361 / §430**, which added the Overview landing: `tabs.ts` (the tab list and its labels, so App
      // and the landing read one order), `overview.ts` (the six capability lanes, pipeline stages, quick actions and
      // the pure formatters) and `components/OverviewPanel.tsx` (the first screen itself). Three modules because the
      // content is data and helpers the panel and the suite both read rather than literals inside JSX.
      // **31 since R-363 / §432**, which added `api/tool-call.ts` (shared call-json and error-sentence helpers),
      // `api/pr-review.ts` (the graph-backed review wrapper) and `api/cross-repo.ts` (the real cross-repo tools the
      // Cross-Repo and Repo Groups tabs read).
      // **33 since R-374**, which added `api/telemetry.ts` (the snapshot client and its shape guard) and
      // `components/TelemetryPanel.tsx` (the Telemetry tab: host-dimension chips, trace-grouped runs, aggregated
      // metric rows, name/attribute filters). Two modules because the pure formatters the suite asserts on are the
      // content of the panel rather than helpers inside its JSX.
      // **34 since R-375**, which added `api/benchmarks.ts`: the published dead-code record client and its shape
      // guard, shared by the Dead Code panel's record section and asserted directly in the web suite.
      // **38 since R-377**, which added `routing.ts` (the address bar as a view: a hash parses to a tab and, on Ask,
      // a question; a route formats back; a tab names the browser title) on top of R-376's `commands.ts`,
      // `sample-questions.ts` and `components/CommandPalette.tsx`.
      // **39 since R-383 / §451**, which added `hooks/useProjectList.ts`: the reader behind the Overview's Indexed
      // repositories section, a module so `list_projects`'s fetch / error / refetch shape is testable without rendering
      // the panel.
      // **41 since R-393**, which added `components/LearnPanel.tsx` (the Learn tab: persona, step card, quiz,
      // citation chips, step-by-step diagram, deep link) and `components/Onboarding.tsx` (the three-slide first-visit
      // overlay with `localStorage` persistence and `?onboard=force|off`). Two modules because the panel and the
      // overlay fail independently and each has its own suite.
      web: 41,
    });
  });

  /**
   * **What only a test reaches, exactly.** Not "at most": a module that stops having a test caller has become an
   * orphan and must fail above, and a module that gains a product caller must leave this list. Both directions are
   * edits to this file, which is the moment someone decides.
   */
  it('the modules only a test reaches are exactly the ones named here', () => {
    const measured = Object.fromEntries(
      NAMES.filter((name) => MEASURED[name]!.testOnly.length > 0).map((name) => [
        name,
        MEASURED[name]!.testOnly.map((path) => withinPackage(name, path)),
      ]),
    );
    expect(measured).toEqual(TEST_ONLY as Record<string, readonly string[]>);
  });

  it('the register total is the measurement', () => {
    // **Seventy was the number until iteration 97 moved the Leiden algorithm and its PRNG from `intelligence` to
    // `core`.** They left this register by becoming reachable — `analyzer`'s communities phase calls `leiden`, and
    // `core`'s entry exports it — which is the only way an entry should ever leave.
    // **Sixty-nine since iteration 100 added `benchmark/corpus-digest.ts`** — the digest a benchmark artifact uses to
    // name the corpus version it measured. It is a measurement concern with no runtime caller, which is what this
    // register is for; the number moves when a module of that kind is added, and that is the point of asserting it.
    // **Seventy-two since iteration 104 added the three modules of the L4 instrument** - the task set, the arithmetic
    // and the lexical null. Same judgement as the digest: measurement code with no runtime caller, recorded rather than
    // exported.
    // **Seventy-four since §133**, and this is the first time the number has moved *down* by a module that was not
    // moved to another package: `review/grounding-judge.ts` left because `review/grounding-gate.ts` now reaches it from
    // `review pr`. **A register that can only grow is a register of things nobody wired**, so the direction of this
    // change is the claim - the judge was the §130 shape in miniature, four test callers and no product caller.
    // **Seventy-three since R-298**, when `security/rbac.ts` left the same way: `HitlPolicy` evaluates HITL
    // permissions through the exported `RBACEngine`, so the engine now has a product caller.
    const total = Object.values(TEST_ONLY).reduce((sum, modules) => sum + modules.length, 0);
    expect(total).toBe(73);
  });

  it('nothing is listed as test-only while the product reaches it', () => {
    const stale = Object.entries(TEST_ONLY).flatMap(([name, modules]) =>
      modules
        .filter((module) => MEASURED[name]!.reachable.has(`packages/${name}/src/${module}`))
        .map((module) => `${name}:${module}`),
    );
    expect(stale, 'modules listed as test-only that an entry reaches').toEqual([]);
  });
});
