# Web Dashboard

> Interactive web interface for code-analyzer — visualize knowledge graphs, search codebases, manage cross-repo analysis, and review pull requests.

## Quick Start

```bash
# Start the API server (packages/server declares the `code-analyzer-server` binary)
pnpm --filter @code-analyzer/cli... build
pnpm --filter @code-analyzer/server build
node packages/server/dist/start.js

# In another terminal, start the web dashboard
pnpm --filter @code-analyzer/web dev
```

The dashboard opens at `http://localhost:5173` with the dev server proxying API calls to the backend at `http://localhost:3000`.

## Views

### Command palette

Ctrl/⌘+K opens a searchable catalogue of every tab, the six Overview quick actions and the three sample questions —
23 entries, all derived from `tabs.ts`, `overview.ts` and `sample-questions.ts` rather than typed twice. Arrow keys
move with wrapping, Enter opens the active row, Escape or a click on the backdrop closes it. A question row opens
the Ask tab with the question already written in the composer.

### Routes and history

The address bar names the open view — the tab and the parameters that narrow it. Each tab reads only its own keys:

| Address                                                                        | Opens                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `/` or `#/overview`                                                            | the Overview (an empty or unknown hash is the Overview)                               |
| `#/overview?filter=kotlin`                                                     | the Overview with the capability filter written and the map narrowed to the match     |
| `#/overview?lang=kotlin`                                                       | the Overview with repositories narrowed to those whose nodes record Kotlin            |
| `#/overview?filter=kotlin&lang=java`                                           | the Overview with both the capability map and the repository list narrowed            |
| `#/dead-code`                                                                  | the Dead Code tab (`#dead-code` parses the same)                                      |
| `#/dead-code?lang=java`                                                        | the Dead Code record already narrowed to Java                                         |
| `#/ask?q=How+is+the+session+token+parsed%3F`                                   | the Ask tab with that question in the composer                                        |
| `#/ask?q=where+is+the+token%3F&scope=workspace&evidence=1`                     | Ask with the question written and both switches already on (a citation opens Search)  |
| `#/ask?q=where+is+the+token%3F&project=landing`                                | Ask with the question written and the repository pinned to `landing` (asks nothing)   |
| `#/learn?project=landing&persona=lead&step=2`                                  | Learn with that repository, persona and open step (a deep link; plans no tour itself) |
| `#/search?q=createOrder&type=function`                                         | Search with the box and the type filter already set                                   |
| `#/search?q=order`                                                             | Search with the query typed and every type                                            |
| `#/telemetry?name=mcp.tool&attr=tool&value=inspect_file`                       | Telemetry with the filter row already filled                                          |
| `#/pr-review?severity=high`                                                    | PR Review with the High chip pressed and its findings                                 |
| `#/hitl-review?task=hitl-queued`                                               | HITL Review with that review task selected                                            |
| `#/tools?tool=cross_repo_search`                                               | the Tool Workbench with that tool selected in its runner                              |
| `#/tools?filter=search`                                                        | the Tool Workbench with the catalog filter written (no tool run)                      |
| `#/tools?tool=search_graph&filter=search&args=%7B%22query%22%3A%22order%22%7D` | the Tool Workbench with that tool, catalog filter and JSON recipe (no tool run)       |
| `#/graph?project=landing`                                                      | the Graph scoped to that indexed repository (`Whole graph` widens back)               |
| `#/graph?project=landing&node=landing-order-service`                           | the Graph with that node inspected (the node stays drawn; no tool call is run)        |
| `#/cross-repo?q=order`                                                         | Cross-Repo with that question in the search box (the reader still presses Search)     |
| `#/repo-groups?group=landing-group`                                            | Repo Groups with that repository group selected                                       |

`routing.ts` holds the pure half. A route is `{tab, params}`: one tab from the fourteen and the parameters that tab
owns. **`TAB_PARAMS` is the one table both directions read** — `ask: q, scope, evidence, project`, `search: q, type`,
`graph: project, node`, `learn: project, persona, step`, `dead-code: lang`, `hitl-review: task`, `tools: tool, filter, args`, `overview: filter, lang`, `cross-repo: q`,
`repo-groups: group`, `telemetry: name, attr, value`, `pr-review: severity`, every other tab none — so
a tab cannot read a key the hash never writes or write a key it never reads. `parseRoute` reads a hash, keeps only the
tab's own keys and drops a blank value;
`buildParams` turns a shell change into the same shape in declared key order; `formatRoute` writes `#/<tab>` plus
those keys, dropping anything blank, so `parseRoute(formatRoute(route))` is the route; and `routeTitle` names the
browser tab (`Dead Code · Code Analyzer`). `App.tsx` reads its first view from the hash on mount, listens to
`hashchange` and `popstate` for Back, Forward and a hand-edited URL, and writes one history entry per navigation —
the same door for the navigation buttons, the Overview lanes and the command palette. A navigation whose hash is
already current pushes no second entry, and the open tab carries `aria-current="page"`. A navigation from the palette
may also carry a question (Ask) or a query (Search): typing text that matches no command leaves one row,
`Search the codebase for “…”`, so the keyboard door never ends in a dead end.

**Filter changes and task picks refine the open view in place.** `SearchView` (`onParamsChange`),
`AskPanel` (`onParamsChange`: the question, its two switches `scope=workspace` and `evidence=1`, and the pinned
repository `project=<id>`),
`DeadCodePanel` (`onLanguageChange`), `TelemetryPanel` (`onFiltersChange`, the whole name/key/value row as one value),
`PRReviewPanel` (`onSeverityChange`, an unknown value normalising to `all`), `HitlReviewPanel` (`onTaskSelect`),
`ToolWorkbench` (`onToolSelect`, `onFilterChange`, `onArgsChange`), `OverviewPanel` (`onFilterChange`, `onLangChange`), `GraphExplorer`
(`onProjectChange`, `onNodeSelect`, `onAskNode`, `onSearchNode`), `CrossRepoDashboard` (`onQueryChange`), `LearnPanel`
(`onParamsChange` for project/persona/step, `onOpenCitation` to open the cited node in the Graph) and
`RepoGroupManager` (`onGroupSelect`) take their initial
state as a prop and report a change to the shell; the shell rebuilds the tab's own parameters with
`buildParams` and writes the hash with `replaceState`, so the address bar stays shareable and a linked view reopens
with the same filter, while a typed keystroke adds no history entry and Back still walks between tabs. Picking the
filter the link already names rewrites nothing. The PR Review severity, the selected HITL task and the selected tool are the view's
state, so they survive a project reload; a link's unknown severity opens unfiltered, a bare HITL tab selects the
first task in the list while keeping its bare hash, and a bare Tools tab selects the first visible tool while keeping
its bare hash. The cross-repository question and the selected repository group are view state too: typing in the
cross-repo box writes `#/cross-repo?q=<text>` and a link writes the box without running the search by itself, while
selecting a group (or creating one) writes `#/repo-groups?group=<id>`. A linked group the server does not hold leaves
the selection empty rather than guessing another group, and deleting the selected group clears the panel and drops the
parameter in place. **The two filters are links too**: typing in the Overview's capability box writes
`#/overview?filter=<text>` and clearing drops it back to `#/overview`; typing in the Tool Workbench's catalog filter
writes `filter` beside the picked `tool` (`#/tools?tool=<name>&filter=<text>`), and picking a tool keeps the filter
while clearing the filter keeps the picked tool. A link at either one opens the same narrowed map or catalog, and a
linked catalog filter **never runs a tool** — the reader presses Run tool. **A tool call recipe is a link too**:
editing the JSON arguments writes `args` beside `tool` and `filter` (`#/tools?tool=<name>&args=<json>`), resetting
or switching tools drops `args` in place, and a linked recipe fills the runner and shows a recipe notice **without
running a tool** — the reader presses Run tool. Run history and the tool's reply stay local session state. **A repository row in the Overview is a
door**: clicking it navigates to the Graph with `project`
carried in the hash (`#/graph?project=landing`), and the scoped panel's `Whole graph` button reports `null` so the
shell drops the parameter in place (`#/graph`). A citation in an Ask answer is a door: its button reports the
cited symbol name to the shell, which navigates to Search with that name already in the box
(`#/search?q=parseSession`). **A question can name its repository**: the Ask console's `Repository` select lists
the indexed repositories `list_projects` reports, picking one writes `project=<id>` in place and turns the
`Search every repository` switch off with it (a pinned repository is narrower than the workspace, so the panel never
writes the two keys as a contradiction), and the ask sends that `projectId` to the server while the answer's
`scope: <id>` badge becomes a door that opens the Graph scoped to that repository
(`#/graph?project=<id>`). A linked repository that is not in the list stays selected and is named as unindexed with
`Clear repository`; the options are a `list_projects` catalog read on mount, the same read the PR Review panel
makes, and **a linked view never calls `ask_codebase`** — the reader presses Ask. **A node in the Graph is a door too**: selecting one writes `node` beside `project`
(`#/graph?project=landing&node=landing-order-service`), keeps the node drawn and lights up its neighbours in an
inspector; `Ask about …` navigates to `#/ask?q=Explain+<label>` and `Find … in Search` to `#/search?q=<label>`, and
neither submits a model or tool call until the reader presses Ask or Search. `Clear selection` drops `node` in place
and keeps `project`; a link to a node the graph does not hold stays unselected with a named notice.

### Learn tab

The Learn tab teaches a repository step by step without calling a model: it calls the `learn_tour` MCP tool with
`{ projectId, persona, diagram: true }`, which plans a deterministic tour from the graph and returns each step with
its facts, a quiz question, a citation chip and a step-by-step diagram.

- **Personas and steps**: `Persona` selects `junior` (default), `lead`, `pm` or `agent`; the step card shows the current
  step's title, prose, facts, and `Previous` / `Next` / `Play` controls. Every step change is written to the hash as
  `#/learn?project=<id>&persona=<persona>&step=<n>` (the `junior` persona and step 1 are defaults and stay out of the
  URL), so a step is a shareable deep link; a linked step past the end is clamped to the last step.
- **Quiz and citation chips**: each step carries a multiple-choice question whose answer shows `Correct` or
  `Not quite` with the reason, and the citation chip opens the cited node in the Graph at
  `#/graph?project=<id>&node=<nodeId>`.
- **Diagram**: the `learn_tour` reply's `svg`, `elementStep` and `reducedMotion` are rendered inline; elements reveal
  as the step advances, and `Play` steps through the tour at 1.6 s intervals (under `prefers-reduced-motion: reduce`
  it jumps straight to the final frame). The panel embeds no `<script>` and makes no external request.
- **Project glossary**: the same reply carries `glossary` (teachable symbols ranked by recorded relation count, each
  with kind, definition and `file:line`); the panel lists it under the steps as a `Project glossary` region, and
  omits the section when the reply carries none.
- **Empty and error states**: an empty store reads `Index a repository and its tour will appear here.`, a failed plan
  names the error, and an unknown repository stays selectable rather than guessing another one. Like every linked
  view, a deep link to Learn **never** calls a model.

### Onboarding

First visit opens a three-slide dialog (`Ask in your own words`, `See how the code connects`, `Learn it step by step`)
with `Skip`, `Back`, `Next`, `Start exploring` and a final-slide `Take the cited tour` that closes the dialog and opens
`#/learn`. Dismissal is persisted in `localStorage` under `code-analyzer.onboarded`; `?onboard=force` shows the dialog
again and `?onboard=off` hides it without writing. `Escape` closes it like `Skip`, and closing removes the `onboard`
query parameter from the address bar with `replaceState` so a reload does not show it twice.

### Overview first screen

The Overview is the first thing a reader sees: the hero reads the server's own health, version, environment and six live
tiles (nodes, call edges, files, MCP tools, tool categories, uptime — a value that has not arrived reads `—` with its
reason, never `0`), six quick actions, an `Indexed repositories` section, the six capability lanes and the seven answer
stages.

- **Indexed repositories** lists every project `list_projects` reports: its name (the server's `name`, or the
  `projectId` when it sends none), its status pill, a bar that is its share of the largest index, its node /
  call-edge / file counts, and the real per-language node counts the server counted from `GraphNode.language`
  (sorted by count, with no language guessed for nodes that carry none). **Each row is a button (`Open in Graph →`)**
  that opens the Graph scoped to that project; each language chip is a link to `#/overview?lang=<language>` that
  narrows the repository list in place without calling a tool, and a linked language no repository carries names
  the unknown value and offers `Clear the language filter`. While the list is still reading, unavailable, or empty
  the section says so; an empty graph offers `Open Dashboard →` instead of drawing zeros.
- **The six lanes are a filterable map.** The `Filter capabilities` box narrows the lanes to the promises that contain
  the typed text (case-insensitively), carries only the matching lines and prints `n of 6 lanes · m of 24 promises`. A
  query that matches nothing names the text and offers `Clear the filter`. The filter is a link to the same map:
  typing writes `#/overview?filter=<text>` in place, a fresh document at that link opens the same narrowed map, and
  clearing the box (or the empty state's button) restores all six lanes and drops the parameter back to `#/overview`.

### 1. Graph Explorer

Interactive force-directed visualization of the knowledge graph.

**Features:**

- **Pan & Zoom**: Drag to pan, scroll to zoom
- **Node Inspection**: Click a node to inspect it — the node stays drawn, its 1-hop neighbours and connecting edges
  brighten and the rest dim, and an inspector card shows its type, connection count, clickable neighbours, and door
  buttons to Ask and Search
- **Hover Tooltips**: Hover over nodes to see symbol details (name, file, type)
- **Legend**: Color-coded node types (Class, Function, Interface, etc.)
- **Fallback Data**: Demo graph displayed when the server is unavailable
- **Repository scope**: opened with `#/graph?project=<id>`, the toolbar names the scope (`Scoped to <id>`) beside a
  `Whole graph` button that widens back; `index_status` and `search_graph` are asked for that project only, and the
  scope follows a new link
- **Selection link**: `#/graph?project=<id>&node=<id>` opens the same inspected node, or names the unknown node
  without guessing another; scope and selection each keep the other key in place

**Implementation**: Custom SVG force-directed layout with repulsion, attraction, centering, and damping. Nodes start
on a ring rather than at random points, so the same graph draws the same picture and a small scoped graph spreads out,
and the simulation runs 300 iterations on load. Edges keep their type colour at reduced opacity when not selected.

### 2. Search View

Full-text and semantic search across the indexed codebase.

**Features:**

- **Real-time Search**: 300ms debounced input with request cancellation
- **Type Filtering**: Client-side filtering by symbol type (Function, Class, Interface, etc.)
- **Relevance Scores**: Visual score bars for search results
- **Detail Panel**: Sticky side panel showing selected symbol details
- **Project Filtering**: Filter results by project ID

**Backend**: Uses the `search_code` MCP tool, which fuses BM25 keyword search with vector semantic search by weighted
Reciprocal Rank Fusion. The weights, and whether the semantic half runs at all, are facts the response carries:

- **`semanticBackend`** names the vector space the query was embedded in — `api` (Zhipu `embedding-3`), `onnx`
  (nomic-embed-code), `deterministic` (the offline hash fallback), or **`none`** when the graph holds no vectors.
- **`searchMethod`** is per item: `hybrid (BM25 + vector)`, `BM25 only (no vector match)`, or `BM25 text search`.
- **The query vector is always built in the index's space.** A cosine between two models is noise, so a mismatch is
  refused rather than averaged — see `createQueryEmbedder`. Measured on this repository, on the runner: **before** the
  rule, fused recall@20 **0.638** against lexical **1.000**; **with** it, `index: api`/`query: api` and every fusion
  weight back at **1.000 recall@20**, identical to the lexical column.

Two figures decide whether that semantic half earns its slots, and both come from `Embedding Backend`
(`benchmarks/docstring-search.json`, `benchmarks/paraphrase-search.json`):

| corpus                                                 | column                         | recall@5   | recall@20  | MRR        |
| ------------------------------------------------------ | ------------------------------ | ---------- | ---------- | ---------- |
| a symbol's own doc comment (217 queries)               | lexical                        | 0.9862     | 1.000      | 0.9476     |
|                                                        | fused, weight 1                | 0.9862     | 1.000      | 0.9492     |
| a paraphrase of it, doc comments stripped (99 queries) | lexical                        | 0.3131     | 0.4646     | 0.2034     |
|                                                        | fused, weight 1                | 0.4646     | 0.6364     | 0.3732     |
|                                                        | + `expand: true` (HyDE)        | 0.4949     | 0.6869     | 0.3615     |
|                                                        | + `rerank: true` (top 50)      | 0.6061     | 0.6970     | 0.4975     |
|                                                        | + `rerank: true` — the product | **0.6970** | **0.8081** | **0.5447** |

### On somebody else's corpus

`benchmarks/cosqa-retrieval.json` — **CoSQA**, the retrieval corpus the code-search literature reports on
(Huang et al.), fetched per run and identified by SHA-256 in the artifact, **not committed**:

| column                      | R@1       | R@5       | R@10      | MRR@10    |
| --------------------------- | --------- | --------- | --------- | --------- |
| lexical (BM25 only)         | 0.154     | 0.408     | 0.502     | 0.264     |
| fused (the product default) | 0.436     | 0.740     | 0.852     | 0.570     |
| **fused + `rerank: true`**  | **0.672** | **0.898** | **0.952** | **0.771** |

500 developer questions, 500 functions, **doc comments stripped from the index**. **The pool is the test split, not the
~20 000 functions the published tables retrieve from**, so these numbers are not directly comparable with them — the
artifact says so itself. What they do establish is the shape of the product's strength: **the ranking is where the
value is** (MRR 0.264 → 0.771), and recall at ten is 95 % before any fine-tuning.

> **Both measurements read one corpus, and it is committed**: `benchmarks/retrieval-corpus` is a snapshot of
> `packages/analyzer/src/languages` at `4ae5c62`, 3 600 nodes. A frozen question set measured against a live directory
> is half a measurement — two refactors renamed four of the ninety-nine symbols and the figure counted them as misses —
> so the two inputs are pinned to each other and only the retriever can move between runs.

> The paraphrase artifact used to report lexical **0.5455**. It was measuring `rank !== null` on an unbounded list —
> "found anywhere" — against a fused list truncated to twenty. Cut at the same twenty, lexical answered **0.3030**, and
> the twenty-five points that made the semantic half look like a regression were the arithmetic's. **It answers 0.4646
> today**, because the index now reads the vocabulary of a declaration's body — and the four columns above moved by more
> than that in one iteration without any of it being the semantic half.

### 3. Dashboard

System overview with health monitoring and statistics.

**Features:**

- **Connection Status**: Real-time health check with configurable polling (default: 30s)
- **Stats Grid**: Nodes, edges, files, and search counts
- **Server Status**: Memory usage, uptime, version information
- **System Info**: Platform, Node.js version, hostname
- **Quick Actions**: View reports and export data
- **Graph Statistics**: Per-project breakdown of indexes

### 4. Cross-Repo Dashboard

Multi-repository analysis and management.

**Features:**

- **Stats Grid**: Monitored repos count, total symbols, cross-repo edges, API contracts
- **Repository Groups**: Create and manage groups of related repositories
- **Dependency Graph**: Visualize cross-repo dependencies
- **Search Across Repositories**: `cross_repo_search` draws each hit with its repo, file and line; the typed question is
  written to `#/cross-repo?q=<text>` in place, a linked question prefills the box without running the tool, and the
  reader's Search button is what asks the tool
- **Version Compatibility**: Detect and resolve version conflicts across repos
- **Activity Feed**: Track cross-repo PRs and changes

### 5. PR Review Panel

Comprehensive pull request review interface.

**Features:**

- **PR Header**: PR number, title, repository, merge recommendation badge
- **Summary Stats**: Issue counts by severity (Critical/High/Medium/Low)
- **Cross-Repo Impact**: Dependencies and breaking changes across repositories
- **Findings List**: Expandable issue cards with severity indicators
- **Severity Filtering**: Filter issues by severity level
- **Suggestions**: Inline actionable recommendations
- **Recommendations**: Prioritized fix suggestions at the bottom

### 6. Repo Group Manager

Manage groups of related repositories for cross-repo analysis.

**Features:**

- **Sidebar**: List of all repo groups with create/delete actions
- **Selection Link**: the selected group is written to `#/repo-groups?group=<id>` in place; a linked group the server
  does not hold leaves the empty selection rather than guessing, and deleting the selected group drops the parameter
- **Create Form**: Inline form for creating new groups
- **Repo Management**: Add repos via GitHub URL or `owner/repo` format
- **Role Assignment**: Classify repos as Primary, Dependency, or Consumer
- **Actions**: Index all repos, sync from GitHub, export configuration

### 7. Architecture Explorer

Compile a cross-repository topology into the same deterministic five-level explorer the CLI and MCP tool render.

**Features:**

- **JSON topology input**: A textarea prefilled with a three-service sample (`Load sample topology` restores it); malformed JSON is refused locally with a named error and no request is sent
- **Optional overrides**: Title, system name and commit can be supplied alongside the topology
- **Summary chips**: Title, nodes, relations, scopes, five levels, validation issues and root children
- **Offline drill-down map**: The compiled self-contained page is embedded in a sandboxed iframe (`sandbox="allow-scripts"`, no network), so the dashboard does not maintain a second view model
- **Explicit failure**: A server refusal (HTTP 400 `INVALID_TOPOLOGY`) clears any previous map and announces the parser/validator message with `role="alert"`

**Backend**: `POST {apiPrefix}/architecture/explore` accepts `{ topology, title?, systemName?, commit? }` and returns
`{ html, summary }` from one shared compiler — the same `buildArchitectureExplorer` / `renderArchitectureExplorerHtml`
path the CLI (`architecture explore`) and MCP tool (`explore_architecture`) call. Malformed or missing topology,
non-string overrides and validation issues are refused as HTTP 400 `INVALID_TOPOLOGY`.

## API Client

The web dashboard communicates with the code-analyzer server via a typed API client (`packages/web/src/api/client.ts`):

```typescript
import { exploreArchitecture, getHealth, searchCode, getIndexStatus } from '@code-analyzer/web';

// Check server health
const health = await getHealth();

// Search the codebase
const results = await searchCode('authentication', { limit: 20 });

// Get graph statistics
const stats = await getIndexStatus('my-project');

// Compile a topology into the shared architecture explorer page
const { html, summary } = await exploreArchitecture(topology, { title: 'My workspace' });
```

The client handles `NetworkError` and `ApiError` with typed error classes and proper HTTP status code handling.

## Hooks

| Hook             | Purpose                                | Type                   |
| ---------------- | -------------------------------------- | ---------------------- |
| `useApiHealth`   | Monitor server health                  | Polling (30s interval) |
| `useToolList`    | List available MCP tools               | Fetch-on-mount         |
| `useGraphStats`  | Get graph index statistics             | Fetch-on-mount         |
| `useProjectList` | List indexed projects and their counts | Fetch-on-mount         |
| `useSearch`      | Debounced code search                  | Debounced (300ms)      |
| `useAnalyze`     | Trigger repository analysis            | On-demand action       |

## Styling

The dashboard uses a **dark theme** with CSS custom properties (24 design tokens):

- Background: `#0d1117` (primary), `#161b22` (secondary), `#21262d` (card)
- Text: `#e6edf3` (primary), `#8b949e` (secondary)
- Accent: `#58a6ff` (blue), semantic colors for success/warning/error
- Fonts: System font stack for UI, SF Mono / Fira Code for code
- Responsive: Breakpoints at 900px (tablet) and 600px (mobile)

## Building for Production

```bash
cd packages/web
pnpm build          # Builds to dist/
pnpm preview        # Preview production build locally
```

The production build is a static SPA served from `dist/`. Configure the API endpoint via the `VITE_API_BASE` environment variable.
