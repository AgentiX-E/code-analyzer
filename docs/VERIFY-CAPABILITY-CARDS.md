# Verification Capability Cards

> Generated from `buildCapabilityCards()` in `@code-analyzer/verify`; held to uniqueness and
> `false-proven = 0` by `scripts/verify-obligation-gate.mjs`. Every identifier in
> `SUPPORTED_LANGUAGES` has exactly one card. A card states the highest guarantee the current
> repository can honestly justify, not a roadmap wish.

The 34 scanner identifiers are 23 program-language identifiers (the published language matrix groups
`c` and `cpp` into one C/C++ row, which is why it shows 22 program rows) plus 11
configuration/markup/document formats.

| Language     | Kind    | Trust                | Depth                                                          | Backend              | Visualization                                                               |
| ------------ | ------- | -------------------- | -------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------- |
| `arkts`      | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `bash`       | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `c`          | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `cpp`        | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `csharp`     | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `css`        | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `dart`       | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `dockerfile` | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `elixir`     | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `go`         | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `groovy`     | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `hcl`        | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `html`       | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `java`       | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `javascript` | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `json`       | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `kotlin`     | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `lua`        | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `markdown`   | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `pdf`        | format  | `not-applicable`     | archive format; not applicable                                 | `none`               | —                                                                           |
| `php`        | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `python`     | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `r`          | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `ruby`       | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `rust`       | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `scala`      | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `sql`        | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `svelte`     | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
| `swift`      | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `toml`       | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `typescript` | program | `checked`            | source-level finite-state reachability + counterexample replay | `in-repo-formal-fsm` | stateDiagram-v2 + view labels + numbered bug path + self-contained Web view |
| `xml`        | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `yaml`       | format  | `schema-checked`     | structural schema constraints                                  | `schema-validator`   | schema tree                                                                 |
| `zig`        | program | `trusted/no-backend` | explicit trusted boundary; no verdict is spoken                | `none`               | abstract model projection only after an adapter is registered               |
