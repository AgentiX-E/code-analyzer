# Verification Capability — `dockerfile`

- **Kind:** configuration / markup / document format
- **Highest trust class:** `schema-checked`
- **Verification depth:** structural schema constraints
- **Backend:** `schema-validator` (in-repo)
- **Visualization:** schema tree

## Preconditions

- a structural schema or explicit not-applicable decision

## Explicit semantic gaps and limits

- structural constraints do not imply behavioural correctness

`trusted/no-backend` means no verdict is spoken until a registered adapter with a pinned checksum and a
negative control exists. `proven` requires both frontend and backend soundness and is rejected by
`capabilityCard` when either is absent. See [VERIFY-STATEMENT.md](VERIFY-STATEMENT.md),
[VERIFY-ARCHITECTURE.md](VERIFY-ARCHITECTURE.md) and [VERIFY-CAPABILITY-CARDS.md](VERIFY-CAPABILITY-CARDS.md).
