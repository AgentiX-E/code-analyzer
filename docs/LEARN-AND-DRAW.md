# Learn and draw

> **教** (teach) and **画** (draw): a newcomer can read a cited, deterministic tour of a repository, a file, a symbol and
> its language concepts — and a diagram of the path is compiled from the same graph facts, drawn as a self-contained
> SVG, and paced by a bounded motion plan. **Nothing on this path calls a model by default, and no figure on any
> leaderboard moves.**

The plan this document records is `code-analyzer-docs/planning/2027-01-01-teach-and-draw-plan.md` (steps S01–S19).
Landed in R-393: **S01–S03** (`DiagramSpec` v2, layout, motion, SVG), **S07–S11** (tour planner, file lessons,
concept cards, facts-to-prose contract, CLI `learn`, three MCP tools, single-file HTML) and **S12** (Web Learn tab and
onboarding). **Not yet built:** S04 (viewer controls), S05 (panorama), S06 (explorer integration, SVG/PNG export,
budgets), S09's remaining generated concept cards for the non-authored languages, and S13–S19 (golden corpus, judge
harness, head-to-head, optional prose run).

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
- **Concept cards** (`concepts.ts`): 12 hand-authored language templates (TypeScript, JavaScript, Java, Python,
  Kotlin, Swift, Go, Rust, C#, Ruby, PHP, C++) plus 3 generic fallbacks (`imports`, `exported surface`,
  `documentation comment`) for every other language. **A card is only shown when its pattern matches a real line of
  the repository** — a definition without a pointer is dropped.
- **Facts to prose** (`prose.ts`): a model may phrase a step but may not invent one. `buildFactPack` collects the
  subject, kind, file, cited lines, identifiers, numbers, evidence lines, fan-in/fan-out and neighbours.
  `verifyProseClaims` applies six mechanical rules: **R1** every claim cites a fact in the pack; **R2** no identifier,
  path or symbol outside the pack; **R3** every number equals a number in the pack; **R4** a capability verb needs a
  matching evidence line; **R5** at most two sentences and sixty words per claim; **R6** dropped claims are counted and
  a step with no survivor falls back to the deterministic `renderTemplate` prose. The template is the default, so a
  cold page never calls a model.

## 2. The drawing pipeline — 画

**A diagram is a specification first.** `packages/intelligence/src/diagram/` holds four modules, each reading only the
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
(`text`, `json`, `html`), `-o, --out <path>`. The HTML report carries the steps, facts, quiz answers, the SVG
diagram, the motion stylesheet and the reduced-motion stylesheet, and contains **no `<script>` and no external
request**. An unknown persona exits 1 with `Unknown persona: <value>` on stderr.

### MCP — the teaching surface (3 tools)

Registered in `packages/mcp/src/tools/index.ts` by literal name (the doc-code gate counts them) under the `analysis`
profile with effect `read`:

| tool           | input                                          | output                                                                                           |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `learn_tour`   | `projectId?`, `persona?`, `steps?`, `diagram?` | `{ tour, text }`; with `diagram: true` also `{ svg, elementStep, steps, motion, reducedMotion }` |
| `explain_node` | `projectId?`, `nodeId?` or `name?`             | `{ nodeId, name, kind, filePath, line, fanIn, fanOut, neighbors, facts, explanation }`           |
| `code_lesson`  | `projectId?`, `filePath`, `maxSections?`       | `{ filePath, contentHash, overview, stale, note, sections, cards }`                              |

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
  `elementStep`.
- A linked step past the end is clamped to the last step; an empty store reads `Index a repository and its tour will
appear here.`; a failed plan names the error.

### Onboarding

The first visit opens a three-slide dialog (`Ask in your own words`, `See how the code connects`, `Learn it step by
step`) with `Skip`, `Back`, `Next`, `Start exploring` and a final-slide `Take the cited tour` that opens `#/learn`.
Dismissal is stored in `localStorage` under `code-analyzer.onboarded`; `?onboard=force` shows it again and
`?onboard=off` hides it without writing; `Escape` closes it; closing removes the `onboard` query with
`replaceState`.

## 4. Proof

| suite                                                                                               |                      cases | what it proves                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------- | -------------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `learn-tour.test.ts`                                                                                |                         11 | deterministic plan, persona ranges, 5–15 steps, citation presence, quiz keys, graphVersion, entry order                                                                                                                          |
| `learn-lesson.test.ts`                                                                              |                          7 | 2–10 non-overlapping sections, enclosing symbol wins a same-line tie, hash staleness, tour order                                                                                                                                 |
| `learn-concepts.test.ts`                                                                            |                          5 | authored vs generic templates, real occurrence required, card pointers                                                                                                                                                           |
| `learn-prose.test.ts`                                                                               |                         13 | R1–R6 drop reasons, template fallback, identifier/number/capability checks, two-sentence limit                                                                                                                                   |
| `diagram-spec.test.ts`                                                                              |                          9 | schema v2, six types, five presets, level/depth steps, step cap, budget, edge ids                                                                                                                                                |
| `diagram-layout.test.ts`                                                                            |                          5 | deterministic layers, barycentre ordering, crossing count rules, fixed grid                                                                                                                                                      |
| `diagram-motion.test.ts`                                                                            |                          4 | stagger/draw/settle formula, 6.5 s ceiling at twelve steps, reduced-motion and print end frame                                                                                                                                   |
| `diagram-svg.test.ts`                                                                               |                          7 | byte-identical output, both themes, contrast pairs, XML escaping, step frame, no `<script>`                                                                                                                                      |
| `diagram-tour.test.ts` / `learn-paths.test.ts`                                                      |                      4 / 2 | tour→spec bridge, first-step `elementStep`, ink theme, relative path rules                                                                                                                                                       |
| `packages/cli/src/__tests__/learn.test.ts`                                                          |                          8 | text/json/html output, project naming, stderr and exit 1 on failure                                                                                                                                                              |
| `packages/mcp/src/__tests__/learn-tools.test.ts`                                                    |                         13 | three tools, catalog shapes, store/context errors, path escape, content hash, cards                                                                                                                                              |
| `packages/web/src/__tests__/learn-panel.test.tsx` / `onboarding.test.tsx` / `learn-routing.test.ts` |                 16 / 4 / 2 | panel states, quiz, diagram reveal, reduced motion, URL params, onboarding persistence and query cleanup                                                                                                                         |
| `learn-routing` + `App.test.tsx`                                                                    |                     2 + 45 | deep link opens Learn, never calls `ask_codebase`; onboarding force/off/start tour                                                                                                                                               |
| `a-tour-is-planned-and-drawn-without-a-model.test.ts`                                               |                          7 | cold CLI subprocess with model keys removed: JSON byte-identical, every fact file exists and line in range, HTML self-contained, MCP `learn_tour`/`explain_node`/`code_lesson` over a real indexed checkout, path escape refused |
| `scripts/overview-browser-gate.ts`                                                                  | 90 checks / 31 screenshots | real Chromium: Learn tab order, tour rendered, quiz feedback, diagram step visibility, step in URL, citation opens the Graph, onboarding Skip                                                                                    |

`node scripts/doc-code-sync-gate.js` passes with **63** MCP tools, **19** pipeline phases, **36** node types and **43**
relationship types; `docs/CAPABILITY-REGISTER.md` story 7 holds rows 216–227 (`DONE`), counted in §8.

## 5. Limits

- **No LLM prose surface yet.** The verifier and fact pack exist and are tested, but no CLI/MCP/Web surface calls a
  model to phrase a step; S10's optional prose run (S19, ceiling ≤ ¥20) is open. The deterministic template is the
  shipped path.
- **Concept cards for 12 authored languages + 3 generic**, not yet the 33-language generated set of S09.
- **The viewer is the step frame only.** Stepper/replay/hover trace/passport/path/journey/lens/minimap/zoom/fullscreen
  and keys (S04), the five-stage panorama (S05) and the explorer integration with SVG/PNG export and budgets (S06)
  are not built; the SVG carries `data-motion` and the motion/reduced-motion stylesheets already.
- **No golden corpus or judge harness yet** (S13–S14), so no cross-repo head-to-head against SeeCode or
  Understand-Anything is claimed here (S17).
- **Leaderboards untouched**: ¥0 model calls in this round; AACR F1 0.4081 (same-LLM competitor 0.2144, floor
  0.3739), Martian all-173 F1 0.4058 (0.2591), Core-158 F1 0.4061, EMSE 0.9827 (0.8671) stay as recorded.
