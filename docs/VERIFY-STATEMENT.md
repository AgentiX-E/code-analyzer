# Verification Statement and Allowed Wording

This document is the single permitted external statement about formal verification in code-analyzer.
`scripts/verify-claim-gate.mjs` scans every committed Markdown file for universal over-claims and
`scripts/verify-obligation-gate.mjs` asserts `false-proven = 0`.

## Allowed statement

> code-analyzer verifies bounded finite-state fragments. For the eight source languages with an
> in-repo extraction class, it checks declared invariants with two independent reachability engines,
> replays every counterexample hop against the source bytes, and emits SARIF, a reader report, a
> replay test, a Mermaid statechart and a self-contained Web view from one `sourceSha`. Other
> languages and formats carry explicit `trusted/no-backend`, `schema-checked` or `not-applicable`
> cards. A view is a projection and never changes the verdict, adds a transition or changes a trust
> class. `proven` is reserved for backends whose frontend translation and backend are both argued
> sound; current cards are `checked` or weaker.

## Four labels

| Label     | Meaning                                                                      | How it is earned                                                                                   |
| --------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `proven`  | property holds for the fragment under both soundness arguments               | only when `soundness.frontend` and `soundness.backend` are true; otherwise `capabilityCard` throws |
| `checked` | a real backend ran and returned a grounded verdict on the declared fragment  | in-repo formal delivery, eight source languages                                                    |
| `tested`  | downgraded outcome (`model-false-positive`, `disagree`, `budget-exceeded`)   | recorded as a test result, never a proof                                                           |
| `trusted` | no sound backend is registered, or the run was `skipped`/`timeout`/`refused` | explicit trusted boundary, never counted as verified                                               |

`schema-checked` is used for the ten structural formats; `not-applicable` is used for `pdf` and never
moves.

## Forbidden wording (enforced)

- claiming that a proof covers the whole language set or every input: the universal quantifier over
  languages or inputs is the banned shape;
- claiming a universal absence of vulnerabilities or false positives across every project;
- writing an absolute `100%` claim about soundness or proof coverage.

Measured benchmark statements are allowed when they name the dataset and are not universal claims.

## Acceptance predicate

1. Every identifier in `SUPPORTED_LANGUAGES` has exactly one capability card.
2. `false-proven = 0` in cards and in any four-label report.
3. Every `Proven` claim (when a future backend earns one) replays to a receipt, a backend digest and a
   TCB signer.
4. `skipped`, `timeout`, `refused` and `model-false-positive` are never counted in the verified
   numerator.
5. No committed document trips `claimGate`.
