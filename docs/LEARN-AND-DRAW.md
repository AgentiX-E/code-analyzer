# Learn and draw

> **教** (teach) and **画** (draw): a newcomer can read a cited, deterministic tour of a repository, a file, a symbol and
> its language concepts — and a diagram of the path is compiled from the same graph facts, drawn as a self-contained
> SVG, and paced by a bounded motion plan. **Nothing on this path calls a model by default, and no figure on any
> leaderboard moves.**

The plan this document records is `code-analyzer-docs/planning/2027-01-01-teach-and-draw-plan.md` (steps S01–S19).
Landed in R-393: **S01–S03** (`DiagramSpec` v2, layout, motion, SVG), **S07–S11** (tour planner, file lessons,
concept cards, facts-to-prose contract, CLI `learn`, three MCP tools, single-file HTML) and **S12** (Web Learn tab and
onboarding). Landed in R-394: **S04 — the interactive diagram viewer**: fourteen controls, fourteen keys, pointer and
keyboard parity, exports (SVG with citation metadata, 2× PNG), a state link in the hash and a browser gate of **25
checks** in a real Chromium (`benchmarks/diagram-viewer-gate.json`). Landed in R-395: **S05 — the five-stage
panorama** (one coordinate space, one set of node ids, a 640 ms camera tween, rail / buttons / keyboard, 2.5 s
autoplay with pause, `#stage=` deep link, reduced motion, 48-node / 8-row / 300-element budgets, inline script
5,199 B ≤ 9,000) and **S06 — explorer integration**: the architecture explorer hosts the panorama and the
interactive viewer above its drill-down, pools evidence and drops fixed box sizes so the whole self-contained page
stays under `ARCHITECTURE_EXPLORER_HTML_BUDGET` = 400,000 bytes (395,934 B on the fidelity fixture, 391,708 B on
the walkthrough fixture), and a new browser gate measures **18 checks** in a real Chromium
(`benchmarks/walkthrough-browser-gate.json`). Landed in R-396: **S09 — the language atlas and the project glossary**:
all 34 supported languages now carry concept cards (12 hand-authored sets plus 22 profiles compiled by one
generator), and `projectGlossary` derives the repository's own terms from graph relations, cited at their
`file:line`, surfaced in the MCP `learn_tour` reply, the CLI HTML report and the Web Learn tab. Landed in R-397:
**S13 — the golden teaching corpus**: three real MIT repositories pinned by commit and tree SHA
(`code-analyzer@5a4e5ae3`, 3,775 files; `understand-anything@c52a8315`, 721 files; `seecode@827744bf`, 499 files)
carrying **100 citation questions** (34 / 33 / 33) and **8 canonical quiz questions** (3 / 3 / 2), each with a gold
`file:line` and a literal anchor; `scripts/learn-golden-corpus.mjs` validates the shape, fetches each repository at
its pinned commit, checks every gold line contains its anchor and re-derives the deterministic record
`benchmarks/learn-golden-corpus.json` (`--check` byte for byte). **Not yet built:**
S14–S19 (judge harness, layout and motion gates, head-to-head, optional prose run).

## 1. The teaching model — 教

**A tour is planned, not written.** `packages/intelligence/src/learn/tour.ts` reads the graph the pipeline already
produced (`LearnGraph`: id, label, name, qualified name, file path, start line, language; edges with type and
optional line) and never reads the clock, the environment, the network or a model.

- **Steps**: entry nodes first (the decision layer's entry criterion from the graph's own facts), then breadth-first
  along traversal edges, then hubs; every step carries at least one fact or it is dropped rather than weakened; a quiz
  every third step whose key is computed from the graph itself. The persona (`junior`, `lead`, `pm`, `agent`) selects
  a `PersonaPlan` — its step range, relations and budget — and the resulting tour is clamped to 5–15 steps.
- **Citations**: every step carries `FactRef`s with a path relative to the checkout root and a line; the path is
  relativised by `relativizePath(root, filePath)` in `packages/intelligence/src/learn/paths.ts`, so a citation never
  leaks an absolute machine path and is stable across checkouts.
- **Determinism**: the same `LearnGraph` and persona produce a byte-identical tour; the graph is fingerprinted by
  `graphVersion(graph)` (SHA-256) and by `code_lesson`'s `contentHash`.
- **File lessons** (`lesson.ts`): a file is taught as 2–10 non-overlapping line-anchored sections covering the whole
  file. Sections are anchored on symbol starts, and symbols that start on the same line are ordered with the enclosing
  range first (`startLine asc → endLine desc → name`), so a function keeps its title over the parameters and locals
  declared on its first line. A lesson is pinned to its content hash: `resolveFileLesson` reports `stale` when the
  file changed, and `isLessonStale` is the same rule for callers that hold only the lesson.
- **Concept cards** (`concepts.ts` + `language-profiles.ts`): all 34 supported languages. Twelve carry hand-authored
  templates (TypeScript, JavaScript, Java, Python, Kotlin, Swift, Go, Rust, C#, Ruby, PHP, C++); the other 22 are
  compiled by `generateConceptTemplates` from one profile row each — the declaration keyword, the include token, one
  or more landmark patterns, and the comment token (e.g. `fn` / `@import(` / `const ... = struct` / `//` for Zig,
  `[table]` / `key =` / `= [` / `#` for TOML, `resource` / `${...}` / `#` for HCL). `GENERATED_LANGUAGE_PROFILES` is
  typed `Record<GeneratedLanguage, LanguageProfile>` and `ALL_CONCEPTS` is `Record<SupportedLanguage, …>`, so a new
  language in the shared union fails `tsc` until its cards exist. An unrecognised language name keeps the 3 generic
  fallbacks (`imports`, `exported surface`, `documentation comment`). **A card is only shown when its pattern matches
  a real line of the repository** — a definition without a pointer is dropped. The plan counted 33 languages; ArkTS
  joined `SUPPORTED_LANGUAGES` in the same week, so the atlas covers all 34.
- **Project glossary** (`glossary.ts`): `projectGlossary(graph, { limit? })` ranks teachable nodes with a real
  `filePath` and `startLine` by recorded relation count, then name, then id; deduplicates by term name; caps at
  `GLOSSARY_LIMIT` (12); and defines each term from facts only — kind, `file:line`, in/out counts and up to three
  connected names, or `with no recorded relations` for an isolated term. A node without an occurrence or with a
  non-teachable label (a folder, a project, a variable) is hidden. `learn --format html` renders the list as
  `section.glossary`, the MCP `learn_tour` reply carries it as `glossary`, and the Web Learn tab lists it under the
  steps.
- **Facts to prose** (`prose.ts`): a model may phrase a step but may not invent one. `buildFactPack` collects the
  subject, kind, file, cited lines, identifiers, numbers, evidence lines, fan-in/fan-out and neighbours.
  `verifyProseClaims` applies six mechanical rules: **R1** every claim cites a fact in the pack; **R2** no identifier,
  path or symbol outside the pack; **R3** every number equals a number in the pack; **R4** a capability verb needs a
  matching evidence line; **R5** at most two sentences and sixty words per claim; **R6** dropped claims are counted and
  a step with no survivor falls back to the deterministic `renderTemplate` prose. The template is the default, so a
  cold page never calls a model.

## 2. The drawing pipeline — 画

**A diagram is a specification first.** `packages/intelligence/src/diagram/` holds the four pipeline modules, each reading only the
one before it:

1. `spec.ts` — `DiagramSpec` schema version 2: six types (`architecture`, `dependency`, `layers`, `sequence`,
   `routes`, `symbol-tree`), five motion presets (`none`, `reveal`, `trace`, `step`, `loop`), nodes with kind and at
   least one `{filePath, line}` evidence entry, edges with a count and evidence, and cumulative steps
   (`nodeIds`, `edgeIds`) derived from declared levels or edge depth and capped at 12
   (`DIAGRAM_BUDGET`: 9 nodes / 12 edges; collapse thresholds 16 / 24).
2. `layout.ts` — deterministic layered layout: layers from declared levels or longest path, a fixed node order inside
   each layer, four barycentre sweeps per direction with fixed tie-breaks, a fixed grid (180 × 84), and a crossing
   count that skips reversed, same-source, cross-layer and duplicate pairs. No randomness, timers or DOM.
3. `motion.ts` — motion is a pacing device with a ceiling: `stagger = min(420 ms, round(5200 / steps))`,
   `draw = min(640 ms, stagger + 200 ms)`, `settle = (steps + 1) × stagger + draw` — 6,080 ms at twelve steps, under
   the 6.5 s ceiling. Twelve keyframes, CSS only; `reducedMotionStylesheet()` forces the end frame for
   `prefers-reduced-motion: reduce` and `@media print`.
4. `svg.ts` — a deterministic self-contained SVG with an inline `<style>`, two theme token sets (`paper`, `ink`) whose
   eight text/token pairs clear 4.5:1 and whose line pair clears 3:1 (checked by the same `contrastRatio` function the
   test calls), XML-escaped labels, arrow markers, curved same-layer edges and a step frame that sets unseen elements
   to `opacity 0` through `data-id` ids.

`learn/diagram.ts` bridges the two halves: `tourDiagramSpec(tour, graph)` compiles a tour into a spec (one layer per
step, traversal edges only) and `tourDiagram(tour, graph, { theme })` returns `{ spec, layout, svg, elementStep }`.
**`elementStep` keeps the first step that shows an element**, so a node revealed at step 1 stays at step 1 even
though later `spec.steps` are cumulative.

The CLI, MCP and Web surfaces all share this one implementation — a second SVG builder in the web package would be a
copy that goes stale the round after the diagram changes.

## 3. Surfaces

### CLI

```bash
# a cited tour as text (the default)
npx code-analyzer learn --directory . --persona junior

# JSON (the whole tour object) or a self-contained HTML report with the inline SVG
code-analyzer learn --directory . --persona lead --format json
code-analyzer learn --directory . --persona lead --format html --out tour.html

# name the project and cap the step budget
code-analyzer learn --directory . --project-id landing --steps 8
```

Options: `-d, --directory <path>` (default `process.cwd()`), `-p, --project-id <id>`, `--persona <persona>`
(`junior` default; `lead`, `pm`, `agent`), `--steps <n>` (clamped to the persona range and 15), `-f, --format`
(`text`, `json`, `html`), `-o, --out <path>`. The HTML report carries the steps, facts, quiz answers, the diagram,
the motion stylesheets, **one inline viewer script** and the **project glossary** (`section.glossary`,
`role: region` named `Project glossary`, each term with its definition and `file:line` citation); it has **no
`<script src>`, no `<link>` and no external request**. The JSON output stays the `LearnTour` object. An unknown
persona exits 1 with `Unknown persona: <value>` on stderr.

#### The interactive viewer (R-394, S04)

The report's picture is a viewer, not a frame. One inline IIFE (`VIEWER_SCRIPT_BUDGET` = 22 KB; measured 20,550
bytes after the R-395 hash-keeping and panorama key-scoping changes) and one stylesheet draw a toolbar of **14 actions** over the SVG the renderer already wrote:

| control      | key              | what it does                                                                                              |
| ------------ | ---------------- | --------------------------------------------------------------------------------------------------------- |
| Prev / Next  | ← / →            | reveal step `k`; status `Step k of n` is an `aria-live` region and the step goes into the hash            |
| Play / Pause | Space            | system-paced autoplay at 2.5 s per step, stops at the end; under reduced motion it jumps to the end       |
| Replay       | R                | restarts from step 1 and re-triggers the CSS animations                                                   |
| Still        | S                | cancels animations, lands on the end frame, `getAnimations()` is 0                                        |
| Hover trace  | —                | a node lights its incident edges and dims everything else to 18 %                                         |
| Passport     | click node       | kind, `file:line` evidence, incoming and outgoing edges, escaped and escaped again                        |
| Path         | P then two nodes | BFS over the drawn edges, highlights route nodes and edges, lists stops, `▶ Play` walks them              |
| Lens         | L / select       | one kind only or all, live counter `n of N nodes`                                                         |
| Map          | M                | minimap with a viewport rectangle; clicking a node centres it at zoom 1.6                                 |
| Zoom / Fit   | + / − / 0        | CSS transform scale (0.75–2.5), viewport rectangle follows, Fit resets                                    |
| Fullscreen   | F                | fullscreen on the viewer figure only                                                                      |
| Theme        | T                | paper ↔ ink: the SVG and the document swap the eight role tokens                                          |
| Export       | E                | SVG end frame with `<metadata><citations>` for every evidence pointer, 2× PNG built from it               |
| Link         | —                | writes the whole state (`step`, `focus`, `path`, `lens`, `theme`, `still`) to the hash and the link field |

The state is the hash (`#step=2&focus=n4&lens=file&theme=ink`), restored on load and on reload; reduced motion
(`prefers-reduced-motion: reduce`) opens on the end frame with zero animations. The script uses no network call, no
`eval`, no `import`, and its only URL string is the SVG namespace. `scripts/viewer-browser-gate.ts` opens the real
CLI report in Chromium and measures every control, deep-link reload, fullscreen, both exports, theme tokens,
contrast of the exported state, reduced motion, console errors (0) and external requests (0).

#### The five-stage panorama (R-395, S05)

`packages/intelligence/src/diagram/panorama.ts` turns one architecture model into **one scene** revealed over five
stages — L0 System, L1 Repositories, L2 Modules, L3 Files, L4 Symbols — without re-laying it out or handing over a
new picture. The default focus spine descends from the root by the first child that has children (alphabetical,
fqn tie-break); `focus: <fqn>` walks the ancestors of any node instead. Every caption and every fact chip is computed
from the same `viewArchitecture` compiler the explorer uses, so the sentence beside a stage cannot drift from what
the stage shows: `2 repositories · 77 relations · 1 cross-repository edge` at L0, the scoped hold counts in the
middle, and at L4 `check_password_hash calls security.py/check_password_hash` (a same-name symbol is qualified by
its file or repository; a self relation is filtered). A leaf says `has no deeper level — this is a leaf <level>`
instead of inventing a box.

The scene is bounded before it is drawn: a row longer than `PANORAMA_ROW_LIMIT` (8) collapses its tail into one
`+N more` cluster, and `PANORAMA_STAGE_COUNT + 1` rows of at most 8 hold the scene at or under
`PANORAMA_NODE_BUDGET` (48); the rendered SVG is checked against `PANORAMA_ELEMENT_BUDGET` (300). Markup is a
`<figure class="diagram-panorama" data-panorama tabindex="0">` with a five-button rail, Prev / Next / Play,
an `aria-live` caption and fact chips, the SVG scene under `[data-panorama-camera]`, and the data JSON. The inline
IIFE (`PANORAMA_SCRIPT_BUDGET` = 9,000; measured **5,199 B**) has no network, `eval` or `import`: the camera is a
CSS `transform` transition of **640 ms cubic-bezier(.2,.7,.2,1)** (`PANORAMA_CAMERA_MS` / `PANORAMA_CAMERA_EASE`),
autoplay dwells **2.5 s** (`PANORAMA_DWELL_MS`) with Pause, ArrowLeft / ArrowRight / Space drive the focused
figure, `#stage=3` survives a reload while foreign hash parameters are kept, and under
`prefers-reduced-motion: reduce` the transition is `none` and Play jumps to the last stage. The script ignores Space
on a focused button or link so keyboard activation does not double-fire; the viewer's keydown ignores events inside
`[data-panorama]`.

#### Explorer integration (R-395, S06)

`packages/intelligence/src/diagram/architecture.ts` compiles any explorer scope view into the shared `DiagramSpec`
(nodes are fqn ids with the dependency column as `level`, so step-wise reveal walks layers; edges keep count, label
and `file:line` evidence; `applyBudget` collapses an over-16-node view and keeps its warnings). Returning `null` for
an unknown or childless scope lets the renderer skip the figure instead of shipping an empty box.
`renderArchitectureExplorerHtml` now places the panorama and the viewer (root scope, ink theme) above the drill-down
unless `walkthrough: false`, and the page stays self-contained and under the 400,000-byte budget by pooling shared
evidence locators once in `ev` and storing evidence as indices, and by omitting the fixed `220 × 58` layout box from
every node (the page and `decodeArchitecturePayload` fill the constants back). `ARCHITECTURE_LAYOUT_NODE_WIDTH` /
`HEIGHT` are exported so layout, page and decoder agree. `scripts/walkthrough-browser-gate.ts` builds the real page
with `architecture explore` over the committed fixture and drives it over `file://` in Chromium: 18 checks covering
page and script budgets, the five rail stages (caption, facts, visible node/edge counts and `display`), Prev/Next
and disabled ends, keyboard arrows and Space, autoplay advance and pause, the camera tween (0.64 s, moved and
rescaled), `#stage=3` reload, foreign hash parameter `keep=yes`, reduced-motion cut, the embedded viewer's 14
actions, next step, SVG export parses with zero `<script>`, PNG raster, zero console errors and zero external
requests. Its record is `benchmarks/walkthrough-browser-gate.json`.

### MCP — the teaching surface (3 tools)

Registered in `packages/mcp/src/tools/index.ts` by literal name (the doc-code gate counts them) under the `analysis`
profile with effect `read`:

| tool           | input                                          | output                                                                                                     |
| -------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `learn_tour`   | `projectId?`, `persona?`, `steps?`, `diagram?` | `{ tour, glossary, text }`; with `diagram: true` also `{ svg, elementStep, steps, motion, reducedMotion }` |
| `explain_node` | `projectId?`, `nodeId?` or `name?`             | `{ nodeId, name, kind, filePath, line, fanIn, fanOut, neighbors, facts, explanation }`                     |
| `code_lesson`  | `projectId?`, `filePath`, `maxSections?`       | `{ filePath, contentHash, overview, stale, note, sections, cards }`                                        |

`code_lesson` reads the file from the indexed checkout recorded in the tool context and refuses a path that escapes
that root (`filePath escapes the indexed checkout: <path>`). Paths in every reply are relative to the checkout root.
The MCP catalog is **63 tools** in total, and `scripts/doc-code-sync-gate.js` checks that count against the source.

### Web — the Learn tab

`#/learn?project=<id>&persona=<persona>&step=<n>` (`TAB_PARAMS['learn'] = ['project', 'persona', 'step']`; the
`junior` persona and step 1 are defaults and are left out of the URL). `LearnPanel` calls `learn_tour` with
`{ projectId, persona, diagram: true }` on mount and on a persona/project change — **the panel calls no model**.

- A step card with the title, prose, facts, quiz (multiple choice with `Correct` / `Not quite` feedback and the reason)
  and a citation chip that opens `#/graph?project=<id>&node=<nodeId>`.
- Previous / Next / step buttons and `Play` (1.6 s per step; under `prefers-reduced-motion: reduce` Play jumps to the
  final frame instead of animating).
- The diagram is rendered from the `learn_tour` reply's `svg`, with elements revealed step by step through
  `elementStep`; the reply's `glossary` is listed below it as `section.learn-glossary` (term, kind, definition and
  citations), hidden when the reply carries none.
- A linked step past the end is clamped to the last step; an empty store reads `Index a repository and its tour will
appear here.`; a failed plan names the error.

### Onboarding

The first visit opens a three-slide dialog (`Ask in your own words`, `See how the code connects`, `Learn it step by
step`) with `Skip`, `Back`, `Next`, `Start exploring` and a final-slide `Take the cited tour` that opens `#/learn`.
Dismissal is stored in `localStorage` under `code-analyzer.onboarded`; `?onboard=force` shows it again and
`?onboard=off` hides it without writing; `Escape` closes it; closing removes the `onboard` query with
`replaceState`.

## 4. Proof

| suite                                                                                               |                      cases | what it proves                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------- | -------------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `learn-tour.test.ts`                                                                                |                         11 | deterministic plan, persona ranges, 5–15 steps, citation presence, quiz keys, graphVersion, entry order                                                                                                                                                                                                                      |
| `learn-lesson.test.ts`                                                                              |                          7 | 2–10 non-overlapping sections, enclosing symbol wins a same-line tie, hash staleness, tour order                                                                                                                                                                                                                             |
| `learn-concepts.test.ts`                                                                            |                          7 | 12 authored + 22 generated cover every supported language, representative snippet per language, generic fallback for unknown names, generated cards hidden without a match, card pointers                                                                                                                                    |
| `learn-glossary.test.ts`                                                                            |                          5 | ranking by relation count then name then id, dedupe, occurrence and label filters, isolated-term wording, connection cap of three, limit and non-finite fallback, determinism                                                                                                                                                |
| `learn-prose.test.ts`                                                                               |                         13 | R1–R6 drop reasons, template fallback, identifier/number/capability checks, two-sentence limit                                                                                                                                                                                                                               |
| `diagram-spec.test.ts`                                                                              |                          9 | schema v2, six types, five presets, level/depth steps, step cap, budget, edge ids                                                                                                                                                                                                                                            |
| `diagram-layout.test.ts`                                                                            |                          5 | deterministic layers, barycentre ordering, crossing count rules, fixed grid                                                                                                                                                                                                                                                  |
| `diagram-motion.test.ts`                                                                            |                          4 | stagger/draw/settle formula, 6.5 s ceiling at twelve steps, reduced-motion and print end frame                                                                                                                                                                                                                               |
| `diagram-svg.test.ts`                                                                               |                          7 | byte-identical output, both themes, contrast pairs, XML escaping, step frame, no `<script>`                                                                                                                                                                                                                                  |
| `diagram-viewer.test.ts`                                                                            |                         12 | viewer payload, boxes and evidence, element first steps, lens kinds, escaped minimap and payload, byte-identical fragment, 22 KB script budget, no network token in the script                                                                                                                                               |
| `diagram-tour.test.ts` / `learn-paths.test.ts`                                                      |                      4 / 2 | tour→spec bridge, first-step `elementStep`, ink theme, relative path rules                                                                                                                                                                                                                                                   |
| `packages/cli/src/__tests__/learn.test.ts`                                                          |                          9 | text/json/html output, interactive report with one inline script and no external URL, project naming, stderr and exit 1 on failure                                                                                                                                                                                           |
| `packages/mcp/src/__tests__/learn-tools.test.ts`                                                    |                         19 | three tools, catalog shapes, store/context errors, path escape, content hash, cards                                                                                                                                                                                                                                          |
| `packages/web/src/__tests__/learn-panel.test.tsx` / `onboarding.test.tsx` / `learn-routing.test.ts` |                 18 / 5 / 2 | panel states, quiz, diagram reveal, reduced motion, URL params, onboarding persistence and query cleanup                                                                                                                                                                                                                     |
| `learn-routing` + `App.test.tsx`                                                                    |                     2 + 47 | deep link opens Learn, never calls `ask_codebase`; onboarding force/off/start tour                                                                                                                                                                                                                                           |
| `a-tour-is-planned-and-drawn-without-a-model.test.ts`                                               |                          7 | cold CLI subprocess with model keys removed: JSON byte-identical, every fact file exists and line in range, HTML self-contained with one inline viewer script, MCP `learn_tour`/`explain_node`/`code_lesson` over a real indexed checkout, path escape refused                                                               |
| `a-viewer-answers-every-control-in-a-real-browser.test.ts`                                          |                          4 | shipped gate over the shipped CLI report in Chromium: 25 checks pass, record matches byte for byte, script ≤ 22 KB, report self-contained                                                                                                                                                                                    |
| `scripts/overview-browser-gate.ts`                                                                  | 90 checks / 31 screenshots | real Chromium: Learn tab order, tour rendered, quiz feedback, diagram step visibility, step in URL, citation opens the Graph, onboarding Skip                                                                                                                                                                                |
| `scripts/viewer-browser-gate.ts`                                                                    |  25 checks / 2 screenshots | real Chromium over the real `learn --format html` report: controls, step latency ≤ 50 ms, keys, autoplay/pause, still frame, hover trace, passport evidence, BFS route, lens counter, minimap/zoom/fit, fullscreen, ink tokens, SVG+PNG export, state link, deep-link reload, reduced motion, console 0, external requests 0 |
| `tests/unit/architecture/panorama.test.ts`                                                          |                         17 | five stages over the real fixture, focus spine and `focus` override, leaf/no-scope/malformed models, row collapse to `+N more` and 48-node bound, evidence lines, qualified names, deterministic build, self-contained fragment, 9 KB script budget, caption/theme/hash/truncation options                                   |
| `tests/unit/architecture/architecture-diagram.test.ts`                                              |                          5 | explorer scope → shared `DiagramSpec`: node ids, column levels, edges and evidence, title/motion options, `null` for unknown or childless scope, budget collapse with warnings, deterministic                                                                                                                                |
| `a-five-stage-walkthrough-and-viewer-work-in-a-real-browser.test.ts`                                |                          4 | runs the shipped 18-check gate in Chromium, matches the committed record, holds page ≤ 400 KB and scripts ≤ 9 KB / 22 KB, zero console/network                                                                                                                                                                               |
| `scripts/walkthrough-browser-gate.ts`                                                               |  18 checks / 3 screenshots | real Chromium over the real `architecture explore` page: five stages, rail/buttons/keys, autoplay+pause, camera tween, `#stage=` reload, hash coexistence, reduced motion, embedded viewer step, SVG export without script, PNG raster, console 0, external requests 0                                                       |
| `learn-golden-corpus.test.ts`                                                                       |                         19 | every shape rule refused alone (pins, ids, leaks, paths, lines, anchors, counts), checkout reuse and pin mismatch, gold line and anchor checks, deterministic record, CLI flag errors                                                                                                                                        |
| `a-teaching-corpus-is-pinned-and-cited.test.ts`                                                     |                          3 | real subprocess: `--json` equals the committed record and every pin and anchor holds on disk; `--check` accepts the record and refuses a drifted record, a missing one and a moved anchor; malformed input is refused before any network                                                                                     |

**The golden corpus (R-397, S13)** — `tests/fixtures/learn-golden/corpus.json` (37,252 bytes, sha256
`7dc763538b1a7f966cd6465e42acf71d9bffda56206007f2126efc9272a5d7f9`) pins three MIT repositories by commit **and**
tree SHA — `code-analyzer@5a4e5ae3f5249eadf29f801ca6b2d68d7c68b58e` (tree `ddae2be3…`, 3,775 files),
`understand-anything@c52a8315e7e6df3c56cac6313a3d3dd9cbd7900a` (tree `de321f44…`, 721 files) and
`seecode@827744bfa497f8413d6f64c237384dca67359239` (tree `5b75d884…`, 499 files) — and carries **100 citation
questions** (`cq-001`–`cq-100`, 34 / 33 / 33 per repository) plus **8 canonical quiz questions** (`qz-001`–`qz-008`,
3 / 3 / 2), each with an `answer` and an evidence line. Every gold record is `{ filePath, line, anchor }`: a 1-based
line in the pinned tree whose literal token occurs exactly once in that file, and no two questions share a gold line.
`scripts/learn-golden-corpus.mjs` validates the shape without touching the network, fetches each repository at its
pinned commit (`git fetch --depth 1 origin <commit>`), re-checks commit, tree and `git ls-files` count, requires every
gold line to contain its anchor, and writes the deterministic record `benchmarks/learn-golden-corpus.json` (1,113
bytes, version `learn-golden-corpus-v1`, `snapshot: live`, checks `{citation: 100, quiz: 8, anchors: 108}`); `--check` re-derives it
byte for byte. `package.json` exposes `learn:golden` and `learn:golden:check`, and
`.github/workflows/learn-golden-corpus.yml` runs the check on a cold `ubuntu-latest` runner.

`node scripts/doc-code-sync-gate.js` passes with **63** MCP tools, **19** pipeline phases, **36** node types and **43**
relationship types; `docs/CAPABILITY-REGISTER.md` story 7 holds rows 216–231 (`DONE`), counted in §8.

## 5. Limits

- **No LLM prose surface yet.** The verifier and fact pack exist and are tested, but no CLI/MCP/Web surface calls a
  model to phrase a step; S10's optional prose run (S19, ceiling ≤ ¥20) is open. The deterministic template is the
  shipped path.
- **Concept cards cover every supported language**, but the 12 authored sets are richer than the 22 generated ones
  (three to four cards each from a profile row); the generated patterns are line-oriented and do not parse, so a
  card points at the first matching line rather than an AST node. The glossary ranks by relation count only — it is
  deterministic and cited, not semantically clustered, and it lists symbols, not prose definitions.
- **Surface reach.** The viewer lives in the single-file CLI `learn` report and in the architecture explorer page;
  the panorama lives in the architecture explorer page (configured to 395,934 B on the fidelity fixture, under the
  400,000 B budget). The Web Learn tab still renders the static SVG frame, and the CLI `learn` report does not yet
  carry the panorama; the same `renderDiagramViewer` / `renderDiagramPanorama` fragments are ready to host there.
- **The panorama reads the architecture model**, compiled from the pinned cross-repository topology (`architecture
explore`); it does not yet compile the general graph store's node/file/symbol tree into its own scene.
- **No GIF / MP4 export**, on the record in the plan: SVG and 2× PNG only, because clips are binary bloat with no
  citations.
- **No judge harness yet** (S14): the golden corpus exists and is SHA-pinned (S13), but citation recall@3, quiz
  coverage and the judge score are not measured until S14, and no cross-repo head-to-head against SeeCode or
  Understand-Anything is claimed here (S17).
- **Leaderboards untouched**: ¥0 model calls in this round; AACR F1 0.4081 (same-LLM competitor 0.2144, floor
  0.3739), Martian all-173 F1 0.4058 (0.2591), Core-158 F1 0.4061, EMSE 0.9827 (0.8671) stay as recorded.
