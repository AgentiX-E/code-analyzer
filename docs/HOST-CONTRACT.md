# Host adapter contract — code intelligence at the boundary

**Version:** `1.0.0` · **Schema:** [`contracts/code-intelligence/1.0.0/schema.json`](../contracts/code-intelligence/1.0.0/schema.json) · **Declarations:** [`contracts/code-intelligence/1.0.0/contract.d.ts`](../contracts/code-intelligence/1.0.0/contract.d.ts)

A host — a CI service, a review bot, an issue tracker, an observability backend — needs three generic jobs from
Code Analyzer: **review a pull request**, **localize a fault**, and **index a repository**. It must be able to call
those jobs without reading Code Analyzer's internals, and Code Analyzer must stay a generic code-analysis library
that knows nothing about the host's database, workflow or product domain.

This is that boundary. It is implemented in `packages/intelligence/src/host-contract/`, exported from
`@code-analyzer/intelligence`, and mirrored by the two committed artifacts above. A test asserts the committed
schema equals the module's schema object and that every definition has a matching declaration.

> **Direction of dependency.** Hosts depend on Code Analyzer (or a thin adapter of their own), never the reverse.
> No field in this contract names a host, a database or a workflow product, and no package in `packages/` imports one.

## The four methods

```ts
import { createCodeAnalyzerProvider } from '@code-analyzer/intelligence';

const provider = createCodeAnalyzerProvider(); // reads CODE_ANALYZER_ROOT when root is omitted
const status = provider.describe();
if (!status.available) console.warn(status.code, status.reason);

const index = await provider.indexRepository({ repository, commit, files });
const located = await provider.localizeFault({ repository, symptom, stackFrame, files });
const review = await provider.reviewPullRequest({ repository, prNumber, diff, files });
```

| Method                       | Request                                                               | Result                                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `describe()`                 | —                                                                     | `{ provider, contractVersion, available, detection, degraded, code?, reason? }`                                        |
| `reviewPullRequest(request)` | `{ repository, prNumber?, title?, commit?, diff?, files? }`           | `{ provider, upstream, repository, prNumber, commit, decision, summary, comments, reviewId, degraded }`                |
| `localizeFault(request)`     | `{ repository, service?, symptom?, stackFrame?, alertName?, files? }` | `{ provider, upstream, repository, service, file, line, symbol, confidence, reason, symptom, relatedTests, degraded }` |
| `indexRepository(request)`   | `{ repository, commit?, files }`                                      | `{ provider, upstream, repository, commit, files, edges, digest, degraded }`                                           |

A request that cannot be answered without guessing — a missing `repository`, a review with neither `diff` nor
`files`, a localization with neither `files` nor a repository directory — throws `HostContractError` with code
`E_CODE_ANALYZER_INPUT`. The provider does not invent a clean answer.

### Review

`reviewPullRequest` runs the deterministic eight-lens swarm (`ReviewSwarm`) on the unified diff, or on whole files
when no diff is supplied. Each comment crosses the boundary with exactly six declared fields:

| Field      | Meaning                                                                           |
| ---------- | --------------------------------------------------------------------------------- |
| `file`     | Repository-relative POSIX path                                                    |
| `line`     | 1-based line the finding anchors on                                               |
| `severity` | `critical` \| `high` \| `medium` \| `low` \| `info`                               |
| `rule`     | The lens rule id when the producer recorded one, otherwise the finding's category |
| `message`  | The finding title and description                                                 |
| `excerpt`  | The quoted code anchor                                                            |

`summary.findings` is the number of comments; `summary.critical` counts `critical`; `summary.major` counts `high`;
`summary.filesReviewed` is the number of distinct files in the change set; `summary.mergeRecommendation` is the
engine's own vocabulary. The host-facing `decision` is a deterministic mapping of that recommendation:

| `mergeRecommendation`   | `decision`        |
| ----------------------- | ----------------- |
| `block`                 | `request-changes` |
| `request-changes`       | `request-changes` |
| `approve-with-comments` | `comment`         |
| `approve`               | `approve`         |

An unrecognised recommendation is refused (`E_CODE_ANALYZER_INPUT`), never mapped to `approve`. Comments are sorted
by file, line, rule and message, and `reviewId` is `review-` plus the first 16 hex digits of the SHA-256 of the
canonical request, so the same request produces the same id and list on every call.

### Localization

`localizeFault` parses three stack-frame dialects (Python `File "…", line N, in fn`, V8 `at fn (file:line:col)`,
JVM/Kotlin `Class.fn(File.java:line)`) and resolves the file, the line inside a declaration, and the enclosing
symbol using the same lexer the review reads. When no stack frame resolves, it falls back to tokens from `symptom`,
`alertName` and `service`; when nothing matches, it returns `null` file/line/symbol at confidence `0` with a reason.

| Evidence                                                                     | `confidence` |
| ---------------------------------------------------------------------------- | -----------: |
| Stack frame file and line resolved, line inside a declaration                |       `0.95` |
| Stack frame file and line resolved, frame function matches a declared symbol |       `0.85` |
| Stack frame file and line resolved, line outside a declaration               |        `0.6` |
| Stack frame file resolved, line beyond the file's lines                      |        `0.3` |
| No resolved stack frame; symptom tokens matched a file                       |       `0.35` |
| Nothing resolved                                                             |          `0` |

`relatedTests` lists test-path files (`__tests__/`, `tests/`, `*.test.*`, `*.spec.*`, `test_*`, `*_test.*`,
`*Test.*`) that mention the localized file's stem or symbol, sorted. A host integrating a code-level fault
localization benchmark — for example RCAEval RE3 — can read `file` as the ranked answer and check `line` and
`symbol` against the ground-truth frame without a host-specific field.

`files` is optional on the request: without it the provider reads the repository directory at `repository` up to
`MAX_LOCALIZE_FILES` (10,000) source files and refuses with `E_CODE_ANALYZER_INPUT` rather than silently truncating
a larger checkout.

### Index

`indexRepository` runs the repository symbol-and-import index over `files`: per file, top-level declarations
(`name`, `kind`, `startLine`, `endLine`, `exported`) and import statements (`specifier`, `line`, `target`, `why`);
repository-wide `edges` are the deduplicated `{ from, to }` file pairs a name actually crosses. `why` is one of
`resolved`, `package`, `external`, `missing`, `ambiguous`. `digest` is the SHA-256 of the canonical JSON of
`{ repository, commit, files }` with files deduplicated by path and sorted, so the same snapshot yields the same
digest regardless of file order or key order. A root `go.mod` supplies the Go module name to the resolver.

## Installation handshake and the detection manifest

`describe()` never imports the packages it inspects: it checks the filesystem under `CODE_ANALYZER_ROOT` (or an
explicit `root` option, including `root: null` to override the environment). The five required packages are `core`,
`analyzer`, `intelligence`, `mcp` and `server`.

| Code                               | `found` | `built` | `root` | Reason                                                                                                         |
| ---------------------------------- | ------- | ------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| `E_CODE_ANALYZER_ROOT_UNSET`       | `false` | `false` | `null` | `CODE_ANALYZER_ROOT is not set`                                                                                |
| `E_CODE_ANALYZER_PACKAGES_MISSING` | `false` | `false` | set    | `no code-analyzer packages under the configured root` or `not every required code-analyzer package is present` |
| `E_CODE_ANALYZER_NOT_BUILT`        | `true`  | `false` | set    | `packages present but dist missing`                                                                            |
| _none_ (`available: true`)         | `true`  | `true`  | set    | —                                                                                                              |

`detection.packages` names the required packages whose `package.json` exists; `built` requires every one of them to
have `dist/index.js`. The codes and reasons are exported as `HOST_DETECTION_CODES` constants and pinned by tests.

## `degraded` is explicit, always

Every result carries a boolean `degraded`. It is `true` when `describe().available` is `false` — an unconfigured,
absent or unbuilt checkout — and the provider still returns a valid shape rather than refusing the job. A host can
therefore integrate against the contract before any package is built and must decide what to do with the explicit
flag; it is never inferred from a missing field or a silent fallback.

## Pluggable providers

`HostProvider` is the interface. Two implementations ship:

- `createCodeAnalyzerProvider(options?)` — the real engine (`provider: "code-analyzer"`, `upstream:
"code-analyzer@<version>"`). Detection is evaluated on every call.
- `createReferenceProvider(fixtures?)` — a deterministic, fixture-driven provider (`provider: "reference"`,
  `upstream: "reference-fixtures"`, `degraded: true`) for host-side integration tests when no workspace is built.
  Without a fixture each method returns an explicit empty document, never a fabricated analysis.

Both providers satisfy the same JSON Schema. `validateHostContract(target, value)` in the module checks any
`describe`, `reviewRequest`, `reviewResult`, `localizeRequest`, `localizeResult`, `indexRequest` or `indexResult`
against the published schema and reports failing paths.

## Versioning

`HOST_CONTRACT_VERSION` (`1.0.0`), the schema's `contractVersion` constant and the declarations are bumped together;
adding, removing or renaming a field is a new version. The schema validates results and requests structurally,
including `additionalProperties: false`, so an unexpected field is a contract violation rather than a silent
extension.

## Verification

- Unit: `packages/intelligence/src/host-contract/__tests__/the-host-contract-tells-an-unbuilt-checkout-from-a-missing-one-and-names-no-host.test.ts`
  and `a-host-reviews-localizes-and-indexes-through-one-published-shape.test.ts`.
- End-to-end: `tests/e2e/a-host-adapter-can-review-localize-and-index-an-unbuilt-checkout-through-the-contract.test.ts`.
- Schema check: `contracts/code-intelligence/1.0.0/schema.json` equals `HOST_CONTRACT_SCHEMA` and every definition is
  declared in `contract.d.ts`.
