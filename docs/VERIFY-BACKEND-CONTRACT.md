# Verification Backend Contract

Every backend implements the same small contract so the obligation queue is language-neutral and a
missing tool is a recorded `skipped`, never a silent pass.

```ts
interface BackendAdapter {
  readonly id: string;
  readonly digest: string;
  verify(
    obligation: VerificationObligation,
    context?: VerificationContext,
  ): AdapterResult | Promise<AdapterResult>;
}

type AdapterResult =
  | { kind: 'holds' | 'confirmed-finding' | 'confirmed-liveness-finding'; evidence: unknown }
  | {
      kind:
        'model-false-positive' | 'disagree' | 'budget-exceeded' | 'skipped' | 'timeout' | 'refused';
      reason: string;
    };
```

## Resolution

`BackendRegistry` is keyed by `(subject.lang, fragment)`. A missing pair resolves to the literal
`'no-backend'`; `verifyWithRegistry` maps that to `{ kind: 'skipped', reason }`. Duplicate
registration, unknown capabilities and empty semantics gaps are errors, not defaults.

The in-repo adapter (`in-repo-formal-fsm`) delegates to R-203 `deliverFormalVerdict` and is pinned by
`digest = sha256('in-repo-formal-fsm/v1:deliverFormalVerdict')`. It supports the eight source
languages with an extraction class: TypeScript, JavaScript, Java, Python, Groovy, Kotlin, Swift and
ArkTS. Other languages are refused by this adapter and require a new registered adapter.

## Process adapter (R-300)

`createProcessBackendAdapter({ id, source, command, args?, timeoutMs? })` runs an external checker
as a child process over one JSON protocol, `code-analyzer/backend-protocol/1`:

- stdin: `{ protocol, obligation, context }` (the obligation plus the source-backed context);
- stdout: exactly one JSON `AdapterResult` object;
- digest: `sha256(protocol | id | source | command | ...args)`, so two machines sharing a descriptor
  cannot silently execute different binaries.

The adapter maps the process edge onto the same downgrade vocabulary rather than guessing:

| Process outcome                              | Result                                      |
| -------------------------------------------- | ------------------------------------------- |
| zero exit + valid `holds`/`confirmed-*` JSON | positive kind with evidence                 |
| zero exit + valid negative kind JSON         | the declared negative kind with its reason  |
| non-zero exit or signal                      | `refused` with exit code and trimmed stderr |
| spawn failure (missing binary)               | `refused` with the process error            |
| timeout (`timeoutMs`, default 30 000)        | `timeout` with the ceiling named            |
| non-JSON / wrong shape / unknown kind        | `refused` naming the malformed field        |

No shell is involved (`spawnSync` with an argv array), stdin carries no environment credentials, and
a refused/timed-out process can never be counted as `holds` or as `formally-verified` by the ledger.

## Pinned manifest (R-302)

`parseBackendManifest` reads `code-analyzer/backend-manifest/1`:

```json
{
  "schema": "code-analyzer/backend-manifest/1",
  "entries": [
    {
      "id": "kani",
      "lang": "rust",
      "fragment": "switch-state",
      "source": "kani 0.56.0",
      "command": "kani",
      "args": ["--json"],
      "protocol": "code-analyzer/backend-protocol/1",
      "sha256": "<64 lowercase hex>"
    }
  ]
}
```

Every field is required and validated (non-empty strings, string `args`, 64-hex `sha256`, unique
`id`). `verifyBackendManifest(manifest, digestOf)` compares each entry's pinned digest with the
digest the environment provides and returns the shared `ProvisionReport` (`missing` / `mismatched`,
sorted). `registerPinnedBackends(registry, manifest, digestOf)` registers a process adapter for an
entry **only** when the digest matches and the protocol is `code-analyzer/backend-protocol/1`; a
missing binary, a mismatched byte or a foreign protocol is recorded in `refused` with its reason and
leaves the registry route unregistered (resolution then reports `skipped`). The manifest pins the
executable bytes; the adapter digest separately pins the protocol, id, source and argv.

## Release-pinned external backend (R-307)

`parseBackendRelease` reads `code-analyzer/backend-release/1` (shipped as
`benchmarks/backend-release-cbmc.json`):

```json
{
  "schema": "code-analyzer/backend-release/1",
  "id": "cbmc-6.11.0",
  "version": "6.11.0",
  "source": "https://github.com/diffblue/cbmc/releases/tag/cbmc-6.11.0",
  "adapter": "cbmc-fsm",
  "asset": {
    "name": "ubuntu-22.04-cbmc-6.11.0-Linux.deb",
    "url": "https://github.com/diffblue/cbmc/releases/download/cbmc-6.11.0/ubuntu-22.04-cbmc-6.11.0-Linux.deb",
    "sha256": "<64 lowercase hex>"
  },
  "executable": { "command": "cbmc", "path": "/usr/bin/cbmc", "sha256": "<64 lowercase hex>" },
  "routes": [{ "lang": "typescript", "fragment": "cbmc-switch-state" }],
  "timeoutMs": 30000
}
```

The parser validates the id, version, https source URL, adapter (`cbmc-fsm`), asset name/url/sha256,
executable command/path/sha256, every route's language against the eight checked languages, and the
optional timeout. `backendReleasePins(release)` returns the two pinned digests
(`<id>:asset`, `<id>:executable`), and `verifyBackendRelease(release, presence)` compares them with the
bytes on disk through the shared `verifyChecksums` report. `registerBackendRelease(registry,
release, presence, { command? })` registers all listed routes **only** when both pins match; otherwise
it records a refusal (`release asset checksum mismatch`, `binary missing`, `checksum mismatch`, …)
and leaves the registry untouched, so resolution stays `skipped`. `command` overrides the executed
path for fixtures and gates without changing the pinned digest of the installed release.

`createCbmcFsmAdapter` (protocol `code-analyzer/cbmc-fsm/1`, digest
`sha256(protocol | id | command | version | executableSha)`) translates an extracted `FsmIr` (the
eight built-in switch-on-state extractors) into a deterministic C harness: an `unsigned int state`
initialised to the initial state, one `choice = nondet_uint()` per step, one guarded transition per
IR edge, and `__CPROVER_assert(cond, "code-analyzer-invariant:<id>")` for each declared invariant
per step, bounded by `states.length` steps (`--unwind states+2`, CBMC's unwinding assertion left on).
The harness is written to a temporary directory and removed after the run; the binary is invoked
with `spawnSync` and an argument array, never a shell.

| CBMC outcome                                                                                                                                                           | Result                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| exit 0 + `VERIFICATION SUCCESSFUL` and every anchor replays against the source bytes                                                                                   | `holds` with `{ backend, states, steps }`                                                                                                        |
| exit 0 but an anchor no longer replays                                                                                                                                 | `model-false-positive`                                                                                                                           |
| exit 10 + `VERIFICATION FAILED` with a trace whose state sequence starts at the initial state, follows only IR transitions and ends in a forbidden state, then replays | `confirmed-finding` with `{ backend, invariantId, trace }` (the `state=<N>u` sequence mapped to sorted state names, adjacent duplicates removed) |
| exit 10 with an unparseable/missing trace or invariant, a wrong start state, a hop not in the IR, a trace not ending in a forbidden state, or failed replay            | `refused` (malformed model output is never believed)                                                                                             |
| timeout (`timeoutMs`, default 30 000)                                                                                                                                  | `timeout`                                                                                                                                        |
| spawn failure, unexpected exit code or signal, `states > maxStates` (default 512), unsupported language, missing context/source                                        | `refused` with the reason                                                                                                                        |

The shipped manifest pins CBMC 6.11.0 (`de9fa1c…` asset, `01ae2ae…` executable) and routes
`cbmc-switch-state` for TypeScript, JavaScript, Java, Python, Groovy, Kotlin, Swift and ArkTS.
`scripts/verify-external-gate.mjs` runs the real binary over clean, defect and drifted fixtures and
asserts that every verdict agrees with the in-repo oracle; `tests/e2e/an-external-cbmc-release-cross-checks-a-grounded-verdict.test.ts`
is the user story, and `.github/workflows/verify.yml` installs the pinned release on the Runner.

## Downgrade vocabulary

| Result                       | Meaning                                               | Counts as verified?                          |
| ---------------------------- | ----------------------------------------------------- | -------------------------------------------- |
| `holds`                      | no forbidden state reachable on the declared fragment | yes, as `checked`                            |
| `confirmed-finding`          | violation replayed against source bytes               | yes, as `checked` (the property is violated) |
| `confirmed-liveness-finding` | liveness counterexample replayed                      | yes, as `checked`                            |
| `model-false-positive`       | source drift or broken anchor                         | no                                           |
| `disagree`                   | the two reachability engines differed                 | no                                           |
| `budget-exceeded`            | state budget reached                                  | no                                           |
| `skipped`                    | no backend or toolchain missing                       | no                                           |
| `timeout`                    | spent-time ceiling exceeded                           | no                                           |
| `refused`                    | adapter declined the obligation/context               | no                                           |

## Evidence and maintenance

- **Trust gate** rejects `assume`, `admit`, `sorry`, `axiom`, `{:verify false}`, `decreases *`, release
  byte drift and a missing `TRUSTED:` note.
- **Ledger** writes `formally-verified` only when the process exit code is zero; non-proof statuses
  stay distinct.
- **Receipt** pins obligation id, verdict, `sourceSha`, backend id/digest, evidence digest and TCB
  signer; any edit invalidates the receipt digest.
- **Checksums** treat a missing file as `missing` and a wrong digest as `mismatched`; both fail
  provisioning and downgrade the run to `skipped`.
- **Cache** key is `sha256(obligationId | sourceDigest | backendDigest)`, so a changed backend artifact
  invalidates the cached verdict.
- **Budget** classifies `costMs <= ceilingMs` as `ran`, otherwise `timeout`.
- **Maintenance** classifies byte-identical source as `in sync`, changed-but-anchors-intact as
  `updated`, a moved anchor as `bug`, and a removed anchor as `blocked`; `nextSyncMarker` refuses to
  advance the marker on `bug` or `blocked`.
