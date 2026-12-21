# Verification Capability — `typescript`

- **Kind:** program language
- **Highest trust class:** `checked`
- **Verification depth:** source-level finite-state reachability + counterexample replay
- **Backend:** `in-repo-formal-fsm` (in-repo)
- **Visualization:** stateDiagram-v2 + view labels + numbered bug path + self-contained Web view

## Preconditions

- declared invariant and initial state
- supported finite-state extraction fragment
- verification-time bytes match release bytes
- in-repo backend checksum recorded

## Explicit semantic gaps and limits

- only the declared finite-state fragment is modelled; the whole language is not
- cross-file calls are outside the extracted fragment and remain assumptions

`trusted/no-backend` means no verdict is spoken until a registered adapter with a pinned checksum and a
negative control exists. `proven` requires both frontend and backend soundness and is rejected by
`capabilityCard` when either is absent. See [VERIFY-STATEMENT.md](VERIFY-STATEMENT.md),
[VERIFY-ARCHITECTURE.md](VERIFY-ARCHITECTURE.md) and [VERIFY-CAPABILITY-CARDS.md](VERIFY-CAPABILITY-CARDS.md).
