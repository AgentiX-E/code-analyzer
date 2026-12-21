# Verification Cache and Wall-Clock Ceiling

A repeated `formal verify` over an unchanged spec, source and backend does not need to be recomputed.
`--cache <path>` reads and writes a `code-analyzer/verify-cache/1` file keyed by the same three
things a verdict depends on — the obligation, the source bytes and the backend identity — and
`--budget-ms <ms>` puts a wall-clock ceiling on one run. Both are deterministic, cost `$0` and make
no network or LLM call.

## Cache file

```json
{
  "schema": "code-analyzer/verify-cache/1",
  "entries": {
    "payment-flow": {
      "key": "<64-hex cache key>",
      "result": { "verdict": {}, "hasDefect": false, "sarif": {}, "report": "…" }
    }
  }
}
```

The file maps one identity — the spec's `machine` name — to one entry holding the key the run was
produced under and the stored delivery. Parsing refuses, with exit 1 and
`[code-analyzer] invalid cache: …`, any of: malformed JSON, a non-object document, a foreign
`schema` string, a non-object `entries` map, an entry that is not an object, an entry without a
non-empty string `key`, or an entry whose `result` is not an object. A refused file is never
overwritten.

## Key

`formalCacheKey(spec, source, replaySource?)` returns `cacheKey(obligationDigest, sourceDigest,
backendDigest)` from `@code-analyzer/verify`:

| Part             | Digest of                                                                                                                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| obligationDigest | canonical JSON of `machine`, `file`, `language` (default `typescript`), `initial`, `invariants` sorted by id with each `forbidden` list sorted, `invariantSentences` sorted by key, `toolName`, `toolVersion`, and the optional `informationUri` and `cap` |
| sourceDigest     | the source bytes, or `source + NUL + replaySource` when `replaySourcePath` is declared                                                                                                                                                                     |
| backendDigest    | `in-repo-formal                                                                                                                                                                                                                                            | <language> | <toolName> | <toolVersion>` |

A change to any spec field that shapes the delivery, to the source or replay bytes, or to the
declared backend identity produces a different key, so a stored delivery is never reused across it.
Declaration order of invariants, forbidden states and sentences does not create a second key.

## Run semantics

| Situation                      | Exit | Cache report                                                  | Cache file                            |
| ------------------------------ | ---: | ------------------------------------------------------------- | ------------------------------------- |
| Cold run, no confirmed defect  |    0 | `hit: false, stored: true`                                    | entry written for the machine         |
| Warm run, exact key match      |    0 | `hit: true, stored: false`                                    | unchanged                             |
| Confirmed finding              |    2 | `hit: false, stored: false`                                   | unchanged — findings are never stored |
| Elapsed over `--budget-ms`     |    1 | `hit: false/true, stored: false`                              | not written                           |
| Elapsed equal to `--budget-ms` |    0 | as a normal run                                               | written when holding                  |
| Cache bytes or entry malformed |    1 | none (`invalid cache` on stderr)                              | unchanged                             |
| Non-integer `--budget-ms`      |    1 | none (`--budget-ms must be a non-negative integer` on stderr) | unchanged                             |

A warm run prints the exact stored delivery: `--format json` delivery and `--format sarif` output
are byte-identical to a fresh uncached run, and `verify-cache-gate` recomputes that equality for
eight languages. A stored result is reused only when its shape is a no-defect delivery
(`hasDefect: false`, string `report` and `sourceSha`, string `verdict.kind`, object `sarif`); an
entry claiming a defect — the one shape a cache can never legitimately hold — is refused.

Exceeding the ceiling is a recorded timeout: `ERROR: verification exceeded budget: <elapsed>ms >
<ceiling>ms ceiling` with exit 1 and `ok: false` in JSON, no verdict and nothing stored. The
ceiling applies with or without `--cache`; without `--cache` the output carries no cache line or
field. The clock is injectable through the command IO (`now`) so a test or gate can pin elapsed
time without sleeping.

## CLI surface

```
code-analyzer formal verify spec.json --cache .cache/verify-cache.json --budget-ms 2000 --format json
```

- `--format json` adds `"cache": { "hit": boolean, "stored": boolean }` only when `--cache` is
  given.
- `--format text` appends one line to a verdict: `cache: hit (unchanged obligation, source and
backend)`, `cache: miss (result stored)` or `cache: miss (finding, not stored)`.
- `--format sarif` is unchanged by the cache — a hit and a fresh run emit the same bytes.

## Proof

- `scripts/verify-cache-gate.mjs` → `benchmarks/verify-cache.json`: for each of the eight
  SHA-pinned corpus languages it drives the real CLI action over temporary files and proves cold
  store, warm hit equal to fresh delivery and SARIF, source-mutation and backend-version
  invalidation, finding not cached, timeout not stored and the elapsed-equals-ceiling boundary, plus
  corrupt-cache and tampered-entry refusal.
- `tests/e2e/a-repeated-verification-hits-the-cache-and-a-timeout-is-recorded.test.ts`: a real
  temporary directory and the real `formal verify` command surface, no mocks.
- `packages/verify/src/__tests__/verdict-cache.test.ts` pins the file format, and
  `packages/cli/src/__tests__/formal-cache.test.ts` pins the key and every command branch.

## Honest boundaries

- The cache covers `formal verify` over the in-repo extraction class. External backend runs routed
  through `verifyWithRegistry` are recorded by the verdict ledger and receipt instead.
- One entry per `machine` name: storing a later holding run for the same machine replaces the
  previous entry.
- Validity is key equality only — there is no ambient TTL or clock-based expiry.
- A cached delivery is an opaque JSON payload checked for the no-defect delivery shape; it is not
  re-signed. The key pins the inputs and the file is meant for local or CI reuse.
- A confirmed finding is never stored, so no stale counterexample can be printed without being
  re-derived and re-grounded against the source bytes.
