# Verification Views — Projection Rules and Artifacts

A verification view is a rendering of an already-gated verdict. It explains the result to a reviewer
faster than reading the diff; it never becomes a second checker. The interactive console generated
by the gate is [`docs/verify-console.html`](verify-console.html) — self-contained, no CDN, no
`fetch`, no script source, clickable from disk.

## Rules

1. **Same object.** The chart and the checked model come from the same `sourceSha`; `fromChart` reads
   exactly the arrows present in the rendered chart and never invents states or transitions.
2. **No trust mutation.** `applyView` returns `edgesBefore`, `edgesAfter`, `verdictKind` and
   `unchanged`. It appends labels and numbered bug-path classes; it does not add a transition and does
   not change the verdict kind. `verify-view-gate` fails if `unchanged` is false.
3. **No finding on a suppressed verdict.** Bug-path annotation is only emitted for
   `confirmed-finding`; `holds`, `model-false-positive`, `disagree` and `budget-exceeded` never get a
   `BUG-n` path.
4. **Themes are presentation.** `applyTheme` adds a theme marker and a `classDef`; it re-parses the
   chart and fails if the grammar broke.

## API (`@code-analyzer/verify`)

| Function                                                      | Purpose                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `applyView(chart, { verdict, labels, bugPathClass })`         | add human labels and numbered bug paths, return edge counts and `unchanged`           |
| `countEdges(chart)`                                           | count Mermaid transition arrows, ignoring comments                                    |
| `fromProjectedGraph(graph)`                                   | render an explored graph (`initial`, `states`, `edges`, `trust`) as `stateDiagram-v2` |
| `parseStateChart(chart)`                                      | parse emitted states/transitions for round trips and audits                           |
| `fromChart(chart)`                                            | convert an accepted chart back into an `FsmIr` skeleton a checker can run             |
| `applyTheme(chart, theme)`                                    | presentation-only `default` / `blueprint` / `sketch`                                  |
| `against(spec, chart, sarif)`                                 | audit initial state, states, transitions and SARIF rule ids                           |
| `fixed(before, after)`                                        | before/after verdict kinds, defect counts, resolved/introduced flags                  |
| `renderVerifyDashboard({ cards, chart, viewChart, receipt })` | deterministic self-contained console                                                  |

## Example rendered path

```mermaid
stateDiagram-v2
    direction LR
    [*] --> idle
    idle --> paying
    paying --> done
    done --> paying
    classDef bugPath fill:#fff0f0,stroke:#e72e3b,stroke-width:2px
    class idle bugPath
    class paying bugPath
    class done bugPath
    %% BUG-1: idle -> paying -> done
    %% BUG-1.1: idle -> paying
    %% BUG-1.2: paying -> done
```

The view gate checks this exact projection on `benchmarks/formal-fixtures/payment-double-charge.ts`:
3 states, 3 edges before and after, the numbered path above, a parseable blueprint theme, a
`ProjectedGraph` round trip, a `fromChart` machine that `crossCheck` agrees violates `NoDoubleCharge`,
`against` passing, and `fixed` reporting the repair from 1 defect to 0.

## CLI wiring (R-300)

The projection layer is reachable from the terminal without a new MCP tool (the registered agent tool
catalog is unchanged):

```bash
# Run the gated verdict, apply labels and a theme, audit against a declared snapshot, diff a baseline.
code-analyzer formal view spec.json \
  --labels labels.json --theme blueprint --against snapshot.json --fixed baseline.json \
  --format json --output view.json

# Turn an accepted statechart back into a finite-state machine skeleton (no invented edges).
code-analyzer formal from-chart chart.mmd --machine payment-flow --format json
```

- `--labels <path>` is a JSON object of display strings only; a non-string label is refused.
- `--theme <default|blueprint|sketch>` is presentation-only and re-parses the chart.
- `--against <snapshot>` audits the rendered chart and SARIF against
  `{ initial, invariantIds, states?, transitions? }`; disagreement exits `1` and names every issue.
- `--fixed <baseline>` accepts a previous `formal view` result or `formal verify --format json`
  output and reports `resolved` / `introduced` from the two already-gated verdicts.
- `formal from-chart` emits `code-analyzer/from-chart/1` (`machine`, `initial`, `states`,
  `transitions`) and refuses a chart whose header or initial state is missing.

No LLM, no network and no secret are used; the commands share the single `runFormalVerify` gate.

## Interactive console (R-301)

`docs/verify-console.html` remains script-free and self-contained. Interaction is CSS-only:

- trust chips (`All`, `Checked`, `Trusted`, `Schema`, `N/A`) are radio inputs whose `:checked`
  selectors hide table rows with a different `data-trust`;
- the statechart panel switch toggles between the themed chart and the extracted numbered
  `BUG-1` path when the projection contains one;
- the receipt section is a native `<details>` element with internal section links (`#cards`,
  `#diagram`, `#receipt`), no external URL, no `<script>`, no `<link>`, no `src=` and no `fetch`.

- accessibility (R-303): a skip link to `<main id="main">`, a `<caption>` and `scope="col"` on every
  table header, labelled navigation/filter/panel groups, `:focus-visible` outlines (including
  `:has()` styling for the visually hidden radio chips) and a `prefers-reduced-motion` reset.

`verify-view-gate` refuses a page that loses those controls or gains a script, external link/source
or network call; it also checks the skip link target, main landmark, caption, five scoped headers,
group labels and focus/reduced-motion styles. The gate still compares the page byte-for-byte with
recomputation.
