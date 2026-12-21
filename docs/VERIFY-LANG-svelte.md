# Verification Capability — `svelte`

- **Kind:** program language
- **Highest trust class:** `trusted/no-backend`
- **Verification depth:** explicit trusted boundary; no verdict is spoken
- **Backend:** `none` (none)
- **Visualization:** abstract model projection only after an adapter is registered

## Preconditions

- an external adapter with a pinned checksum and negative control

## Explicit semantic gaps and limits

- no sound backend registered for this language
- only the declared finite-state fragment is modelled; the whole language is not
- cross-file calls are outside the extracted fragment and remain assumptions

`trusted/no-backend` means no verdict is spoken until a registered adapter with a pinned checksum and a
negative control exists. `proven` requires both frontend and backend soundness and is rejected by
`capabilityCard` when either is absent. See [VERIFY-STATEMENT.md](VERIFY-STATEMENT.md),
[VERIFY-ARCHITECTURE.md](VERIFY-ARCHITECTURE.md) and [VERIFY-CAPABILITY-CARDS.md](VERIFY-CAPABILITY-CARDS.md).
