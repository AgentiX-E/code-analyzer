# Verification Architecture — Obligation Bus, Evidence Gates and Model Projections

> **Status (R-307).** The obligation runtime lives in `packages/verify` (`@code-analyzer/verify`). It extends
> the existing `packages/intelligence/src/formal` decision engine (R-198..R-216) without changing its
> extraction, cross-check or replay logic. A release-pinned CBMC 6.11.0 binary answers the eight checked
> languages through `cbmc-fsm`, and twelve `$0` gates recompute every committed artifact (the external
> gate fetches nothing: its pinned release must already be installed).

## 1. What the repository already had, and what this layer adds

The existing formal module extracts a finite-state machine from eight source languages, asks two
independent reachability engines (forward BFS and iterative fixpoint) to agree rule by rule, replays
every counterexample hop against the source bytes, and renders SARIF, a reader report, a replay test,
a Mermaid statechart and a self-contained Web view. A drifted or suppressed verdict produces zero
findings in every artifact.

This layer adds the honesty boundary around that engine:

| Layer                                            | Responsibility                                                                                         | Never does                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| L0 Source & contracts                            | source bytes, declared invariants and `TRUSTED:` notes                                                 | guesses a business rule from a token                 |
| L1 Facts                                         | tree-sitter facts, unified index, knowledge graph                                                      | calls a syntax capture a proof                       |
| L2 Obligation bus (`packages/verify/src/vir`)    | `(language, fragment, property)` obligation, numbered assumptions, capability cards, backend registry  | upgrades a card by installing a package              |
| L3 Decision (`packages/intelligence/src/formal`) | real in-repo finite-state verdict + counterexample replay                                              | lets an LLM narration replace a verdict              |
| L4 Evidence (`packages/verify/src/evidence`)     | trust gate, green-rerun ledger, four-label report, receipt, claim gate                                 | counts `skipped`, `timeout` or `refused` as `proven` |
| L5 Projection (`packages/verify/src/view`)       | labelled chart, numbered bug path, theme, `ProjectedGraph`, `fromChart`, `against`, `fixed`, dashboard | adds an edge or changes a trust class                |

## 2. Twelve machine-checkable invariants

| #   | Invariant                                                                                 | Where it is checked                                                     |
| --- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| I1  | one source feeds both verdict and chart                                                   | `deliverFormalVerdict` takes one `source`; `sourceSha` pinned           |
| I2  | every counterexample hop is replayed against bytes; drift downgrades                      | `replayCounterexample`; 8-language negative controls                    |
| I3  | two engines must agree before a verdict is spoken                                         | `crossCheck` / `reconcile`                                              |
| I4  | a view changes labels and colours, never edges or trust class                             | `applyView` returns `unchanged`; `verify-view-gate`                     |
| I5  | suppressed verdicts emit zero findings in every projection                                | SARIF/report/chart/annotation gates; `applyView` bug-path guard         |
| I6  | only a green rerun writes a positive ledger row                                           | `VerdictLedger.append`; `verify-ledger-gate`                            |
| I7  | forbidden proof holes and release-byte drift are rejected                                 | `trustGate`; `verify-trust-gate` (8 rejected controls of 9 cases)       |
| I8  | every assumption is numbered, anchored to `file:line`, and marked `(!)` when unguaranteed | `assumptionsFromSource`; `verify-obligation-gate`                       |
| I9  | every declared property must be killed by at least one mutation                           | `verify-mutation-gate`: removed back-edge `confirmed-finding -> holds`  |
| I10 | `checked`/`tested`/`confidence` never silently becomes `proven`                           | `fourLabel` / `fourLabelReport`; strict report refuses any false-proven |
| I11 | every scanner language has exactly one capability card, with its ceiling written down     | `CapabilityRegistry`; `verify-obligation-gate`                          |
| I12 | public prose cannot claim a universal proof                                               | `claimGate`; `verify-claim-gate` scans all committed Markdown           |

## 3. Five layers of evidence in code

- `packages/verify/src/vir/obligation.ts` — deterministic id `sha256(lang|file|symbol|kind|spec)[:16]`;
  an obligation with an empty `semantics.gaps` list is refused.
- `packages/verify/src/vir/assumptions.ts` — parses explicit `TRUSTED:` comments and caller-declared
  assumptions, assigns sequence numbers and anchors each one.
- `packages/verify/src/vir/capability.ts` — builds one card per identifier in
  `SUPPORTED_LANGUAGES`; `capabilityCard` rejects `proven` unless both frontend and backend soundness
  are stated.
- `packages/verify/src/vir/registry.ts` — routes `(language, fragment)` to a registered adapter; an
  unregistered pair resolves to the literal `'no-backend'` and becomes `skipped`.
- `packages/verify/src/backends/in-repo-formal.ts` — delegates to `deliverFormalVerdict` and maps the
  existing verdict vocabulary one-to-one onto the adapter contract.

## 4. Language ceilings (34 scanner identifiers)

The scanner's `SUPPORTED_LANGUAGES` has 34 concrete identifiers: 23 program-language identifiers
(the published matrix groups `c` and `cpp` into one C/C++ row, hence 22 published rows) and 11
configuration/markup/document formats.

```
 8 checked          source-level finite-state reachability + replay
15 trusted/no-backend explicit trusted boundary; no verdict is spoken
10 schema-checked   structural constraints only
 1 not-applicable   pdf (archive format)
--
34 identifiers       false-proven = 0
```

A card moves `trusted/no-backend -> checked` only after a real adapter passes a negative control;
`checked -> proven` additionally requires sound frontend translation and a sound backend. Per-language
cards are in [`docs/VERIFY-CAPABILITY-CARDS.md`](VERIFY-CAPABILITY-CARDS.md) and
`docs/VERIFY-LANG-<lang>.md`.

## 5. Gates and artifacts

Every gate below is deterministic, costs `$0` (no LLM, no network, no secret) and recomputes its
artifact from a SHA-pinned corpus:

| Gate                                 | Artifact                                                  | What it refuses                                                                                                                                                                                                                             |
| ------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/verify-obligation-gate.mjs` | `benchmarks/verify-obligations.json`                      | missing/duplicate cards, empty gaps, unmarked assumptions, deterministic-id drift                                                                                                                                                           |
| `scripts/verify-trust-gate.mjs`      | `benchmarks/verify-trust.json`                            | `assume`, `admit`, `sorry`, `axiom`, `{:verify false}`, `decreases *`, release drift, missing `TRUSTED:` note                                                                                                                               |
| `scripts/verify-ledger-gate.mjs`     | `benchmarks/verify-ledger.json`                           | positive row with non-zero exit; timeout/skip counted as verified                                                                                                                                                                           |
| `scripts/verify-provision-gate.mjs`  | `benchmarks/verify-provision.json`                        | missing binary or mismatched checksum treated as passing                                                                                                                                                                                    |
| `scripts/verify-maintain-gate.mjs`   | `benchmarks/verify-maintain.json`                         | broken anchor advancing the sync marker                                                                                                                                                                                                     |
| `scripts/verify-mutation-gate.mjs`   | `benchmarks/verify-mutation.json`                         | a mutation that leaves the verdict unchanged                                                                                                                                                                                                |
| `scripts/verify-view-gate.mjs`       | `benchmarks/verify-view.json`, `docs/verify-console.html` | edge-count/trust-class change, grammar break, chart/checker disagreement, non-self-contained or inaccessible page                                                                                                                           |
| `scripts/verify-claim-gate.mjs`      | `benchmarks/verify-claims.json`                           | universal over-claims in committed Markdown (with injected negative controls)                                                                                                                                                               |
| `scripts/verify-spec-gate.mjs`       | `benchmarks/verify-spec.json`                             | accepting a candidate implicitly, ignoring a checked language, or letting a commented assertion become a rule                                                                                                                               |
| `scripts/verify-discover-gate.mjs`   | `benchmarks/verify-discover.json`                         | listing or an emitted template that produces a verdict, an accepted candidate without a grounded finding, or a rejected one that still verifies                                                                                             |
| `scripts/verify-cache-gate.mjs`      | `benchmarks/verify-cache.json`                            | a warm cache hit that differs from a fresh delivery or SARIF, a source/backend change that keeps the key, a cached finding, a timeout that stores, or a corrupt/tampered cache that is overwritten                                          |
| `scripts/verify-external-gate.mjs`   | `benchmarks/verify-external.json`                         | a release asset or executable whose SHA-256 differs from its pin, a route registered without both pins, a CBMC verdict that disagrees with the in-repo oracle, a defect fixture without a grounded trace, or a drift that is not downgraded |

The workflow `.github/workflows/verify.yml` runs all twelve gates with `--check` and the package/E2E
tests on a GitHub Runner. It downloads the pinned CBMC 6.11.0 `.deb`, verifies its SHA-256, installs
it and then verifies the installed binary's SHA-256 before running the gates.

## 6. Roadmap (what is deliberately not claimed yet)

Implemented in R-299: VIR bus, in-repo adapter, evidence gates, cache/budget/provision/maintain
helpers, view projection, dashboard and Runner gates. Implemented in R-300: the process-level
external backend adapter (`backends/process.ts`, protocol `code-analyzer/backend-protocol/1`) and
the CLI surfaces `formal view` (`--labels`, `--theme`, `--against`, `--fixed`) and
`formal from-chart`; no new MCP tool is added (the agent tool catalog stays as registered).
Implemented in R-301: spec discovery (`vir/spec-discovery.ts`, eight checked-language assertion
grammars, explicit accept/reject resolution, `verify-spec-gate`) and CSS-only interactive console
filters, bug-path panel switch and collapsible receipt. Implemented in R-302: richer assertion
grammars (Hamcrest, AssertJ, unittest, Spock `then:` comparisons), the `formal discover` CLI surface
(`commands/formal-discover.ts`) and the SHA-256-pinned backend manifest
(`provision/manifest.ts`, `verify-discover-gate`). Implemented in R-303: Spock `where:` data pipes
and data tables in `spec-discovery.ts`, `formal discover --emit-template` with the
`code-analyzer/formal-decisions/1` template and explicit `undecided` decisions, and an accessible
script-free console (skip link, main landmark, table caption with scoped headers, focus-visible
styles, reduced-motion reset) enforced by `verify-view-gate`. Implemented in R-304: the incremental
verification cache and wall-clock ceiling on `formal verify` (`cache/verdict-cache.ts`,
`--cache`, `--budget-ms`, `verify-cache-gate`), documented in `docs/VERIFY-CACHE.md`. Implemented in
R-307: the release-pinned external backend (`provision/release.ts`, schema
`code-analyzer/backend-release/1`, `benchmarks/backend-release-cbmc.json`) and the real CBMC 6.11.0
`cbmc-fsm` adapter (`backends/cbmc.ts`, protocol `code-analyzer/cbmc-fsm/1`): the eight built-in FSM
extractors feed a deterministic C harness, the real CBMC binary proves or refutes it, a proved
result still replays every anchor before it is spoken, and a refutation is only believed after its
state trace is parsed, mapped to state names and replayed against the source bytes. The gate
`verify-external-gate.mjs` pins the asset and executable SHA-256 and checks the external verdicts
against the in-repo oracle.

Remaining phases, in order:

1. **Concrete external backends** — CBMC 6.11.0 over the in-repo FSM extractors is delivered in
   R-307 for eight languages and remains scoped to the switch-state fragment; register Kani/Verus
   (Rust), Stainless (Scala), OpenJML/KeY (Java) and CBMC/Frama-C over C/C++ source over the shipped
   process adapter, with checksum manifests, negative controls and capability cards that move from
   `trusted/no-backend` to `checked` only with a soundness argument.
2. **Spec discovery** — delivered in R-301/R-302 for explicit negative assertions across the 8
   checked languages; richer frameworks (Spock data tables, Hamcrest custom matchers) can extend
   the grammar list without widening acceptance.
3. **Embedded kernels** — z3 / everystate / tla-ts adapters behind the same contract, with missing
   binaries reported as `skipped`.
4. **Incremental CI** — obligation cache keyed by `(obligationId, sourceDigest, backendDigest)` and a
   per-PR proof-time ceiling.
5. **Measured validation** — mutation corpus expansion and differential checks against TLC-compatible
   semantics; keep `false-proven = 0`.

## 7. Research anchors

The design follows published practice rather than inventing vocabulary: chart and checked model as
one object, numbered counterexample paths, and view modules that cannot change trust classes
([pstack statechart skill](https://github.com/ChHsiching/pstack-zcode/blob/main/skills/statechart/SKILL.md)); TLC-compatible TLA+ checking with projected graphs
([everystate](https://github.com/mattzcarey/everystate)); Mermaid `stateDiagram-v2` grammar
([Mermaid docs](https://mermaid.js.org/syntax/stateDiagram.html)); Rust verification with
[Verus](https://github.com/verus-lang/verus) and [Kani](https://github.com/model-checking/kani);
executable language semantics in [K](https://kframework.org/); and the vericoding benchmark for
formally verified synthesis ([arXiv:2509.22908](https://arxiv.org/abs/2509.22908)).

The honest boundary is not a limitation of effort: general termination and equivalence are
undecidable for Turing-complete languages. Bounded fragments with declared assumptions and explicit
ceilings are the only defensible contract.

## 8. The generic evaluation contract (issue #102)

A host that wants to gate analyzer quality needs three things that do not name this repository's corpora or storage:
a labelled probe set, pure metric functions and a thresholded, deterministic evidence report. `@code-analyzer/verify`
now exports them from `src/evidence/metrics.ts`, `probes.ts` and `decision-trace.ts`:

- **Metrics** — `recallAtK`, `precisionAtK`, `mrr`, `ndcgAtK` (graded gains), `pairwiseMetrics`
  (`tp/fp/fn` plus precision, recall and F1) and `clusterPurity`. Every figure is rounded to four decimals by
  `roundMetric`; a metric with no denominator returns `0` rather than `NaN`, and non-finite inputs throw `RangeError`.
- **Probes** — `PROBE_SCHEMA = 'code-analyzer-probe-set/v1'`: `{ schema, cases: [{ id, fixture, relevant?, gains?,
decision? }] }`, validated by `probeSetProblems` (all problems, not the first) and parsed by `parseProbeSet`.
- **Thresholds** — `evaluateThresholds(metrics, table)` returns sorted per-metric decisions with `{accepted, code}`
  (`OK`, `MISSING_METRIC`, `BELOW_MIN`, `ABOVE_MAX`, or a rule's own code). A missing metric is refused, never skipped.
- **Evidence report** — `buildEvidenceReport` emits `EVIDENCE_SCHEMA = 'code-analyzer-evidence/v1'` with the probe
  digest, sorted metrics, threshold decisions, optional sorted groups and a `sha256:` digest over its own body; no
  timestamps, paths, pids or iteration-order fields exist in the shape.
- **Decision traces** — `decisionTrace` records `{gate, subject, operation, target, allow, code, steps}` with a
  `sha256:` digest over exactly those fields; `runDecisionMatrix(cases, gate)` compares outcomes and codes with the
  registered matrix and counts `unexpectedAllows` and `falseDenies` separately. `traceLogJson` sorts traces by digest.
- **CLI gate** — `pnpm exec tsx scripts/evidence-report.mjs --probes p.json --metrics m.json --thresholds t.json
[--groups g.json] --out r.json [--check]` exits `0` when every threshold accepts (and `--check` matches byte for
  byte), `1` when a threshold fails or the committed report drifted, `2` on malformed invocation or input.

Verification: `packages/verify/src/__tests__/evidence-contract.test.ts` (20 cases, all three modules at 100 % of the
measured dimensions) and `tests/e2e/a-probe-set-is-gated-by-its-thresholds.test.ts` (3 cases driving the CLI).
