import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

const packagesDir = resolve(__dirname, 'packages');

/**
 * The CPUs this process may actually use, which is **not** the number the machine reports.
 *
 * **A container says one thing and enforces another.** `os.cpus()` counts the host's cores and a cgroup quota caps the
 * CPU time the group gets, so a runner that reports 32 cores and enforces four makes vitest start 31 workers that all
 * wait on the same four - and every timing in the suite is then measured against a machine it does not have. Measured
 * here: 555 test files, a reported 32 cores and a `cpu.max` of `400000 100000`. Three suites timed out on three
 * consecutive runs - the MCP registry's import, the server's listen, and a 500-file Java scan that takes 4.6 s alone -
 * and the failures moved around, which is what oversubscription looks like from the inside.
 *
 * **The quota is read and the workers are capped to it**, so a container runs the suite it can afford rather than the
 * one its host advertises. On a machine with no quota this answers the same number `os.cpus()` would.
 */
function usableCpus(): number {
  const quotaOf = (quota: string, period: string): number | undefined => {
    if (quota === 'max') return undefined;
    const ratio = Number(quota) / Number(period);
    return Number.isFinite(ratio) && ratio > 0 ? Math.ceil(ratio) : undefined;
  };
  const fromV2 = (): number | undefined => {
    try {
      const [quota, period] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
      return quota === undefined || period === undefined ? undefined : quotaOf(quota, period);
    } catch {
      return undefined;
    }
  };
  const fromV1 = (): number | undefined => {
    try {
      const quota = readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8').trim();
      const period = readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8').trim();
      return quotaOf(quota, period);
    } catch {
      return undefined;
    }
  };
  const quoted = fromV2() ?? fromV1();
  if (quoted === undefined) return Math.max(1, availableParallelism());
  return Math.max(1, Math.min(quoted, availableParallelism()));
}

export default defineConfig({
  resolve: {
    alias: {
      '@code-analyzer/shared': resolve(packagesDir, 'shared/src'),
      '@code-analyzer/core': resolve(packagesDir, 'core/src'),
      '@code-analyzer/infra': resolve(packagesDir, 'infra/src'),
      '@code-analyzer/analyzer': resolve(packagesDir, 'analyzer/src'),
      '@code-analyzer/intelligence': resolve(packagesDir, 'intelligence/src'),
      '@code-analyzer/mcp': resolve(packagesDir, 'mcp/src'),
      '@code-analyzer/server': resolve(packagesDir, 'server/src'),
      '@code-analyzer/cli': resolve(packagesDir, 'cli/src'),
      '@code-analyzer/verify': resolve(packagesDir, 'verify/src'),
      '@code-analyzer/integration': resolve(packagesDir, 'integration/src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    // Multi-process fork pool. Each test file runs in its own worker, so
    // memory is released between files. A single shared worker (singleFork)
    // was tried to dodge a vitest 3-era native-addon fork-safety crash, but
    // it OOMs at ~6GB once the 12k-test suite + tree-sitter/better-sqlite3
    // addons accumulate in one process. tree-sitter's C bindings are
    // fork-safe on vitest 4 + Node 22, so the default pool is correct.
    pool: 'forks',
    // **As many workers as the quota allows, and no more**, because a worker that cannot be scheduled turns every
    // timing in the suite into a measurement of the queue.
    maxWorkers: usableCpus(),
    testTimeout: 90_000,
    hookTimeout: 60_000,
    include: [
      'packages/*/src/**/*.test.ts',
      'tests/unit/**/*.test.ts',
      'tests/integration/**/*.test.ts',
      'tests/e2e/**/*.test.ts',
      'tests/property/**/*.test.ts',
      'tests/benchmarks/ca-bench/__tests__/*.test.ts',
      'tests/benchmarks/real-world/__tests__/*.test.ts',
      'tests/benchmarks/performance/*.test.ts',
    ],
    exclude: [
      'packages/web/**',
      'packages/vscode/**',
      '**/benchmarks/ca-bench/suites/**',
      '**/benchmarks/ca-bench/fixtures/**',
      '**/benchmarks/search-benchmark.test.ts',
      // Scale stress generates and parses ~9.3K synthetic files across four
      // tiers to probe O(n²) cliffs and superlinear memory growth. It is a
      // dedicated stress benchmark (run standalone via its file path), not a
      // unit test — under the default unit-test pool it OOMs a single worker
      // and its heap-delta assertions are GC-timing sensitive.
      'tests/benchmarks/real-world/__tests__/scale-stress.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: [
        'packages/shared/src/**/*.ts',
        'packages/core/src/**/*.ts',
        'packages/infra/src/**/*.ts',
        'packages/analyzer/src/**/*.ts',
        'packages/intelligence/src/**/*.ts',
        'packages/mcp/src/**/*.ts',
        'packages/server/src/**/*.ts',
        'packages/cli/src/**/*.ts',
        'packages/verify/src/**/*.ts',
      ],
      // Honest exclusion set — only genuinely non-functional files.
      // Every production source file is counted toward coverage.
      //
      // There is deliberately NO `**/types.ts` entry. That pattern is a claim
      // about a file's contents rather than a licence to skip a filename, and
      // nothing enforces it: it was matching
      // `intelligence/src/cross-service/types.ts`, which carries `ServiceEdgeType`
      // and ~400 lines of library-detection tables reached by five production
      // modules. Coverage had been silently ignoring that file.
      //
      // The three remaining pure-type `types.ts` files are simply counted. A file
      // with no executable statements reports 0/0, which the summary renders as
      // 100%, so counting one costs nothing and cannot hide anything — whereas a
      // pattern that matches by name can, and did. Adding a per-file exclusion
      // here would reintroduce exactly the review problem: a reviewer cannot tell
      // from a path whether the file still holds only declarations.
      exclude: [
        '**/*.test.ts',
        '**/*.spec.ts',
        // **Test support is test code.** `packages/analyzer/src/__tests__/support/` holds the fixture table and the
        // per-row assertions the capability-matrix suite reads; no product path imports it, and a coverage percentage
        // over it measures the test rather than the product. **Its correctness is measured by the cells it is asked
        // about** — `language-support-matrix.test.ts` feeds every check an empty parse and fails the ones that do not
        // reject it, which is a stronger statement than an arm being executed. The argument is the one that already
        // excludes `*.test.ts`, applied to a module that had to leave the test file to be shared with it.
        'packages/analyzer/src/__tests__/support/**',
        // **A benchmark is not production code**, and the `**/benchmarks/**` entry below says so for the harnesses under
        // that directory. The indexing benchmark lives beside the phase it measures and had been counted as production
        // source once it moved out of the unit suite — a file counted at 0 % because the coverage run does not execute
        // benchmarks, which is the shape the exclusion list exists to avoid rather than to create.
        '**/*.bench.ts',
        // **`**/index.ts` held two files that are not barrels**, and the reason beside the pattern said "re-export
        // only, exercised via consumer tests". Auditing the pattern against its matches, as `**/provider.ts` was:
        //
        //   packages/cli/src/index.ts                 11 constructs - an entry point, not a re-export
        //   packages/core/src/lifecycle/index.ts       6 constructs - a lifecycle manager, counted from now on
        //   packages/analyzer/src/pipeline/phases/index.ts   1 - a type's arrow, a real barrel
        //   packages/core/src/metrics/index.ts               1 - the same
        //
        // **A pattern's reason is a claim about every file it matches**, and this one was true of most of them and
        // false of two.
        // **The pattern was narrowed to barrels that are barrels.** It used to be `**/index.ts` with the reason
        // "re-export only", and the sentence above about a claim being about contents rather than a filename applies
        // to it: `**/index.ts` matched `lifecycle/index.ts`, which is a lifecycle manager with six constructs and a
        // test of its own. **A commit message saying a file is counted does nothing; the pattern has to stop
        // matching it.** These are the ones whose content is a re-export list:
        'packages/analyzer/src/pipeline/index.ts',
        'packages/analyzer/src/cfg/index.ts',
        'packages/analyzer/src/index.ts',
        'packages/core/src/crash-recovery/index.ts',
        'packages/core/src/config/index.ts',
        'packages/core/src/security/index.ts',
        'packages/core/src/plugins/index.ts',
        'packages/core/src/operations/index.ts',
        'packages/core/src/index.ts',
        'packages/core/src/errors/index.ts',
        'packages/core/src/i18n/index.ts',
        'packages/core/src/logging/index.ts',
        // The telemetry module's public re-export list; every module behind it is counted.
        'packages/core/src/telemetry/index.ts',
        // The context module's public re-export list; the port types and no-op defaults behind it are counted.
        'packages/core/src/context/index.ts',
        // **A barrel that is a barrel**: eighteen re-exports and no construct of its own. The module behind it is at
        // 100 % on all four dimensions, so what this excludes is an import list.
        'packages/intelligence/src/qa/index.ts',
        'packages/infra/src/resilience/index.ts',
        'packages/infra/src/index.ts',
        'packages/cli/src/index.ts', // Process entry point — covered by the same reason as `**/start.ts`
        // **A barrel that is a barrel**: `packages/verify/src/index.ts` is a re-export list only, with no
        // construct of its own; every module it re-exports is counted at 100 % on all four dimensions, so what
        // this excludes is an import list.
        'packages/verify/src/index.ts',
        // **The one file a pattern for `provider.ts` would have hidden.** `**/provider.ts` matched this path as well
        // as the pure one below, and this one carries fifteen executable constructs - so it was excluded from
        // coverage by its name rather than by its content, which is the defect the comment above describes.
        'packages/analyzer/src/languages/provider.ts', // Pure interface definitions (0 executable constructs)
        //
        // **`review/llm/provider.ts` reads 100 / 90.32 / 100 / 100**, and the three branch sites the report still
        // names are a category rather than three defects: two `err instanceof Error ? err : new Error(String(err))`
        // fallbacks and one optional-chain arm inside the tool-call map.
        //
        // **They are defensive, not dead, and the difference is worth the words.** A `throw` of a non-`Error` is
        // permitted by the language and produced by no `fetch` this project runs against - so the shape is possible
        // and unobserved, which is what a defensive arm is for. **The `lastError` fallback that used to sit beside
        // them was neither**: the loop cannot end without a throw, so no input could reach it, and it is gone.
        //
        //   dead      - no input reaches it, and the code that produced it is a guarantee not a condition
        //   defensive - an input reaches it in principle, and this project has not seen one
        //
        // **And the file the pattern was hiding, now counted, is at zero.** `packages/intelligence/src/review/
        // llm/provider.ts` reports 0 statements, 0 branches, 0 functions, 0 lines, with the uncovered range 95-393:
        // **299 lines of a DeepSeek-backed implementation that no test reaches.** Nineteen test files in the package
        // pass and none of them touch it.
        //
        // It is **not** re-excluded. A file at zero that is counted is a number someone can act on; a file at zero
        // that is excluded is a number nobody sees, which is what it was for as long as the pattern held.
        '**/fixtures/**', // Test fixtures (no executable code)
        '**/start.ts', // Process entry points — exercised via integration/e2e
        '**/benchmark-data.ts', // Static benchmark datasets (no executable code)
        '**/benchmarks/**', // Benchmark harnesses, not production logic
        'packages/*/dist/**', // Built output
      ],
      thresholds: {
        // These mirror what CI actually enforces. `coverage.yml` runs
        // `coverage-report.js --threshold 95` on all four dimensions, so for a
        // long time this block disagreed with the gate that decides the build:
        // it sat at 75/65/75/75, and a run could therefore be green locally
        // while CI failed at 95. The measured values are 99.53 / 98.50 / 99.61 /
        // 99.63 (statements / branches / functions / lines), so 95 across the
        // board is the honest floor and the two gates now agree.
        lines: 95,
        branches: 95,
        functions: 95,
        statements: 95,
      },
    },
  },
});
