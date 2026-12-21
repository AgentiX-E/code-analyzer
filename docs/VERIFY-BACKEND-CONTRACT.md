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
