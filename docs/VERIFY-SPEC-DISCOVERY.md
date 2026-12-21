# Spec Discovery — Test Assertions Propose, a Reviewer Accepts

A verification invariant is a business rule, not a token guessed from the implementation. R-301 adds
the smallest honest bridge from existing tests to invariants: `discoverInvariantCandidates` reads
explicit negative assertions in test files and returns **candidates**; `resolveCandidates` turns only
explicitly accepted candidate ids into `FsmInvariant` values. An undecided or rejected candidate
contributes zero rules, so a test cannot silently change a verdict or a capability card.

## What is read

The scanner covers the eight languages that already have an in-repo extraction class (`typescript`,
`javascript`, `java`, `python`, `groovy`, `kotlin`, `swift`, `arkts`). It reads only one explicit
assertion form per language family and never infers a rule from control flow:

| Languages                       | Accepted assertion forms                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript / JavaScript / ArkTS | `expect(payment.state).not.toBe('done')`, `.not.toEqual(...)`, `assert.notStrictEqual(payment.state, 'done')`, `assert.notEqual(...)` |
| Java / Kotlin                   | `assertNotEquals(PayState.DONE, payment.state)` (either argument order, exactly two arguments)                                        |
| Python / Groovy                 | `assert payment.state != "DONE"` (the right-hand side may be a literal or an enum-qualified identifier)                               |
| Swift                           | `XCTAssertNotEqual(payment.state, .done)`                                                                                             |

The receiver must be a state expression (`state`, `payment.state`, `payment.currentState`); the
asserted token is mapped case-insensitively to a state that the language extractor actually found in
the machine source. An assertion about a state the machine does not contain is ignored. Comment lines
(`//`, `#`, `*`, `/*`), malformed calls and non-negative assertions are ignored as well.

## API and invariants

| Item                                                                              | Contract                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discoverInvariantCandidates({ lang, sourceFile, source, testFile, testSource })` | returns `InvariantCandidate[]`; each candidate has a deterministic 16-hex id over `lang \| sourceFile \| testFile \| line \| state`, the anchor line and `{ id: 'Inv-<id12>', forbidden: [state] }`                                   |
| `resolveCandidates(candidates, decisions)`                                        | decisions are `Record<candidateId, 'accepted' \| 'rejected'>`; unknown ids, values outside that vocabulary and duplicate candidate objects are rejected; returns `accepted`, `rejected`, `undecided` and `invariants` (accepted only) |
| `verify-spec-gate`                                                                | recomputes `benchmarks/verify-spec.json` from the SHA-pinned corpus `benchmarks/verify-spec-corpus.json`                                                                                                                              |

The gate proves, for each of the eight languages: undecided verdict = `holds`; rejected verdict =
`holds`; accepted verdict = `confirmed-finding` whose grounded counterexample starts at the initial
state and ends at the forbidden state; a fully commented-out test file yields zero candidates.
The nine deterministic `$0` gates now include this one; it uses no LLM, network or secret.

## Honest boundary

- Discovery does not decide whether a rule is true; it only surfaces a candidate anchored to
  `testFile:line` for a human to accept or reject.
- Candidate extraction keeps the existing finite-state fragment ceiling; an assertion about a state
  outside the extracted machine is not a rule.
- Acceptance is an explicit id table passed by the caller. There is no default acceptance, no
  ambient configuration file and no capability-card upgrade: cards stay `checked` or weaker.
- Examples in this repository are committed fixtures (`benchmarks/spec-fixtures/`); the gate checks
  reproducibility, not the semantic correctness of a team's business rule.
