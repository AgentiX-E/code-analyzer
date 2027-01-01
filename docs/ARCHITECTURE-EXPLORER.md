# Architecture explorer — the workspace map that drills from repositories to symbols

**The user story.** I own several repositories (or services) that depend on each other. I want one file I can open from
disk, with no server, no CDN and no model call, that first shows me the semantic map — which repository depends on
which, and in which direction — and then lets me drill down at my own pace:
system → repositories/services → packages → files → symbols. Every box and every arrow must be traceable to a file
path from the topology that produced it.

**The command.** One invocation compiles the deterministic explorer from a cross-repository topology document and
writes one self-contained HTML file (plus an optional JSON model):

```bash
code-analyzer architecture explore \
  --topology tests/fixtures/cross-repo-coordination-real.json \
  --output r277-architecture-explorer.html \
  --json explorer.json \
  --title "Pallets workspace architecture" \
  --system-name "pallets workspace" \
  --commit frozen-fixture
```

When a checkout is available, pin the evidence to a commit so the map can be re-opened later:

```bash
code-analyzer architecture explore --topology topology.json -o map.html --json map.json \
  --commit 0123456789abcdef0123456789abcdef01234567 \
  --source acme/orders=checkouts/orders --source acme/inventory=checkouts/inventory

code-analyzer architecture verify --explorer map.json \
  --commit 0123456789abcdef0123456789abcdef01234567 \
  --source acme/orders=checkouts/orders --source acme/inventory=checkouts/inventory

code-analyzer architecture diff --before map-before.json --after map-after.json --json drift.json
```

`--topology` accepts either `{ "edges": [...] }` or the fixture envelope `{ "topology": { "edges": [...] } }`; each
edge carries `consumerRepo`, `providerRepo`, `kind` (`import` | `call` | `http` | `event` | `schema`), `symbols` and
optional `consumerFiles` / `providerFiles`. Malformed input is refused with exit code 2 and no partial page is written.
The command costs ¥0 and performs no network call and no model call.

## The model: facts, not pixels

`@code-analyzer/intelligence` exports the whole pipeline from one module,
`packages/intelligence/src/architecture/architecture-explorer.ts`:

| Stage    | Export                                            | What it guarantees                                                                                                                                                         |
| -------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compile  | `buildArchitectureExplorer(topology, options)`    | Builds the five-level tree and one relation per consumer-symbol → provider-symbol fact; every relation carries consumer and provider file evidence                         |
| Validate | `validateArchitectureExplorer(model)`             | A second, independent pass over the built model — fail-closed in the CLI via `assertValidArchitectureExplorer`                                                             |
| View     | `viewArchitecture(model, scope?)`                 | Returns the semantic view for any scope: child nodes, folded edges, external boundary nodes, upstream/downstream role summaries, leaf incident facts, breadcrumb and stats |
| Layout   | `layoutArchitectureView(view, options?)`          | Deterministic layered columns: upstream providers left, consumers right; no two nodes share a position; cycles terminate                                                   |
| Render   | `renderArchitectureExplorerHtml(model, options?)` | One self-contained HTML document whose script is driven only by an embedded `const DATA = ...` payload                                                                     |

**Three invariants** (the same ones CA-ARC states for the wider architecture layer):

1. **Facts are not produced by an LLM.** Nodes, relations, direction and kind all come from the deterministic topology
   compiler. The command has no model parameter.
2. **IDs are deterministic.** Node ID = `n` + first 16 hex of SHA-256(FQN); relation ID = `e` + first 16 hex of
   SHA-256(`source|target|kind`); view edge ID = `v` + first 16 hex of SHA-256 of its folded key. FQNs are built with
   reversible segment escaping (`_<hex>_` for non-identifier characters), so `9-svc/under_score` and `x/` round-trip
   without collisions.
3. **Evidence can be re-opened.** Every node and every relation names `{ "path": ... }` entries that came from the
   input topology's file lists; an edge without file lists falls back to `(unresolved)` rather than inventing a path.

**Five levels, one vocabulary.** `ARCHITECTURE_LEVELS` is
`system → repository → package → file → symbol`; `ARCHITECTURE_RELATION_LABELS` maps the five dependency kinds to the
user-facing semantic labels: `import → imports`, `call → calls`, `http → HTTP request`,
`event → subscribes to events`, `schema → validates schema`.

**Validation (G0) codes.** The validator reports `invalid-fqn`, `duplicate-fqn`, `duplicate-id`, `id-mismatch`,
`undeclared-kind`, `dangling-parent`, `containment-cycle`, `invalid-level`, `undeclared-relation-kind`,
`dangling-relation`, `missing-evidence`, and — since R-278 — `invalid-evidence-repo`, `invalid-evidence-commit`,
`invalid-evidence-hash`, `invalid-evidence-line`. The CLI refuses to write a page when any issue is reported; a
rendered page with no issues says `G0 valid`.

## The views: semantic first, then drill down

The root view is the **system view**: its nodes are repositories/services, the arrows between them are labelled with
the semantic relation label (for example `HTTP request` or `subscribes to events`) and a fact count, and the inspector
leads with the two questions a reader asks before opening anything:

- **Upstream (providers we depend on)** — repository, relation kinds and count.
- **Downstream (consumers that depend on us)** — repository, relation kinds and count.

Drilling into a repository shows its packages, and the folded edges to sibling packages or to explicit dashed
**external boundary nodes** (`external.<escaped-repo>`, not expandable). Drilling again shows files, then symbols. A
file view lists its symbols; a symbol view is a leaf and lists its **incident facts** in both directions with the
consumer and provider evidence paths. A breadcrumb trail returns to any ancestor, and the `↑ Up` button moves one level
up (disabled at the system root).

**Layout.** `layoutArchitectureView` ranks nodes along internal edges (provider left, consumer right) with a bounded
relaxation that terminates on cycles, places columns left to right and rows top to bottom with fixed gaps, and never
lets two nodes overlap. The layout is a pure function of the view — the same inputs produce the same coordinates.

**Self-contained SPA.** The page embeds the model, every drill-down view and every layout as one `const DATA = ...`
JSON payload, with `<` escaped to `\u003c` so a topology value cannot close the script tag. The page contains no
`http://` or `https://` string, no `<script src>`, no `<link href>` and no `fetch(`. Nodes are focusable
(`tabindex="0"`, `role="button"`) and respond to click, Enter and Space; edges, inspector rows, contents rows and
breadcrumbs are buttons driven by `data-drill`, `data-scope`, `data-edge`, `data-edge-row` and `data-fqn-row`.

## The frozen reading

`benchmarks/architecture-explorer-fidelity.json` is recomputed from the real two-repository fixture
(`tests/fixtures/cross-repo-coordination-real.json`: 49 real import edges between `pallets/flask` and
`pallets/werkzeug`) by `scripts/architecture-explorer-fidelity.ts`. `pnpm arch:explorer` checks the committed record; CI
runs it beside `arch:conformance`. The reading on 2026-12-16:

| Field                                                         |                                                                             Value |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------: |
| Input edges / repositories                                    |                                                                            49 / 2 |
| Nodes / relations / scopes / levels                           |                                                                169 / 77 / 169 / 5 |
| Validation issues                                             |                                                                                 0 |
| Edge precision / recall / F1                                  |                                                                         1 / 1 / 1 |
| Evidence recall / precision                                   |                                                                             1 / 1 |
| Semantic role accuracy                                        |                                                                                 1 |
| Scope coverage / breadcrumb integrity                         |                                                                             1 / 1 |
| Layout overlaps                                               |                                                                                 0 |
| Deterministic render / external URLs                          |                                                                           yes / 0 |
| HTML size / SHA-256                                           | 395934 bytes / `360afde6e7d7098abd360f7767bff0f2c4fdd5d092ac960ca819457b7c653386` |
| Evidence entries / located / reopenable (3-service workspace) |                                                                      22 / 22 / 22 |
| Tamper detected by `architecture verify`                      |                                                                               yes |
| Drift added / removed relations (controlled next revision)    |                                                                           +1 / -1 |
| Drift round-trip empty                                        |                                                                               yes |

The HTML bytes and SHA-256 were refreshed in R-283 when the browser gate found and removed a dead hidden
`#scope-title` span that `renderInspector` destroyed before `render` assigned to it, raising an uncaught TypeError on
every render. They moved again in R-395 to **395,934 bytes / `360afde…`** when the five-stage panorama and the
interactive viewer were embedded: shared evidence locators are pooled once in `ev` and referenced by index, fixed
`220 × 58` layout boxes are omitted and filled back by the page and `decodeArchitecturePayload`, and the page stays
under `ARCHITECTURE_EXPLORER_HTML_BUDGET` = 400,000 bytes. Earlier EVAL-CONTRACT entries keep the hash they recorded at
their round; the current reading is the one above and is recomputed by `pnpm arch:explorer`.

**What the metrics mean and what they do not.** Edge precision/recall compare the distinct
(consumer repo, provider repo, kind) pairs in the model with the pairs in the input topology; evidence recall is the
mean share of an input edge's listed consumer/provider files present in the matching relations' evidence;
evidence precision is the share of relation evidence paths that exist in the input file universe; role accuracy
compares each repository's upstream/downstream role signatures with the ones derived directly from the topology. All
of these are **fidelity to the input facts** on a two-repository Python fixture — not a recovery benchmark against a
human gold partition or a multi-language corpus. `ARC-F1`'s MojoFM, Boundary-F1 and DriftF1 components require a gold
partition, a boundary gold and a paired-commit corpus, and are deliberately **not** claimed here (see below).

## How this relates to the research and the competitors

The design was fused from three sources: the deep-study attachment (CA-ARC in
`code-analyzer-docs/planning/design-architecture-explorer-2026-12-16-r277.md`), the latest source of
`likec4/likec4` and `tt-a1i/archify`, and the online literature.

- **LikeC4's `skills/code-to-likec4/`** (main `e8c39095`, 2026-12-14) already does deterministic
  scan → group → emit → validate with fail-closed FQN rules and a `proposals[]` list that is never auto-added. What it
  does not do — and what this explorer does — is carry schema-level evidence per edge, semantic upstream/downstream
  roles, and drill-down navigation as one embedded model. The `proposals[]` discipline matches our invariant that
  facts (and topology mutations) are never produced by an LLM.
- **Archify v3.3.5** (main `694919b8b402`) contributes the delivery discipline: typed JSON IR, `finalize` gates,
  receipts, repository/commit pinning and drift verification. This round adopts the IR + second validation pass +
  deterministic-hash + corpus-replay parts (G0 and the fidelity record); it does not vendor Archify or claim its
  browser gate.
- **Literature**: the EMSE 2025 static-analysis SAR comparison (DOI `10.1007/s10664-025-10686-2`, replication
  `M3SOulu/EMSE2025SAR-Replication`) reports executable tools reaching F1 0.86 singly and 0.91 combined, and is the
  reason a single edge-F1 on one fixture is not a leaderboard claim; SemRef reports MoJoFM 0.3935 → 0.6684 with LLM
  semantic hints (not adopted: facts stay model-free by invariant 1); PolyEats provides a multi-language microservice
  SAR benchmark; AACR-Bench (arXiv 2601.19494, Hugging Face `Alibaba-Aone/aacr-bench`) scores review findings, not
  architecture recovery, and is kept as the review board axis rather than mixed into architecture quality.

## Gates and honest limits

- **Delivered across R-277..R-280**: G0 schema validation (second pass, fail-closed in the CLI), path-level evidence
  with commit pin, line and content SHA-256 (R-278), determinism (byte-identical repeat), self-contained SPA, semantic
  roles before drill-down, fidelity record checked in CI, independent checkout corroboration (R-279), live workspace
  compilation via `--workspace` that feeds the topology and evidence roots directly (R-280), and the read-only
  `explore_architecture` MCP tool answering the same map over the agent surface (R-280).
- **Delivered in R-281**: recovery scoring against physical-boundary gold — MoJoFM and Boundary-F1 with a deterministic
  bootstrap 95 % interval, recomputed by `pnpm arch:explorer` (controlled proxy: 39 files, MoJoFM 0.342105, Boundary-F1
  0.831169; see below).
- **Delivered in R-282**: dual deterministic projection of the same explorer model into validated LikeC4 sources and
  an Archify architecture diagram (JSON IR v1), with `architecture project` and a CI-recomputed projection record.
- **Delivered in R-283**: the G5 browser gate — the rendered page is measured in a real Chromium at four viewports
  (1440x900, 1024x768, 768x1024, 390x844) for page/panel overflow, node overlap, console errors, external requests
  and a real pointer drill-down to depth 4; a committed record is drift-checked by `pnpm arch:browser-gate` in CI, and
  a missing browser is recorded as explicit `skipped`, never as `pass`. The gate found a real renderer bug (an
  uncaught TypeError on every render from a hidden span destroyed by the inspector's `innerHTML`), now fixed.
- **Delivered in R-284..R-286**: the full recovery metric suite with a curated semantic gold and a polyglot eleven-language
  corpus (§R-284), paired-commit DriftF1 against the real repository tree diff with a second deterministic recovery
  algorithm (§R-285), and lifecycle-aware drift that separates a file's on-disk lifecycle from its relation-graph
  participation using a fail-closed repository inventory (§R-286).
- **Delivered in R-287**: the web dashboard `Architecture` tab over the same shared compiler
  (`POST /api/v1/architecture/explore`), an independently derived Python-AST relation-drift gold with a frozen DriftF1
  of 0.980392 on the real release pair, and service-level dependency recovery scored by the PolyEats benchmark's own
  official grader (F1 0.985294 against its official naive baseline 0.5).
- **Not yet delivered**: multi-annotator adjudicated semantic gold and the EMSE 2025 tool-comparison corpora beyond
  PolyEats. These remain named gaps rather than claims.

## Evidence you can re-open (R-278)

A path alone cannot prove a fact after the checkout moves. Every evidence entry now carries `repo` and, once located,
`commit` (40-hex), `line` (1-based line of the probe symbol, or `null` for a file-level fact) and `contentSha256`.

- `createWorkspaceEvidenceReader({ repo: dir })` reads one checkout per repository and refuses absolute paths, `..`
  segments and anything outside its root.
- `locateArchitectureEvidence(model, { commit, reader })` pins each entry; entries whose file is missing stay
  unlocated and are returned as `unresolved` gaps. The CLI with `--source` fails closed on any gap and re-verifies
  before writing.
- `verifyArchitectureEvidence(model, { commit, reader })` re-opens each entry and reports `unlocated`,
  `commit-mismatch`, `missing-file`, `content-sha256-mismatch` or `line-out-of-range`.
- The inspector shows `repo:path:line @contentHash8` for located evidence; the page still has no network string.

## Drift between two revisions (R-278)

`diffArchitectureExplorers(before, after)` compares two validated explorers and emits deterministic added/removed
nodes, added/removed relations, and conservative moves: a file or symbol is reported as moved only when its
`(kind, name, repository)` is unique among removals and additions; otherwise it is reported as remove + add.
`architecture diff --before --after [--json]` prints the one-line summary and writes the drift document. The frozen
record measures this on a controlled next revision of the three-service workspace (`+1` HTTP edge, `-1` event edge,
`+1` node, `-3` nodes, `0` moves, round-trip empty).

## Independent corroboration and the conflict queue (R-279)

A topology is one parser's reading. `architecture reconcile` asks the checkouts a second, independent question and
reports where the two answers disagree:

```bash
code-analyzer architecture reconcile --topology topology.json \
  --source acme/orders=checkouts/orders --source acme/inventory=checkouts/inventory \
  --source acme/ledger=checkouts/ledger --json differential.json --html reconciliation.html
```

`scanArchitectureSources(roots)` reads `package.json` dependency names, module imports (`call` when an imported
symbol is invoked, `import` otherwise, including side-effect imports and `require`), HTTP(S) endpoint literals whose
host label names a sibling service, and JSON Schema `$ref` paths that resolve to an existing file inside another
declared repository. Nothing in the scanner reads the topology. `compareArchitectureOracle` then classifies every
disagreement as `topology-only`, `source-only` or `kind-mismatch`, keeps every marker as
`repo:path:line (parser probe)`, and sorts the queue deterministically. The command exits 2 while the queue is
non-empty, so a CI job fails until each discrepancy is either explained in the topology or fixed in the checkout;
the rendered SPA is self-contained with no network string, and the embedded payload escapes `<`.

On the frozen three-service workspace the differential reads topology facts 4, derived facts 4, corroborated 3
(75.0 %), queue 2 (`kind-mismatch` on the broker-mediated `event`, `source-only` on the undeclared `@acme/ledger`
manifest dependency). Markers are textual candidates, not type-checked bindings; that is why discrepancies are
queued for review instead of rewriting facts, and why `topology-only` is the honest class for contracts that live in
a message broker rather than in source.

## From a workspace declaration straight to the map (R-280)

`architecture explore` no longer needs a hand-written topology document. Given one or more
`--workspace <repo>=<directory>` declarations it parses each declaration, checks that the directory exists (a missing
directory, a file, a duplicate repository or a mixed `--source` fails closed before anything is written), and runs the
repository indexer over the absolute checkout paths to derive the cross-repository topology. The same checkouts are the
evidence roots: with `--commit <40-hex sha>` every derived entry is pinned and reopened for verification before the
page is written; without a commit the summary records `commit: null` and evidence stays unlocated rather than
invented. `--topology` and `--workspace` are mutually exclusive, and neither is a refusal.

```bash
code-analyzer architecture explore   --workspace acme/orders=checkouts/orders   --workspace acme/inventory=checkouts/inventory   --workspace acme/ledger=checkouts/ledger   --commit 0123456789abcdef0123456789abcdef01234567   --output map.html --json map.json
```

The same compiler is exposed to agents as `explore_architecture` on the MCP surface. It accepts the topology object
(never a filesystem path), optional `title`, `systemName`, `commit` and `format` in `summary | view | html`, runs the
shared parser (`parseArchitectureTopologyValue`), builds and validates the model, and returns the summary, any
drill-down scope view or the identical self-contained HTML page. It is read-only under the `analysis` profile — a
`scout` client neither sees it nor may call it — uses no store, no network and no model call, and was verified over a
linked in-memory MCP transport as well as in-process. On the controlled three-service workspace the CLI compiles 3
repositories and 2 import relations (the fixture's inventory→ledger import plus an orders→ledger import injected in
the E2E scratch copy), pins and reopens 10/10 evidence entries, refuses a one-byte tamper with exit 2, and the MCP
summary and every level 0..4 view equal the CLI model. Acceptance is in `docs/EVAL-CONTRACT.md` §314.

### One model, two entry points

The same compiled model answers two audiences without a second analyser. The two entry points are:

1. **CLI**: `code-analyzer architecture explore` (with `--topology` or `--workspace`, `--output`, `--json`, `--source`,
   `--commit`), plus the `verify`, `diff` and `reconcile` follow-ups. This is the human/CI surface.
2. **MCP tool**: `explore_architecture` (`packages/mcp/src/tools/architecture-explorer.ts`), read-only under the
   `analysis` profile and invisible to `scout`, taking the topology object (never a filesystem path) and returning
   `summary`, a `scope` view or the self-contained HTML page. This is the agent surface.

Both run the identical pipeline: `parseArchitectureTopologyValue` → `buildArchitectureExplorer` →
`validateArchitectureExplorer` / `assertArchitectureModelValid` → `viewArchitecture` →
`renderArchitectureExplorerHtml`. The agent-surface E2E asserts the MCP summary, every level 0..4 scope view and the
HTML answer are field-equal to the CLI model, so a future web tab reuses the same model rather than becoming a third
implementation.

## Recovery against physical-boundary gold (R-281)

`architecture-recovery.ts` measures whether the recovered file communities agree with how the checkouts are physically
organised. The gold partition is derived from the model's own file → package parents (directory layout); the recovered
partition comes from deterministic weighted label propagation over a canonical file coupling graph built from relation
evidence. Two standard measures are reported:

- **MoJoFM** = `1 - (N - maximum weight bipartite matching between cluster intersections) / (N - 1)`.
- **Boundary-F1** over every unordered pair of files: gold boundary = different package, predicted = different
  recovered community.

A deterministic bootstrap over files (mulberry32, 200 resamples, fixed seed) reports 95 % percentile intervals. On the
real Pallets fixture the frozen reading is 39 files, 49 couplings, 11 gold packages, 8 recovered communities,
MoJoFM 0.342105 (0.342105–0.526316) and Boundary-F1 0.831169 (0.773006–0.880632), deterministic `true`; on the
controlled three-service workspace it is 6 files / 3 packages / 2 communities / MoJoFM 0.6 / Boundary-F1 0.761905.
The gold is physical layout rather than a human semantic gold, so this is a controlled proxy and not a leaderboard
claim; acceptance is in `docs/EVAL-CONTRACT.md` §315.

## Dual projection: LikeC4 and Archify from the same model (R-282)

The explorer is the single source of truth; LikeC4 and Archify are delivery formats. `architecture project` reads the
explorer JSON written by `architecture explore --json`, re-runs the explorer validator, projects it with a
deterministic pure function, validates the result fail-closed against the target contract, and only then writes files:

```bash
code-analyzer architecture explore --topology topology.json --json explorer.json --output map.html
code-analyzer architecture project --explorer explorer.json --format likec4 --output likec4/
code-analyzer architecture project --explorer explorer.json --format archify --output archify.json
```

- **LikeC4** (`spec.c4` / `model.c4` / `views.c4`): the five-level FQN tree maps one-to-one onto nested elements
  (`system`, `container`, `component`; a file with symbol children is a container, a leaf file and every symbol are
  components). Relation kinds map `import → imports`, `call → calls`, `http → http`, `event → event`,
  `schema → schema`, all declared in `spec.c4`; every relation carries its first evidence locator as a comment.
  Identifiers are sanitised against the DSL reserved words and prefixed with `x` when they would start with a
  non-letter, because the upstream parser rejects underscore-led FQN segments (`likec4` 1.38.1).
- **Archify** (JSON IR v1): components are packages (falling back to repositories, then the system root), one `region`
  boundary per repository, connections aggregated from explorer relations between the projected ancestors of both
  ends with a ` (count)` suffix when several symbolic relations collapse to one edge, and up to three sorted source
  references per component. `layout` is `{ "mode": "auto" }` and `meta.output` is a validated portable POSIX-relative
  HTML path.

On the real Pallets fixture the frozen `projection` section of `benchmarks/architecture-explorer-fidelity.json`
reports 169 LikeC4 elements / 77 relationships / 0 structural issues and 11 Archify components / 2 boundaries / 15
connections / 0 structural issues, byte-identical across repeated projections. The emitted LikeC4 directory was
validated by `likec4` 1.38.1 (`npx likec4@1.38.1 validate`, exit 0, 0 warnings/errors) and the Archify JSON validated
against `archify` schema v1 (commit `694919b8b402`, JSON Schema draft 2020-12, 0 errors). Acceptance is in
`docs/EVAL-CONTRACT.md` §316.

## Browser viewport gate (G5, R-283)

The SPA is rendered for the real Pallets fixture and opened in a real Chromium through the DevTools protocol at four
viewports — desktop 1440x900, laptop 1024x768, tablet 768x1024 and mobile 390x844. The gate
(`scripts/architecture-browser-gate.ts`) uses only Node 22 built-ins (`fetch`, `WebSocket`, `child_process`): no new
dependency, no LLM, no network. It measures:

- **Page and panel geometry**: `documentElement.scrollWidth` against `innerWidth`; every header, toolbar, inspector
  and panel card must stay inside the viewport horizontally.
- **Diagram geometry**: every SVG node must have positive size and no pair may overlap at the rendered size.
- **Real pointer drill-down**: a mouse press and release at the centre of the first expandable node, after checking
  `elementFromPoint` actually hits that node, repeated until the breadcrumb stops deepening (depth 4 on the fixture).
- **Runtime cleanliness**: uncaught exceptions, console errors and error log entries must be zero; the self-contained
  page must issue no request beyond its own document.

Findings and contract:

| Viewport |     Size | pageScrollWidth | panelOverflow | nodes | overlaps | drillDepth | consoleErrors | externalRequests |
| -------- | -------: | --------------: | ------------: | ----: | -------: | ---------: | ------------: | ---------------: |
| desktop  | 1440x900 |            1425 |             0 |     2 |        0 |          4 |             0 |                0 |
| laptop   | 1024x768 |            1009 |             0 |     2 |        0 |          4 |             0 |                0 |
| tablet   | 768x1024 |             753 |             0 |     2 |        0 |          4 |             0 |                0 |
| mobile   |  390x844 |             390 |             0 |     2 |        0 |          4 |             0 |                0 |

The first live run failed with four uncaught exceptions per viewport: `render()` threw
`TypeError: Cannot set properties of null (setting 'textContent')` because the hidden `#scope-title` span lived inside
`#inspector`, whose `innerHTML` is replaced by `renderInspector` before `render` assigned to the span. The dead span
and assignment were removed; the frozen HTML size/hash moved from 388931/`cd0903…` to
388823/`91c259…` (and to 395934/`360afde…` in R-395 after the walkthrough was embedded), and the gate now passes
with zero console errors at every viewport. The gate record
`benchmarks/architecture-browser-gate.json` stores the four observations, zero issues, the browser identity and the
summary; `pnpm arch:browser-gate` recomputes the live record and compares the machine-independent projection
(`browserGateComparable`), so a Chrome version difference between a laptop and the CI runner does not fail while any
geometry, drill, console or network change does. When no Chromium/Chrome executable is found (checked through
`CHROMIUM_EXECUTABLE`, `CHROME_BIN`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE`, standard install paths and the Playwright
browser cache), the gate records `skipped` with a reason and exits 0 — it never reports `pass` without a browser.
CI runs `pnpm arch:browser-gate` beside `pnpm arch:explorer`. Acceptance is in `docs/EVAL-CONTRACT.md` §317.

## The walkthrough: five-stage panorama and embedded viewer (R-395)

The same page now opens with two interactive presentations of the same architecture model, built before the
drill-down unless `walkthrough: false`:

- **Panorama** (`packages/intelligence/src/diagram/panorama.ts`): one scene scanned over five stages (L0 System →
  L4 Symbols) in one coordinate space under one set of node ids, five rail buttons, Prev / Next / Play, an
  `aria-live` caption with fact chips, a 640 ms CSS camera tween over `transform`, 2.5 s autoplay with pause,
  ArrowLeft / ArrowRight / Space on the focused figure, `#stage=3` restored on reload (foreign hash parameters
  kept) and reduced motion cutting instead of tweening. Captions come from the same `viewArchitecture` compiler as
  the explorer (`2 repositories · 77 relations · 1 cross-repository edge` at L0; `check_password_hash calls
security.py/check_password_hash` at L4). Rows over 8 collapse into `+N more`, the scene stays ≤ 48 nodes and the
  rendered SVG is checked against 300 SVG elements; the inline script is 5,199 B against a 9,000 B budget and has
  no network, `eval` or `import`.
- **Viewer** (`architectureDiagram` in `packages/intelligence/src/diagram/architecture.ts` +
  `renderDiagramViewer`): the root scope view compiles into the shared `DiagramSpec` with its dependency columns as
  levels, edges carrying count, label and `file:line` evidence; the 14 controls, SVG export without a script and 2×
  PNG export work inside the explorer page in ink theme.
- **Payload budget**: `const DATA` keeps the explorer views, pools evidence in `ev`, stores indices on edges and
  incidents and drops repeated box sizes; `decodeArchitecturePayload` resolves indices and restores
  `220 × 58` boxes for consumers, and `ARCHITECTURE_EXPLORER_HTML_BUDGET` (400,000 bytes) is asserted by the unit
  suite and the browser gate (395,934 B on the fidelity fixture, 391,708 B on the walkthrough fixture).

Verification: `scripts/walkthrough-browser-gate.ts` builds the page with `architecture explore` over the committed
fixture, opens it in Chromium over `file://` and measures **18 checks** — page and script budgets, five stages with
captions/facts/visible counts/`display`, Prev/Next and disabled ends, keyboard arrows and Space, autoplay advance
and pause, camera tween (0.64 s, moved and rescaled), `#stage=3` reload, foreign `keep=yes` preserved, reduced-motion
cut, embedded viewer 14 actions, next step, SVG export parses with zero `<script>`, PNG raster, console errors 0,
external requests 0. The committed record is `benchmarks/walkthrough-browser-gate.json` (Chrome 156.0.8078.79, pass,
`htmlBytes` 391,708, `panoramaScriptBytes` 5,199, `viewerScriptBytes` 20,550); CI runs
`pnpm walkthrough:browser-gate`. Acceptance is in `docs/EVAL-CONTRACT.md` §461.

## Recovery metrics, curated semantic gold and polyglot corpus (R-284)

The recovery evaluator now reports the full metric family used in the architecture-recovery literature, alongside a
deterministic failure taxonomy:

- **MoJoFM** (Move/Join distance, optimal bipartite matching) and **Boundary-F1** (every unordered file pair), as before.
- **a2a** (Le et al. 2015): `1 - mto(A, B) / (aco(A) + aco(B))` with `aco = N + k` and `mto = (N - matched) + |kA - kB|`
  for partitions over the same files.
- **c2c coverage** (Le et al. 2015) at overlap thresholds 0.66 and 0.50: `|c ∩ g| / max(|c|, |g|)`.
- **ARI** (Hubert & Arabie 1985) and **NMI** (arithmetic-mean normalisation, Strehl & Ghosh 2002).
- **Failure taxonomy**: each file is classified `matched`, `split` (gold cluster spans recovered communities), `merge`
  (recovered community mixes gold clusters) or `split-merge`; counts sum to the file count.

`semanticGoldPartition(model, document)` builds a fail-closed gold partition from a document that must cover every file
exactly once. `tests/fixtures/architecture-semantic-gold.json` partitions the 39 Pallets files into ten modules by
documented responsibility (single curator; inter-annotator agreement not measured; rationale and provenance are in the
file). `tests/fixtures/architecture-multilingual/` is a controlled six-repository workspace with 18 real-syntax files
covering all eleven priority languages (Java, JavaScript, TypeScript, Python, Groovy, XML, YAML, JSON, Kotlin, Swift,
ArkTS) and 15 relations across all five relation kinds; the delivered CLI pins and reopens 77/77 evidence entries at a
commit and refuses a one-byte ArkTS tamper with exit 2.

Frozen reading from `benchmarks/architecture-explorer-fidelity.json`:

| corpus / gold                     | files | gold / recovered clusters | MoJoFM | Boundary-F1 |    a2a | c2c@0.66 | c2c@0.50 |      ARI |    NMI | failures |
| --------------------------------- | ----: | ------------------------: | -----: | ----------: | -----: | -------: | -------: | -------: | -----: | -------- |
| Pallets physical boundary         |    39 |                      11/8 | 0.3421 |      0.8312 | 0.7113 |        0 |    0.375 | -0.00083 | 0.3606 | 0/0/5/34 |
| Pallets curated semantic gold     |    39 |                      10/8 | 0.3158 |      0.8634 | 0.7083 |        0 |    0.375 |  0.03332 | 0.4223 | 0/0/1/38 |
| Polyglot corpus physical boundary |    18 |                      15/4 | 0.2353 |      0.8397 | 0.5636 |        0 |     0.25 |  0.00925 | 0.5691 | 0/0/14/4 |

Acceptance is in `docs/EVAL-CONTRACT.md` §318.

## Paired-commit DriftF1 and a second recovery algorithm (R-285)

`architecture-drift-score.ts` scores a compiled drift against an independent gold expressed in `repository|path` file
identities: `fileDriftFacts` resolves added/removed/moved file nodes, and `scoreArchitectureDriftF1` reports
precision/recall/F1 per operation and overall plus the unexpected and missed facts. The fixture
`tests/fixtures/architecture-drift-corpus.json` is a real release pair — pallets/flask 2.2.5 + pallets/werkzeug 2.3.8
to flask 3.0.3 + werkzeug 3.0.3 — indexed from extracted release tarballs; gold is the repository tree diff projected
onto the modelled file universe (42 files), with same-repository unique same-basename relocations paired as moves.

Frozen reading (`benchmarks/architecture-explorer-fidelity.json`): gold 1 added / 0 removed / 1 moved; predicted 3 / 2
/ 1; TP 2, FP 4, FN 0; precision 0.333333, recall 1, F1 0.5; identical-model drift empty; deterministic. The four
false positives are `debughelpers.py` and werkzeug `sansio/response.py` (existing in both trees, joined the relation
graph) and `tests/test_cli.py` / `tests/test_testing.py` (existing in both trees, left the relation graph): file-node
drift conflates lifecycle with relation-graph participation, which is the named root cause for the below-target 0.5.

`recoverCommunitiesByModularity` adds deterministic Louvain modularity optimisation as `algorithm: 'modularity'` on
`measureArchitectureRecovery`, alongside `modularityFromLabels`. Label propagation stays the default; the frozen
`recoveryAlgorithms` comparison is:

| corpus / gold     | algorithm         |   MoJoFM | Boundary-F1 |       ARI |      NMI | modularity |
| ----------------- | ----------------- | -------: | ----------: | --------: | -------: | ---------: |
| Pallets physical  | label propagation | 0.342105 |    0.831169 | -0.000831 | 0.360630 |   0.451088 |
| Pallets physical  | modularity        | 0.289474 |    0.857592 |  0.005413 | 0.385008 |   0.460111 |
| Pallets semantic  | label propagation | 0.315789 |    0.863422 |  0.033319 | 0.422290 |   0.451088 |
| Pallets semantic  | modularity        | 0.368421 |    0.894136 |  0.071688 | 0.450397 |   0.460111 |
| Polyglot physical | label propagation | 0.235294 |    0.839695 |  0.009251 | 0.569123 |   0.593333 |
| Polyglot physical | modularity        | 0.235294 |    0.895307 | -0.036440 | 0.632223 |   0.637778 |

Acceptance is in `docs/EVAL-CONTRACT.md` §319.

## Lifecycle-aware drift with a repository file inventory (R-286)

`architecture-lifecycle.ts` defines an `ArchitectureFileInventory` — the sorted, unique `repository|path` identities of
every regular file outside `.git` in the checkouts at one revision — with two entry points:

- `collectWorkspaceFileInventory({ repo: checkoutDir, ... })` walks one checkout per repository (skipping `.git` and
  non-regular entries such as symlinks), validates each repository name and directory, and returns the deterministically
  sorted inventory.
- `parseArchitectureFileInventory(document)` parses a stored inventory fail-closed: wrong version, non-array or
  non-string entries, malformed identities (missing repository or path, extra `|`, absolute or backslash paths, empty
  or `.`/`..` path segments) and duplicate identities are all refused with named messages.

`diffArchitectureExplorers(before, after, options)` now accepts `{ beforeInventory, afterInventory }` (both or neither;
one side alone throws, and an inventory that does not cover every file node the explorer models throws with the missing
identity). When supplied, the drift document gains a `files` section that separates two phenomena the model-space node
lists conflate:

- `added` / `removed` / `moved`: files created, deleted or cleanly relocated on disk (old path absent from the after
  inventory, new path absent from the before inventory).
- `graphEntered` / `graphLeft`: files present in both inventories that entered or left the relation graph the explorer
  models.

A conservative model-space move that is not a clean rename on disk falls back to the corresponding lifecycle or
participation facts instead of claiming a relocation. The model-space `nodes` lists remain complete and unchanged for
existing callers; `files` is `null` when no inventories are supplied, so the legacy model-space semantics and the
one-line summary are byte-identical without inventories. With inventories, `summarizeArchitectureDrift` appends a second
line: `File lifecycle: +1 -0 ~1 (graph entered 2 / left 2)`. `architecture explore --workspace|--source ... --inventory
<file>` writes the checkout inventory; `architecture diff --before-inventory <file> --after-inventory <file>` compiles
the lifecycle-aware drift, and `fileDriftFacts` prefers the lifecycle facts when the drift carries them.

Frozen reading on the real release pair (`tests/fixtures/architecture-drift-corpus.json`, 42 modelled files; the
fixtures now record the real before/after checkouts' inventories — 564 and 560 files across flask + werkzeug):

| reading                     | predicted add/remove/move |  TP |  FP |  FN | precision | recall |  F1 |
| --------------------------- | ------------------------- | --: | --: | --: | --------: | -----: | --: |
| model-space (no inventory)  | 3 / 2 / 1                 |   2 |   4 |   0 |  0.333333 |      1 | 0.5 |
| lifecycle-aware (inventory) | 1 / 0 / 1                 |   2 |   0 |   0 |         1 |      1 |   1 |

The four model-space false positives are now reported as participation facts rather than errors: `debughelpers.py` and
werkzeug `sansio/response.py` are `graphEntered`; `tests/test_cli.py` and `tests/test_testing.py` are `graphLeft`. The
lifecycle drift repeats byte-identically and the identical-model diff stays empty. One `architecture explore` E2E also
pins the polyglot fixture's 18-file inventory collected through the delivered CLI.

Acceptance is in `docs/EVAL-CONTRACT.md` §320.

## The web dashboard tab (R-287)

`POST {apiPrefix}/architecture/explore` (`packages/server/src/routes/architecture.ts`, mounted in `createServer` beside
the graph routes) accepts `{ topology, title?, systemName?, commit? }` and returns `{ html, summary }`. It calls the
same compiler the CLI and the MCP tool call — `parseArchitectureTopologyValue` → `buildArchitectureExplorer` → a second
`validateArchitectureExplorer` pass → `renderArchitectureExplorerHtml` — and maps every failure (non-object body,
missing topology, non-string or empty overrides, validation issues) to HTTP 400 `INVALID_TOPOLOGY` with the parser or
validator message. The summary reports `title`, `root`, `commit`, `nodes`, `relations`, `scopes`, `levels`, `issues`
and `rootChildren`.

`packages/web/src/components/ArchitecturePanel.tsx` is the seventh dashboard tab. It parses the textarea JSON locally
before any request, posts through `exploreArchitecture`, renders one chip per summary count, and embeds the returned
page in `<iframe sandbox="allow-scripts" srcDoc={html}>`; a failed compile clears the previous result and announces the
error with `role="alert"`. The E2E case `a-dashboard-client-compiles-the-shared-explorer-model` starts the delivered
server on a real port, posts the committed multilingual topology and asserts the response HTML is byte-identical to
`renderArchitectureExplorerHtml`, then pins the 400 refusal. Acceptance is in `docs/EVAL-CONTRACT.md` §321.

## Independently derived relation-drift gold (R-287)

R-286 scored file lifecycle against a real tree inventory, but relation drift was still read only through the model's
own space. `scripts/architecture-relation-drift-oracle.py` adds a second, independent reading: it parses only the real
flask/werkzeug checkouts with the Python standard library `ast` module, resolves `from werkzeug... import <symbol>`
with aliases expanded against `src/`, repository root and `lib/`, and writes
`tests/fixtures/architecture-relation-drift-gold.json` (65 before / 74 after facts with full provenance).
`architecture-drift-score.ts` parses that gold fail-closed, keys each fact by
`consumerRepo|consumerPath|providerRepo|providerPath|symbol|kind`, and determines consumer and provider from the
longest repository prefix of the relation FQN (evidence order is `repo|path`-sorted and previously swapped the roles).
`pnpm arch:explorer` recomputes the reading:

| kind    | gold | predicted |  TP |  FP |  FN | precision | recall |       F1 |
| ------- | ---: | --------: | --: | --: | --: | --------: | -----: | -------: |
| added   |   17 |        17 |  17 |   0 |   0 |         1 |      1 |        1 |
| removed |    8 |         9 |   8 |   1 |   0 |  0.888889 |      1 | 0.941176 |
| overall |   25 |        26 |  25 |   1 |   0 |  0.961538 |      1 | 0.980392 |

The one unexpected fact is `removed:…tests/test_testing.py…src/werkzeug/__init__.py|__init__.py|import`: the model
reports a module-level symbol as removed while the AST gold counts explicit imported symbols only. Deterministic true.

## Service-level recovery on PolyEats (R-287)

`service-graph-recovery.ts` recovers a service graph from deployment manifest bindings plus source literals without an
LLM: compose `KEY=VALUE` bindings map environment variables to sibling services (URL host, `host:port`, or a bare name
for `_HOST` variables); sources are scanned for variable references, HTTP URLs and `host:port` literals; every edge
carries `{ kind, path, line, probe }` markers from `manifest-env`, `literal-url` or `literal-host-port`.
`scripts/architecture-polyeats.ts` stages the SHA-256-pinned PolyEats v0.5.4 snapshot and dataset, recovers twice for
determinism, scores with a TypeScript mirror of the benchmark's default grader protocol, and cross-checks both the
submission and the official naive baseline with the real `grading/grader/grader.py`. Frozen reading in
`benchmarks/architecture-polyeats.json` (25 services, 67 edges, 18 bindings, markers 54/24/1): correct 67 / missing 2 /
additional 0, precision 1, recall 0.971014, F1 0.985294 against the official baseline 23 / 46 / 0, F1 0.5 (ΔF1
+0.485294). The two missing pairs are external stubs outside the repository. `pnpm arch:polyeats` recomputes the
record in CI. Acceptance is in `docs/EVAL-CONTRACT.md` §321.
