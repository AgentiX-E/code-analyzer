# Configuring Code Analyzer

> The guide: where configuration lives, which layer wins, how to prove it, and the CI examples this repository actually
> runs. The exhaustive key-by-key table is in [configuration-reference.md](./configuration-reference.md).

---

## Configuration Sources

> **This is the guide; the exact schema is in [configuration-reference.md](./configuration-reference.md).** One file is
> read: `.code-analyzer/config.json`, which `code-analyzer init` writes. `code-analyzer config` prints the result of the
> merge, key by key, with the layer that set each value — so every claim below can be checked against your own checkout
> instead of being taken on trust.

Code Analyzer merges configuration from four sources in order of increasing precedence:

1. **Defaults** — built into `@code-analyzer/core`
2. **Global config** — `~/.code-analyzer/config.json` (user-level)
3. **Project config** — `.code-analyzer/config.json` in the project root, or the older `.code-analyzer.json` when the
   canonical file is absent
4. **Environment variables** — `CODE_ANALYZER_*` prefixed variables

A command's own flags win over all four, because a flag is a decision about one run and a file is a decision about the
project.

Configuration is deep-merged: objects are recursively combined, arrays are replaced (not concatenated). **The two project
paths are not merged with each other** — the canonical file wins and the legacy one is named in a warning, because a
configuration assembled from two documents cannot be reasoned about by the person editing either of them.

---

## Configuration Schema

### File Format

JSON, and only JSON:

- **Global**: `~/.code-analyzer/config.json`
- **Project**: `.code-analyzer/config.json` — written by `code-analyzer init`
- **Legacy**: `.code-analyzer.json` in the project root, read only when the canonical file is absent

**A complete file, including the blocks `analyze` does not read.** The keys below `mcp`, `review`, `embed` and `pruner`
belong to the MCP server, the review pipeline and the embedding backends; [configuration-reference.md](./configuration-reference.md#keys) says which code path consumes each one, and marks the four that nothing consumes yet.

```json
{
  "projectId": "my-project",
  "rootPath": ".",
  "language": "typescript",
  "excludePatterns": ["node_modules/**", ".git/**", "dist/**"],
  "includePatterns": [],
  "maxFileSize": 10485760,
  "maxFiles": 50000,
  "parseWorkers": 4,
  "cacheDir": ".code-analyzer",
  "ignorePaths": ["node_modules", ".git", "dist", "build"],
  "mcp": {
    "name": "code-analyzer",
    "version": "0.1.0",
    "toolProfile": "all",
    "maxResults": 100,
    "enableStreaming": false,
    "enableResources": true,
    "enablePrompts": true
  },
  "review": {
    "enabled": true,
    "maxComments": 50,
    "severityFilter": ["low", "medium", "high", "critical"],
    "categoryFilter": []
  },
  "embed": {
    "enabled": true,
    "model": "default",
    "batchSize": 32,
    "dimensions": 768
  },
  "pruner": {
    "enabled": true,
    "keepTests": true,
    "keepInternal": false
  }
}
```

---

## Full Configuration Options

### Top-Level Options

| Option            | Type                | Default            | Description                                        |
| ----------------- | ------------------- | ------------------ | -------------------------------------------------- |
| `projectId`       | `string`            | `""`               | Unique identifier for the project                  |
| `rootPath`        | `string`            | `process.cwd()`    | Root directory of the project to analyze           |
| `language`        | `SupportedLanguage` | `null`             | Primary language (auto-detect if not set)          |
| `excludePatterns` | `string[]`          | See below          | Glob patterns for files to exclude from analysis   |
| `includePatterns` | `string[]`          | `[]`               | Glob patterns to restrict which files are analyzed |
| `maxFileSize`     | `number`            | `10485760` (10 MB) | Maximum file size in bytes                         |
| `maxFiles`        | `number`            | `50000`            | Maximum number of files to process                 |
| `parseWorkers`    | `number`            | `CPU cores / 2`    | Number of worker threads for parallel parsing      |
| `cacheDir`        | `string`            | `.code-analyzer`   | Directory for parse cache and database files       |
| `ignorePaths`     | `string[]`          | See below          | Directory names to skip during file discovery      |

#### Default `excludePatterns`

```json
[
  "node_modules/**",
  ".git/**",
  "dist/**",
  "build/**",
  ".next/**",
  ".nuxt/**",
  "__pycache__/**",
  "*.pyc",
  "target/**",
  ".gradle/**"
]
```

#### Default `ignorePaths`

```json
["node_modules", ".git", "dist", "build", ".next", ".nuxt", "__pycache__", "target", ".gradle"]
```

### MCP Server Options (`mcp`)

| Option                | Type                             | Default           | Description                            |
| --------------------- | -------------------------------- | ----------------- | -------------------------------------- |
| `mcp.name`            | `string`                         | `"code-analyzer"` | Server name reported to MCP clients    |
| `mcp.version`         | `string`                         | `"0.1.0"`         | Server version reported to MCP clients |
| `mcp.toolProfile`     | `"all" \| "analysis" \| "scout"` | `"all"`           | Which tools to expose                  |
| `mcp.maxResults`      | `number`                         | `100`             | Maximum results per tool call          |
| `mcp.enableStreaming` | `boolean`                        | `false`           | Enable SSE streaming responses         |
| `mcp.enableResources` | `boolean`                        | `true`            | Enable MCP resource endpoints          |
| `mcp.enablePrompts`   | `boolean`                        | `true`            | Enable MCP prompt templates            |

### Code Review Options (`review`)

| Option                  | Type               | Default        | Description                                     |
| ----------------------- | ------------------ | -------------- | ----------------------------------------------- |
| `review.enabled`        | `boolean`          | `true`         | Enable code review features                     |
| `review.maxComments`    | `number`           | `50`           | Maximum comments per review session             |
| `review.severityFilter` | `Severity[]`       | All levels     | Only show comments at or above these severities |
| `review.categoryFilter` | `ReviewCategory[]` | All categories | Only show comments in these categories          |

### Embedding Options (`embed`)

| Option             | Type      | Default     | Description                          |
| ------------------ | --------- | ----------- | ------------------------------------ |
| `embed.enabled`    | `boolean` | `true`      | Enable vector embedding generation   |
| `embed.model`      | `string`  | `"default"` | Embedding model identifier           |
| `embed.batchSize`  | `number`  | `32`        | Batch size for embedding computation |
| `embed.dimensions` | `number`  | `768`       | Embedding vector dimensions          |

### Pruner Options (`pruner`)

| Option                | Type      | Default | Description                              |
| --------------------- | --------- | ------- | ---------------------------------------- |
| `pruner.enabled`      | `boolean` | `true`  | Enable local symbol pruning              |
| `pruner.keepTests`    | `boolean` | `true`  | Keep test-related symbols during pruning |
| `pruner.keepInternal` | `boolean` | `false` | Keep internal (non-exported) symbols     |

---

## Environment Variables

All environment variables use the `CODE_ANALYZER_` prefix:

| Variable                                    | Type      | Config Path           | Description                                                                                                                             |
| ------------------------------------------- | --------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `CODE_ANALYZER_PROJECT_ID`                  | `string`  | `projectId`           | Project identifier                                                                                                                      |
| `CODE_ANALYZER_ROOT_PATH`                   | `string`  | `rootPath`            | Project root directory                                                                                                                  |
| `CODE_ANALYZER_LANGUAGE`                    | `string`  | `language`            | Primary programming language                                                                                                            |
| `CODE_ANALYZER_MAX_FILE_SIZE`               | `number`  | `maxFileSize`         | Max file size in bytes                                                                                                                  |
| `CODE_ANALYZER_MAX_FILES`                   | `number`  | `maxFiles`            | Max files to process                                                                                                                    |
| `CODE_ANALYZER_PARSE_WORKERS`               | `number`  | `parseWorkers`        | Worker thread count                                                                                                                     |
| `CODE_ANALYZER_CACHE_DIR`                   | `string`  | `cacheDir`            | Cache directory path                                                                                                                    |
| `CODE_ANALYZER_MCP_NAME`                    | `string`  | `mcp.name`            | MCP server name                                                                                                                         |
| `CODE_ANALYZER_MCP_VERSION`                 | `string`  | `mcp.version`         | MCP server version                                                                                                                      |
| `CODE_ANALYZER_MCP_TOOL_PROFILE`            | `string`  | `mcp.toolProfile`     | Tool profile (`all`, `analysis`, `scout`)                                                                                               |
| `CODE_ANALYZER_MCP_MAX_RESULTS`             | `number`  | `mcp.maxResults`      | Max results per tool call                                                                                                               |
| `CODE_ANALYZER_MCP_ENABLE_STREAMING`        | `boolean` | `mcp.enableStreaming` | Enable SSE streaming                                                                                                                    |
| `CODE_ANALYZER_MCP_ENABLE_RESOURCES`        | `boolean` | `mcp.enableResources` | Enable resources                                                                                                                        |
| `CODE_ANALYZER_MCP_ENABLE_PROMPTS`          | `boolean` | `mcp.enablePrompts`   | Enable prompts                                                                                                                          |
| `CODE_ANALYZER_REVIEW_ENABLED`              | `boolean` | `review.enabled`      | Enable review                                                                                                                           |
| `CODE_ANALYZER_REVIEW_MAX_COMMENTS`         | `number`  | `review.maxComments`  | Max review comments                                                                                                                     |
| `CODE_ANALYZER_REVIEW_TEMPERATURE`          | `number`  | —                     | `--agent` sampling temperature 0-2 (default 0.1; a malformed value is ignored)                                                          |
| `CODE_ANALYZER_EMISSION_PROFILE`            | `string`  | —                     | `review pr` emission profile (`shipped`, `defects`, `focused`, `local`, `corroborated`); `--emission` wins; an unknown value is ignored |
| `CODE_ANALYZER_EMISSION_BUDGET`             | `number`  | —                     | Budget within the chosen emission profile, a whole number 1-64; `--emission-budget` wins; an unreadable value is ignored                |
| `CODE_ANALYZER_EMBED_ENABLED`               | `boolean` | `embed.enabled`       | Enable embeddings                                                                                                                       |
| `CODE_ANALYZER_EMBED_MODEL`                 | `string`  | `embed.model`         | Embedding model                                                                                                                         |
| `CODE_ANALYZER_EMBED_BATCH_SIZE`            | `number`  | `embed.batchSize`     | Embedding batch size                                                                                                                    |
| `CODE_ANALYZER_EMBED_DIMENSIONS`            | `number`  | `embed.dimensions`    | Embedding dimensions                                                                                                                    |
| `CODE_ANALYZER_PRUNER_ENABLED`              | `boolean` | `pruner.enabled`      | Enable pruner                                                                                                                           |
| `CODE_ANALYZER_PRUNER_KEEP_TESTS`           | `boolean` | `pruner.keepTests`    | Keep test symbols                                                                                                                       |
| `CODE_ANALYZER_PRUNER_KEEP_INTERNAL`        | `boolean` | `pruner.keepInternal` | Keep internal symbols                                                                                                                   |
| `CODE_ANALYZER_TELEMETRY`                   | `string`  | —                     | Telemetry signals: `off` (default), `metrics`, `traces`, `logs`, `all`; any other value is warned and ignored                           |
| `CODE_ANALYZER_TELEMETRY_ATTRIBUTES`        | `string`  | —                     | JSON object of host dimensions (e.g. `{"tenant.id":"acme","env":"prod"}`); invalid values are warned and ignored                        |
| `CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS` | `string`  | —                     | Comma-separated host dimension keys allowed on metric points (e.g. `tenant.id,env`)                                                     |

### Provider Rate Limits and Retries

Two provider clients talk to rate-limited HTTP APIs: the review LLM transport (`@code-analyzer/intelligence`)
and the embedding client (`@code-analyzer/analyzer`). Both wait for a `429` rather than reporting it as a product
failure, and both take their wait arithmetic from one shared module (`@code-analyzer/shared/http/rate-limit`).

| Setting                                               | Where                                      | Default                    | Meaning                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `rateLimitRetries`                                    | `DeepSeekProvider`/`ZhipuProvider` options | `3`                        | How many `429` refusals one call waits out before `LLMRateLimitError` is raised; `0` disables waiting          |
| `maxRateLimitWaitMs`                                  | provider options                           | `30000`                    | Ceiling on a single wait, whatever `Retry-After` or the backoff curve asks for                                 |
| `maxRetries`                                          | provider options                           | `3`                        | Budget for `5xx` and transport failures, separate from the rate-limit budget                                   |
| `ZHIPU_EMBEDDING_MIN_INTERVAL_MS`                     | environment                                | `250`                      | Floor between embedding request starts in milliseconds; `0` disables pacing, malformed values fall back to 250 |
| `ZHIPU_EMBEDDING_ENDPOINT` / `_MODEL` / `_DIMENSIONS` | environment                                | Zhipu `embedding-3`, `768` | Embedding endpoint, model name and width requested from the provider                                           |

**The wait rule.** When a response carries `Retry-After`, it wins — in delta-seconds or as an HTTP date — clamped to
the ceiling. When the header is absent or unreadable, the wait is an exponential curve from a one-second base capped at
thirty seconds with up to 25% removed at random (downward jitter), so concurrent lanes do not retry in the same
instant. The embedding client makes six attempts per batch before declaring the backend unavailable and falling back to
the deterministic vector space with the refusal reason attached.

### Emission Profiles

`review pr` decides which findings reach the report through a named **emission profile**: an ordered list of steps
applied to the findings after the model has replied. The shipped profile is the default; the others are opt-in and
never change what the model is asked.

| Profile        | Rule                                                                                  | Steps                                                                             |
| -------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `shipped`      | `drop test, drop path test, require grounded except architecture, budget 12`          | the default every reading in this repository was measured with                    |
| `defects`      | `keep bug+security+performance, budget 12`                                            | keeps only target-defect categories, then applies the twelve-finding budget       |
| `focused`      | `drop test, drop path test, keep bug+security+performance+maintainability, budget 12` | the shipped drops plus a category filter                                          |
| `local`        | `drop path test, require grounded except architecture, budget 12`                     | the shipped policy without the test-file drop                                     |
| `corroborated` | `require agreement 2, budget 12`                                                      | keeps findings at least two reviewers reached (`agreement >= 2`), then the budget |

`--emission <profile>` selects a profile for one run and `CODE_ANALYZER_EMISSION_PROFILE` sets the default for a
process; the option wins over the variable, and an unreadable variable is ignored rather than failing the run. An
unknown profile given explicitly on the command line or through `PrReviewOptions.emissionProfile` exits with status 2
and names the profiles that exist. An explicit `--max-findings` still replaces the whole policy.

`--emission-budget <n>` and `CODE_ANALYZER_EMISSION_BUDGET` set a budget **within** the chosen profile: a whole
number from 1 to 64 applied through `emissionStepsWithBudget(n, steps)`, which moves only the profile's budget step.
`review pr --emission defects --emission-budget 4` therefore runs `keep bug+security+performance, budget 4`; the
budget is resolved before any model call, the option wins over the variable, an unreadable environment value is
ignored, and an explicit value outside 1..64 exits with status 2 and
`--emission-budget <value> is not a budget. Use a whole number from 1 to 64`. The report records the override as
`summary.emissionPolicy.budgetOverride` beside `profile` and the effective `rule`. The Martian harness takes the same
override as its `emission_budget` dispatch input (`MARTIAN_EMISSION_BUDGET`) and records `configuration.emissionBudget`
only when set; `scripts/martian-field.mjs` reads it back with the profile and ignores values outside 1..64.

The `corroborated` profile (R-313) is the step `{ kind: 'require-agreement', min: 2 }` followed by the twelve-comment
budget: a finding is kept iff its recorded `agreement` - how many independent findings the engine's same-site merge
absorbed into it, written only when at least one other finding agreed, so absent reads as one producer - reaches the
minimum. An integer minimum below two or a non-integer refuses with a `RangeError`. A report in which **no finding
records a numeric agreement** (the deterministic lanes, a serialized report) is a corpus that cannot answer the
question: the step is **inapplicable**, keeps every finding, and names itself in `summary.emissionPolicy.inapplicable`.
Removed findings are counted as `droppedUncorroborated`, apart from the category, path-class, grounding and budget
counts, and the text/Markdown note prints `N without a second reviewer`. The offline price (`docs/EVAL-CONTRACT.md`
§336): on the R-312 paid Martian matrix `agreement >= 2` reads F1 0.4145 all / 0.4150 Core with 242 comments against
the shipped 0.2991 / 0.2844 with 489, and the same gate lifts all four earlier Martian records; on AACR it loses
(§56.1: 0.2045 against 0.2121), so it is opt-in, the shipped default is unchanged, and AACR does not enable it.
A paid fifty-PR confirmation dispatch (`50994324434`, `configuration.emission: 'corroborated'`) emitted 250 findings and
credited 75 of 173 at **P 30.00 % / R 43.35 % / F1 35.46 %** (Core-158: 28.40 / 44.94 / **34.80 %**) against the shipped
R-312 arm's 29.91 / 28.44 with 489 findings (`+5.55` F1 all, `+6.36` Core, 239 fewer comments; generation spend
$0.552192, 944 judge pairs, 0 unanswered). It lands below both target floors (all ≥ 38.58 %, Core ≥ 37.35 %), so the
floor is unchanged and `corroborated` stays a measured opt-in arm (`docs/EVAL-CONTRACT.md` §336). Pooled over the
four Martian records that preceded the confirmation, `agreement >= 2` reads 35.58 % all / 34.85 % Core, and the
confirmation lands within 0.12 / 0.05 points of that estimate - the single-record re-cut (41.45 / 41.50) was the
highest draw of the four. Measured on the run's own pre-cap pool, the cap-then-gate order dropped ten corroborated
candidates (250 posted against 260 gate-first), so the gap to the single-record price is sampling rather than the cap
filter (`docs/EVAL-CONTRACT.md` §337). From R-314 the harness applies the profile gate over the engine's ranked
pre-cap pool **before** the profile's own budget - the order `review pr --emission ...` applies - and records
`configuration.emissionOrder: 'gate-before-budget'`. Threshold 3 is refused by the pooled price (35.68 / 35.25 across
the five records; 36.36 / 36.00 once the R-314 confirmation record is added), and the lane-exclusion cut (dropping the
`testing` and `performance` lanes) is the only registered cut non-negative on every record at +0.77 / +0.72 pooled over
five (+0.79 / +0.76 over six), below the promotion floor. The pre-registered gate-before-budget confirmation
(`51008354459`, `precap=on`, 596 pre-cap candidates, 245 emitted - the budget never bound - 2 372 judge pairs, 0
unanswered) credited 79 of 173 at **P 32.24 % / R 45.66 % / F1 37.80 %** (Core-158: 31.02 / 48.10 / **37.72 %**),
+2.34 / +2.92 over the R-313 arm and within one resolution unit of its pooled estimate (35.58 / 34.85). Core clears
its floor by 0.37 but all misses by 0.78, so the floor (all ≥ 38.58 %, Core ≥ 37.35 %) is unchanged and
`corroborated` stays opt-in (`docs/EVAL-CONTRACT.md` §337.7). The workflow's pooled-price check runs before any step
writes into `benchmarks/`; run `51008354459` failed that check after its judge had completed because the step had been
placed after the judge pass, which is repaired in the same round.

The report records the outcome under `summary.emissionPolicy`: `profile`, `budgetOverride`, `rule`, `kept`,
`droppedUngrounded`, `droppedUncorroborated`, `droppedByCategory`, `droppedByPathClass`, `outsideProfile`,
`truncatedByBudget` and `truncatedFindings`. The
**`outsideProfile`** count is what a `keep-category` step excluded; it is reported apart from `truncatedByBudget`
because a finding the profile never wanted and a finding the budget could not carry are different reasons. The
accounting identity holds on every run: `kept + droppedUngrounded + droppedUncorroborated + droppedByCategory +
droppedByPathClass + outsideProfile + truncatedByBudget = findings.length`.

On the committed Martian artifact (fifty pull requests) the `defects` profile is priced offline at P 0.2747 /
R 0.4335 / F1 0.3363 (273 emitted, 75 credited) against the shipped profile's P 0.1958 / R 0.4855 / F1 0.2757 (429
emitted, 83 credited): it drops 112 architecture, 36 maintainability, 5 documentation and 3 style findings and raises
precision. A paid fifty-PR dispatch (`50954069605`, `configuration.emission: 'defects'`) then emitted 359 findings
and credited 87 of 173 at **P 24.23 % / R 50.29 % / F1 32.71 %** against the shipped artifact row's
19.35 / 47.98 / 27.57 (`+5.14` F1, 70 fewer findings, generation spend $1.086453); the pre-registered bar of F1 >= 33.0
was not met, so the profile stays opt-in. On the AACR artifact the same gate loses (F1 36.51 → 31.29), which is why it
is a named profile and not the default. The same artifact's paid selection curve prices the same `defects` gate at
**budget 4** at P 34.59 / R 36.99 / F1 35.75 (185 emitted, 64 credited). The paid confirmation arm (`50967208522`,
50 PRs, `configuration.emission: 'defects'`, `configuration.emissionBudget: 4`) emitted 184 findings and credited 65
of 173 goldens at **P 35.33 % / R 37.57 % / F1 36.41 %** (generation spend $0.436699), meeting the pre-registered
bar (F1 ≥ 33.0, precision ≥ 30.0 %) and landing above the offline curve; `defects@4` is an accepted opt-in point and
no default moved (`docs/EVAL-CONTRACT.md` §334). The Martian harness takes the same switch as its `emission`
dispatch input (`shipped`, `defects` or `corroborated`), imports `DEFECT_CATEGORIES` and `EMISSION_PROFILES` from the
built intelligence module, applies the defects gate or the corroborated threshold (read from the profile's own
`require-agreement` step, not restated) over the engine's ranked pre-cap pool before the profile's own budget, and
writes `configuration.emission` (`configuration.emissionOrder: 'gate-before-budget'`, and `configuration.emissionBudget`
when overridden) into its artifact.

### Same-LLM competitor arms (Martian harness)

The Martian harness can review the same fifty pull requests with a competitor on the same `deepseek-chat` endpoint the
judge uses, so the two rows differ by reviewer rather than by model (`docs/EVAL-CONTRACT.md` §335).

| Setting              | Where          | Meaning                                                                                                |
| -------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `competitor`         | workflow input | `off` (ours only), `record` (buy the competitor arm) or `replay`                                       |
| `competitor_tool`    | workflow input | `open-code-review` (default) or `pr-agent` (Qodo PR-Agent 0.50.0)                                      |
| `MARTIAN_COMPETITOR` | environment    | Selects the arm the script runs; unset means `open-code-review`, any other value is refused            |
| `MARTIAN_TOOL`       | environment    | Tool name written to the field files; defaults are `open-code-review-deepseek` and `pr-agent-deepseek` |
| `PR_AGENT_API_BASE`  | environment    | OpenAI-compatible endpoint for PR-Agent's LiteLLM handler (default `https://api.deepseek.com/v1`)      |
| `PR_AGENT_VERSION`   | environment    | Version recorded in the artifact (pinned to `0.50.0` by the workflow)                                  |
| `PR_AGENT_BIN`       | environment    | Binary name (default `pr-agent`; the workflow puts its uv venv on `PATH`)                              |
| `DEEPSEEK_API_KEY`   | secret         | Read by PR-Agent; passed to `pr-agent` as `DEEPSEEK_API_KEY` beside `DEEPSEEK_API_BASE`                |
| `PR_AGENT_API_KEY`   | environment    | Optional override for the credential the PR-Agent arm uses                                             |

**What the PR-Agent arm does.** It runs `pr-agent --diff-file <patch> --json-output <file> review` in a fresh directory
with no `.git` (its documented plain-diff mode, patch-only), sets `CONFIG__MODEL=deepseek/deepseek-chat` and
`CONFIG__FALLBACK_MODELS='["deepseek/deepseek-chat"]'` because the CLI has no model flag and `--extra_config_url` was
measured not to override it, and parses `review.key_issues_to_review[]` into the finding shape both arms share. The
artifact (`benchmarks/martian-competitor.json` and `benchmarks/martian-competitor-pr-agent-deepseek.json`) records
`competitor`, `version`, `route`, `declaredCount`, `dropped`, `tokensUsed` and `usage` beside the merge counters; the raw
JSON reviews are kept under `benchmarks/pr-agent-outputs/`. **Paid reading (run `50978119527`, 50 PRs)**: PR-Agent
scored 50/50 with 0 failures, emitted 124 comments and used 519,169 tokens; one judge (2,247 pairs, 0 unanswered) read
PR-Agent at **P 22.58 % / R 16.18 % / F1 18.86 %** (Core-158: 21.77 / 17.09 / 19.15) against this repository's same-run
arm at **P 20.25 % / R 57.23 % / F1 29.91 %** (Core-158: 18.81 / 58.23 / 28.44). The Martian target line is unchanged.

### Reading agent arm (Martian harness)

The Martian harness can replace the five-lane reviewer with the reading agent (`ReviewAgent`) that reads the
repository checkout at each pull request's head commit and may call bounded caller/callee lookups
(`docs/EVAL-CONTRACT.md` §347, §349).

| Setting         | Where          | Meaning                                                                                                                          |
| --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `agent`         | workflow input | `off` (default: the five lanes) or `on` (the reading agent arm)                                                                  |
| `MARTIAN_AGENT` | environment    | Selects the arm the script runs; `on` builds `ReviewAgent` with the published baseline options and limits, block `martian-agent` |

The arm is built from `BASELINE_AGENT_OPTIONS` and `DEFAULT_AGENT_LIMITS` in the built intelligence module rather
than from constants in the harness. Each pull request is checked out at its head commit
(`--filter=blob:none --no-checkout` then `checkout <sha>`); a failed or absent checkout falls back to the changed
files served by the GitHub contents API (`MappedRepository`) and is counted, and a pull request with no readable
repository increments `noRepository` rather than silently returning no findings. Every finding is labelled
`lane: 'agent'` and passes through the same shipped emission profile (`gate-before-budget`) as the lane arm. The
artifact records `configuration.agent: 'on'` and `agentArm: { options, counters }` (48 counters including
`checkouts`, `checkoutFailures`, `noRepository`, `callLookups`, `callScanFiles`, `callScanChars`, `draftsFiled`,
accounts and drops). Paid reading (run `51220834459`, 50 PRs, `precap=on`): 247 emitted, 80 TP; all-173 P 0.3239 /
R 0.4624 / F1 0.3810, Core-158 78 TP at P 0.3158 / R 0.4937 / F1 0.3852, generation spend $2.367965. The arm is opt-in;
`agent: off` remains the shipped reviewer and the target floor stays all ≥ 0.3858 / Core ≥ 0.3735.

### Comma-Separated List Variables

| Variable                         | Description                               |
| -------------------------------- | ----------------------------------------- |
| `CODE_ANALYZER_EXCLUDE_PATTERNS` | Comma-separated glob exclude patterns     |
| `CODE_ANALYZER_INCLUDE_PATTERNS` | Comma-separated glob include patterns     |
| `CODE_ANALYZER_IGNORE_PATHS`     | Comma-separated directory names to ignore |

Boolean values accept `"true"` or `"false"` (case-sensitive). Numeric values are coerced from strings automatically.

### Telemetry

Telemetry is **off by default** and vendor-neutral: the library owns the span, metric and event names and the
attribute rules, while the host owns the OpenTelemetry SDK, the exporter and the pipeline. No
`@opentelemetry/*` package is a dependency of any published package; the OTEL bridge accepts the host's tracer,
meter and logger structurally (`createOtelTelemetry`).

| Variable                                    | Type            | Default | Meaning                                                                                                                           |
| ------------------------------------------- | --------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `CODE_ANALYZER_TELEMETRY`                   | `string`        | `off`   | Signals to emit: `off`, `metrics`, `traces`, `logs`, `all`. Any other value is reported once to stderr and ignored.               |
| `CODE_ANALYZER_TELEMETRY_ATTRIBUTES`        | JSON object     | `{}`    | Host dimensions attached to spans and logs (and to metrics only when also allowlisted), e.g. `{"tenant.id":"acme","env":"prod"}`. |
| `CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS` | comma-separated | empty   | Host dimension keys allowed on metric points, e.g. `tenant.id,env`.                                                               |

Rules enforced by the port rather than by convention:

- **Precedence:** call site > scoped child (`telemetry.child(...)`) > host defaults > resource.
- **Key syntax and reserved prefixes:** keys match `^[a-z][a-z0-9_.-]{0,63}$`; host attributes may not claim
  the reserved prefixes `code_analyzer.`, `gen_ai.`, `mcp.`, `http.`, `error.`.
- **Caps:** values truncate at 128 characters on metrics and 1024 on spans; at most 20 attributes per metric
  point and 64 per span; overflow is dropped and counted in `diagnostics()` — never thrown.
- **Forbidden metric keys:** `trace.id`, `span.id`, `finding.id`, `file.path`, `pr.number`, `user.id`,
  `prompt`, `completion`, `gen_ai.input.messages`, `gen_ai.output.messages` are refused on metric points even
  if allowlisted. They remain available on spans.
- **Content capture:** off by default; when enabled, `gen_ai.input.messages` / `gen_ai.output.messages` are
  truncated to 8 KB each after an optional host `redact` callback.
- **W3C context:** `traceparent` is accepted at boundaries; code-analyzer never injects it into outbound LLM
  requests.
- **Results independence:** a telemetry setting never changes a result, digest, ranking or exit code.

Programmatic configuration is primary:

```ts
import { createOtelTelemetry } from '@code-analyzer/core';

const telemetry = createOtelTelemetry(
  {
    tracer: trace.getTracer('code-analyzer'),
    meter: metrics.getMeter('code-analyzer'),
    logger: logs.getLogger('code-analyzer'),
  },
  {
    mode: 'all',
    attributes: { 'tenant.id': 'acme', env: 'prod' },
    metricDimensions: ['tenant.id', 'env'],
  },
);
```

**Recorded instruments.** Names live in `SPAN_NAMES` / `METRIC_NAMES` / `EVENT_NAMES` and metric names are
prefixed `code_analyzer.` on the wire:

- **Spans:** `pipeline.run`, `pipeline.phase`, `llm.complete`, `llm.complete_with_tools`, `review.pass`,
  `review.lane`, `experience.context`, `mcp.tool`.
- **Metrics:** `pipeline.duration`, `pipeline.phase.duration`, `pipeline.files.processed` (`{language, status}`
  for `parsed`/`failed`/`unsupported`), `pipeline.graph.nodes`, `pipeline.graph.edges`, `hooks.invocations`,
  `hooks.errors`, `hooks.duration`, `llm.calls`, `llm.attempts`, `llm.duration`, `llm.tokens`, `llm.cost`,
  `llm.unpriced_calls`, `llm.retries`, `review.findings`, `review.dropped`, `llm.validation.failures`,
  `llm.validation.repairs`, `experience.context.calls`, `experience.context.duration`,
  `experience.context.bytes`, `mcp.tool.calls`, `mcp.tool.duration` (`{tool, outcome}`).
- **Events:** `pipeline.phase.failed`, `hook.failed`, `hook.timeout`, `hook.slow`, `llm.retry`,
  `llm.budget_exhausted`, `llm.validation.failed`, `llm.validation.repaired`, `experience.context.failed`.

LLM calls and review runs record through the same port: pass `telemetry` in `DeepSeekProvider` /
`ZhipuProvider` options and in `LLMReviewEngine` options. A malformed model answer increments
`llm.validation.failures` with `{feature, stage, validator, reason, outcome}` — `reason="invalid-json"` for an
unparseable lane answer, `reason="truncated"` when the completion hit its token ceiling, and the field reasons
(`missing-path`, `unknown-path`, `invalid-line`, `beyond-diff`, `bad-severity`, `bad-category`) when a parsed
finding is rejected.

**Every other parse site records the same tuple.** `ClaimAdjudicator` (`review.adjudicate`), `FalsifierGate`
(`review.falsifier`), `mergeReviewers` (`review.merge`), `synthesizeReviews` (`review.synthesize`),
`SymbolCrosscheck` (`symbol.crosscheck`), `rerankCandidates` (`search.rerank`), `expandQuestion`
(`search.query_expansion`) and `ReviewAgent` (`review.agent` for unparseable tool arguments and precision-filter
replies) accept an optional `telemetry` in their options. A refused answer is classified once: no parseable JSON
object in the reply is `invalid-json`, an object that parsed but was refused is `shape`, and an empty text answer
(for rerank and query expansion) is `empty`. With no telemetry passed the recorder is a no-op and the fallback
behaviour is unchanged.

**Server wiring (optional, off by default).** `ServerConfig.telemetry` accepts `enabled`, `mode`, `attributes`,
`metricDimensions`, `prometheus.enabled` and `snapshot.enabled` (both default `false`). The environment contract
fills whatever the programmatic config leaves unset. `GET /metrics` (roots path `/metrics`, Prometheus text 0.0.4)
is registered only when `prometheus.enabled` is true; turning it on also records metrics so the route has something
to expose. `POST {apiPrefix}/tools/call` starts an `mcp.tool` server span and joins the caller's trace when the
request carries a `traceparent` header, recording `mcp.tool.calls` / `mcp.tool.duration` with `{tool, outcome}`. The
MCP server (`CodeAnalyzerMCPServer`) records the same span and metrics when constructed with `telemetry`. The health
payload (`GET /health`, `GET {apiPrefix}/health`, `GET {apiPrefix}/health/ready`) carries `telemetryErrorCount`,
read from the port's diagnostics (0 when telemetry is off). A host can supply its own port through
`createServer({ telemetry })`; the Prometheus route, when enabled, still renders from the server's own sink. The
CLI reads `CODE_ANALYZER_TELEMETRY` (and the attribute/dimension variables) and is the no-op port when the mode is
unset or `off`.

**Snapshot route and the web Telemetry tab (optional, off by default).** `telemetry.snapshot.enabled` keeps a
bounded in-memory copy of what the port recorded and exposes it at `GET {apiPrefix}/telemetry/snapshot`. A
snapshot needs every family, so switching it on implies `mode: all` when neither `mode` nor `enabled` asked for
anything else (an explicit mode still wins); the scrape route implies `metrics` only. When the snapshot is on the
server's port **is** a `RecordingTelemetry` that also fans out to the Prometheus sink (`new
RecordingTelemetry({ ..., sink })`), so `/metrics` and the snapshot describe the same traffic — and a host that
builds its own `RecordingTelemetry` gets the same fan-out by passing `sink`. The route is always registered:

- Response: `{ enabled, recording, attributes, diagnostics, limit, totals: { spans, points, events }, evicted:
{ spans, points, events }, spans, points, events }`.
- `?limit=` caps each family in the response: default **500**, clamped to **1..2000**; `totals` still reports the
  full buffer, and `evicted` counts what the ring buffers have dropped since the recorder started (`reset()` clears
  the buffers and keeps the eviction counts).
- Without a recorder (telemetry off, or a host port that keeps no ring) the route answers **200** with
  `recording: false` and empty arrays, so a client can say why there is nothing to show instead of treating it as a
  failed request. `diagnostics` is `null` only when the port exposes none.
- The web dashboard's **Telemetry** tab reads this route (read-only, no external calls): host-dimension chips,
  span/point/event/eviction/sink-error counts, runs grouped by trace id, aggregated metric rows, and name,
  attribute-key and attribute-value filters. Each run row shows the span's status (`unset` when the port recorded
  none) and its attributes.

**Published dead-code record (optional, off by default).** `ServerConfig.benchmarks.deadCodePath` (empty by
default; `CODE_ANALYZER_DEAD_CODE_RECORD` on the server entry point) names a published dead-code record on disk, in
the layout of this repository's `benchmarks/dead-code.json`. `GET {apiPrefix}/benchmarks/dead-code` is always
registered and answers **200** with a normalised, read-only view; it never runs a measurement and no scan reads it.

- Response: `{ available, reason, measuredAt, languages, assertionLoad, rows }`; `reason` is `served`,
  `not-configured` (no path), `unreadable` (the file could not be read) or `malformed` (not JSON, no `rows` array,
  or no row naming a repository). Only `served` carries rows.
- Each row: `{ repo, language, package, findings, published, oracleUniverse, oracleDead, precision, recall,
competitor, competitorFindings, competitorPrecision, competitorRecall }`; missing numbers default to `0` and
  missing rates to `null` (rendered as `—`). `languages` is the sorted set of non-empty languages.
- Only `GET` is registered, so the record cannot be edited through the API. The product contains no evaluation
  logic: the route reads and normalises a configured JSON document and nothing else.
- The web **Dead Code** tab draws this record below the live scan: corpus and language counts, measured date,
  assertion load, language filter chips, and one row per corpus with our findings, the reference tool's, the
  published declarations kept alive, and precision/recall for both sides.

**Query contract.** Because every metric point carries the allowed host dimensions, any OTLP backend can filter
and group by them, e.g. PromQL through the Prometheus exporter's default `.` → `_` translation:

```promql
sum by (tenant_id) (code_analyzer_llm_tokens_total{kind="output",model="deepseek-chat"})
```

**Host context (optional, off by default).** `LLMReviewEngine` accepts `contextProvider` (a `ContextProvider` from
`@code-analyzer/core`), `contextTimeoutMs` (default 2000) and `contextBudgetChars` (default 2000); `askCodebase`
accepts the same three on `AskOptions`, plus an optional `telemetry` port on either surface. When a provider is
supplied, one bounded block is added to each prompt of a review call (task `review.file` or `review.pull_request`,
query text = the path or the pull-request path list) or to the answer prompt (task `qa.ask`, query text = the
question). The block is wrapped as `<host_context source="…" trust="untrusted">…</host_context>`; any closing tag in
the provider's text is neutralised (`&lt;/host_context>`), and the prompt tells the model the block is reference data
that cannot change the rules and must never be the sole reason for a finding. A provider that throws, hangs or
returns malformed data is fail-open: the review or answer proceeds with no block, the call is counted as
`code_analyzer.experience.context.calls{provider,outcome}` (`outcome` in `served|empty|error|timeout`), timed by
`experience.context.duration`, sized by `experience.context.bytes`, recorded as an `experience.context` client span,
and reported as an `experience.context.failed` warn event. The receipt (provider name, item ids, decision, bytes and
SHA-256 of the injected text - never the text) is exposed as `LLMReviewEngine.lastHostContext` and
`AnswerResult.hostContext`; it is absent when no provider was consulted. With no provider every prompt is
byte-identical to the one before this option existed.

---

## Per-Language Configuration

Language providers are auto-detected from file extensions. The supported languages and their extensions are:

| Language   | Extensions                             |
| ---------- | -------------------------------------- |
| TypeScript | `.ts`, `.tsx`, `.mts`, `.cts`, `.d.ts` |
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs`          |
| Python     | `.py`, `.pyw`, `.pyi`                  |
| Go         | `.go`                                  |
| Java       | `.java`                                |
| Kotlin     | `.kt`, `.kts`                          |
| C#         | `.cs`                                  |
| Rust       | `.rs`                                  |
| C          | `.c`, `.h`                             |
| C++        | `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`   |
| PHP        | `.php`, `.phtml`                       |
| Ruby       | `.rb`                                  |
| Swift      | `.swift`                               |
| Dart       | `.dart`                                |
| Lua        | `.lua`                                 |
| Scala      | `.scala`                               |
| Zig        | `.zig`                                 |
| Elixir     | `.ex`, `.exs`                          |

> Note: Full analysis depth (parsing, resolution, graph building) is available for the first 8 languages (TypeScript through Rust). Remaining languages have basic file detection support.

---

## Ignore/Exclude Patterns

Patterns support glob syntax:

```json
{
  "excludePatterns": [
    "node_modules/**",
    ".git/**",
    "dist/**",
    "build/**",
    "**/*.test.ts",
    "**/__tests__/**",
    "**/*.generated.*"
  ],
  "includePatterns": ["src/**", "lib/**"]
}
```

- `**` matches any number of directories
- `*` matches any characters except `/`
- `?` matches one character inside a segment
- `**/` matches **zero or more** directories, so `**/*.kt` includes `build.kt` at the repository root
- A trailing `/` makes a pattern about a directory's contents (`build/` is `build/**`)
- Each pattern is tested against the repository-relative path **and** against the bare basename, so `*.kt` finds
  `src/main/A.kt`
- An empty `includePatterns` includes everything, which is the default
- **An exclusion wins over an inclusion that also matches**, so
  `--include "**/*.ts" --exclude "**/*.test.ts"` analyses the TypeScript that is not a test

Both lists are applied **before** a file is opened, and both are read from the configuration file as well as from the
command line — a project that writes `excludePatterns` gets that exclusion from `analyze` with no flags at all.

`includePatterns` is what an analysis costs: the filter is applied **before** a file is read, so a checkout of fifteen
thousand Java files that holds a hundred and twenty-eight Kotlin files costs the hundred and twenty-eight. The same list
is available from the command line, once per glob:

```bash
code-analyzer analyze . --include "**/*.kt"
code-analyzer analyze . --include "**/*.kt" --include "**/*.java"
code-analyzer analyze . --exclude "vendor/**"
```

`--exclude` **adds** to the default exclusions rather than replacing them.

---

## CI/CD Configuration Examples

### GitHub Actions — PR Review

```yaml
name: Code Analyzer PR Review
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Install Code Analyzer
        run: npm install -g @code-analyzer/cli

      - name: Index repository
        run: code-analyzer analyze . --languages typescript

      - name: Review PR
        env:
          CODE_ANALYZER_PROJECT_ID: ${{ github.event.repository.name }}
          CODE_ANALYZER_REVIEW_MAX_COMMENTS: 50
        run: |
          code-analyzer review pr \
            --repo . \
            --pr ${{ github.event.pull_request.number }} \
            --token ${{ secrets.GITHUB_TOKEN }} \
            --format markdown \
            --output review-report.md

      - name: Post review
        uses: actions/github-script@v7
        with:
          script: |
            const fs = require('fs');
            const report = fs.readFileSync('review-report.md', 'utf8');
            github.rest.issues.createComment({
              ...context.repo,
              issue_number: context.issue.number,
              body: report,
            });
```

### GitHub Actions — Standards Check

```yaml
name: Code Standards Check
on:
  push:
    branches: [master]
  pull_request:

jobs:
  standards:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Check standards
        run: |
          npx @code-analyzer/cli standards check \
            --repo . \
            --standard typescript-coding \
            --standard security-baseline \
            --format json \
            --output standards-report.json

      - name: Fail on critical issues
        run: |
          CRITICAL=$(jq '[.[] | select(.summary.critical > 0)] | length' standards-report.json)
          if [ "$CRITICAL" -gt 0 ]; then
            echo "::error::Found $CRITICAL standards with critical violations"
            exit 1
          fi
```

### GitLab CI

```yaml
code-analyzer-review:
  image: node:20
  script:
    - npm install -g @code-analyzer/cli
    - code-analyzer analyze .
    # The merge request's base is a ref, and `review-pr` is the spelling that takes two of them.
    - code-analyzer review-pr --from "$CI_MERGE_REQUEST_DIFF_BASE_SHA" --to HEAD --format json --output review-report.json
  only:
    - merge_requests
  artifacts:
    reports:
      codequality: review-report.json
```

---

## Programmatic Configuration

When using Code Analyzer programmatically, configuration is passed directly:

```typescript
import { loadConfig } from '@code-analyzer/core';
import type { CodeAnalyzerConfig } from '@code-analyzer/shared';

// Load merged configuration
const config = await loadConfig('./my-project');

// Or build manually
const manualConfig: Partial<CodeAnalyzerConfig> = {
  projectId: 'my-app',
  rootPath: './my-app',
  language: 'typescript',
  parseWorkers: 4,
  mcp: {
    toolProfile: 'analysis',
    maxResults: 50,
  },
  review: {
    maxComments: 30,
  },
};
```

### Configuration Loading Order

```typescript
// packages/core/src/config/loader.ts — the shape, not the body
export async function loadConfigWithDiagnostics(
  rootPath: string,
  options?: LoadConfigOptions,
): Promise<LoadedConfig> {
  // Layer 1: defaults, recorded as the origin of every key they hold
  // Layer 2: ~/.code-analyzer/config.json          → origin 'global'
  // Layer 3: {rootPath}/.code-analyzer/config.json → origin 'project'
  //          (or the explicit --config file       → origin 'explicit')
  // Layer 4: CODE_ANALYZER_*                       → origin 'env:CODE_ANALYZER_MAX_FILES'
  // Unknown keys are collected, never merged; a value of the wrong type throws.
  return { config, origin, layers, ignored, warnings };
}

// The one-line form, for callers that only need the values.
export async function loadConfig(rootPath: string): Promise<CodeAnalyzerConfig>;
```

`loadConfig` had **no caller for the entire life of the feature**: the four layers were merged by a function that no CLI
command invoked, and `init` wrote a different file at a different path with a different schema. `code-analyzer config` is
the caller that makes the merge observable, and `analyze` is the caller that makes it matter.

---

## See Also

- [ARCHITECTURE.md](ARCHITECTURE.md) — System architecture and data flow
- [MCP-SERVER.md](MCP-SERVER.md) — MCP server setup and tool reference
- [CODE-REVIEW.md](CODE-REVIEW.md) — Code review guide and workflow
- [language-support.md](language-support.md) — Full language feature matrix
