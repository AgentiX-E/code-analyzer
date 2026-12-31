# HITL Review API

Human-in-the-loop review over generated change sets: durable tasks, inline annotations anchored by
quoted text, cross-revision migration, a deterministic regeneration request and an AG-UI shaped
event stream. Routes are mounted under `${config.apiPrefix}/hitl` (default `/api/v1/hitl`) by
`createServer`; see `packages/server/src/hitl/` and `packages/server/src/routes/hitl.ts`.

## Routes

| Method | Path                                | Result                                                                                                                   |
| ------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/hitl/tasks`                       | `{ tasks }`; optional `status` / `kind` filters                                                                          |
| `POST` | `/hitl/tasks`                       | open a review task with a revision snapshot; 201 `{ task, review, changeSet }`; `requestedBy` bound to the principal     |
| `GET`  | `/hitl/tasks/{taskId}`              | `{ task }`; unknown task 404                                                                                             |
| `GET`  | `/hitl/tasks/{taskId}/events`       | SSE stream; `Last-Event-ID` header or `lastEventId` query replays later events; closed tasks end the stream after replay |
| `POST` | `/hitl/tasks/{taskId}/answers`      | first commit 201; identical replay 200 (`duplicate: true`); different payload for the same `answerId` 409                |
| `POST` | `/hitl/tasks/{taskId}/cancel`       | `{ task }`                                                                                                               |
| `GET`  | `/hitl/tasks/{taskId}/review`       | `{ review }` revision snapshot (files with diffs, parsed ranges, annotations, decision log)                              |
| `POST` | `/hitl/tasks/{taskId}/annotations`  | external annotation (linter/CI/agent), 201, streams `CUSTOM(on_annotation)`                                              |
| `GET`  | `/hitl/tasks/{taskId}/regeneration` | `{ request }` deterministic regeneration request (open annotations sorted by path, line, id)                             |

Error codes: `E_HITL_TASK_UNKNOWN` 404; `E_HITL_ANSWER_INVALID` 400; `E_HITL_CLOSED`,
`E_HITL_REVISION_CONFLICT`, `E_HITL_ANSWER_CONFLICT` 409; `E_HITL_SELF_APPROVAL`,
`E_HITL_NOT_ASSIGNED`, `E_HITL_FORBIDDEN`, `E_HITL_IDENTITY_MISMATCH` 403; `E_HITL_EXPIRED` 410;
`E_HITL_INTERNAL` 500. An expired answer moves the task to `expired` and emits `STATE_DELTA` +
`RUN_FINISHED(result: 'expired')` before the 410.

## Authentication and authorization

The HITL surface uses the server's API-key authentication (`config.auth.enabled`) plus a policy that
maps every HITL action onto an RBAC permission and binds the acting identity to the authenticated
key (`packages/server/src/hitl/policy.ts`).

- `auth.apiKeys`: bare keys accepted by the middleware. A bare key with no principal entry acts as
  `auth.defaultPrincipal`, which defaults to `{ id: 'api-key', roles: ['admin'] }`.
- `auth.principals`: `{ apiKey, id, roles }` entries. A principal key is accepted without repeating
  in `apiKeys`; its `id` is the only identity answers and annotations may claim, and its `roles` are
  evaluated by the core `RBACEngine` (exported from `@code-analyzer/core`).
- With `auth.enabled: false` the policy is a no-op, so local and trusted deployments keep the open
  behaviour above.

| HITL action                       | Permission      | Routes                                                                                |
| --------------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| read tasks / review / SSE / regen | `hitl:read`     | `GET /tasks`, `/tasks/:id`, `/tasks/:id/review`, `/events`, `/tasks/:id/regeneration` |
| create a review task              | `hitl:create`   | `POST /tasks`                                                                         |
| answer                            | `hitl:answer`   | `POST /tasks/:id/answers`                                                             |
| cancel                            | `hitl:cancel`   | `POST /tasks/:id/cancel`                                                              |
| external annotation               | `hitl:annotate` | `POST /tasks/:id/annotations`                                                         |

Default roles (least privilege): `viewer` → `hitl:read`; `developer` and `ci-bot` → `hitl:read`,
`hitl:create`, `hitl:annotate`; `reviewer` → `hitl:read`, `hitl:create`, `hitl:answer`,
`hitl:cancel`, `hitl:annotate`; `admin` → everything via `admin:*`. A role carrying `hitl:*` grants
all five.

Identity binding: for an authenticated request, `by` on answers and cancels, `author` on external
annotations and `requestedBy` on task creation are filled from the principal when omitted and must
equal the principal when present.
A different claimed identity fails with 403 `E_HITL_IDENTITY_MISMATCH` before the body reaches the
hub, so nothing is stored and no event is emitted. Answer replay is bound to the same principal
because `by` participates in the payload digest. `assignment.approvers` and `minApprovers` still
apply on top: a quorum counts distinct authenticated principals.

The middleware's own 401/403 responses (`{ error, message }`) cover a missing or unknown key; the
HITL-level 403 responses carry `{ code, message, details }` with `E_HITL_FORBIDDEN` (details:
`action`, `permission`, `principal`) or `E_HITL_IDENTITY_MISMATCH` (details: `field`, `principal`,
`claimed`).

Browser clients: `EventSource` cannot attach an `x-api-key` or `Authorization` header, so an
authenticated deployment fronts the same-origin API with a proxy that authenticates the reviewer and
injects the header (REST and SSE alike). Configure the principal's `id` to the identity the panel
sends as `reviewer` (default `human:reviewer`); the default principal id keeps the panel working
behind such a proxy.

### Authenticated browser deployment (R-305)

`createAuthProxy` from `@code-analyzer/server` (`packages/server/src/proxy/auth-proxy.ts`) is the
reference same-origin proxy. It serves the built web bundle and forwards `/api` and `/api/*` to the
API origin with the configured key written onto the upstream request, so the key never reaches the
browser:

| Behaviour          | Rule                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API forwarding     | method, path, query, headers and body forwarded; the configured header receives the server-side key                                                                                      |
| Client credentials | any client `x-api-key`, the configured header name, `authorization`, `proxy-authorization` and `cookie` are removed before forwarding, so a page cannot forge or downgrade the principal |
| Streaming          | SSE responses stream through; when the browser disconnects, the upstream request is destroyed instead of staying open                                                                    |
| Static bundle      | `index.html`, JS, CSS, SVG, PNG and JSON served with `no-store`, `nosniff` and `no-referrer`; only GET/HEAD; traversal, backslash, NUL and malformed encodings are refused 400/403       |
| Failure            | unreachable origin returns 502 JSON; a mid-stream origin failure destroys the downstream response                                                                                        |

The Chromium gate runs the panel behind this proxy with RBAC principals: it asserts a direct
unauthenticated request is 401, a wrong key is 403, a viewer cannot answer (403 `E_HITL_FORBIDDEN`),
the proxy injects the key while overwriting a forged `x-api-key`/`Authorization`, the browser DOM and
request URLs contain no key, the answer and inline annotation are attributed to `human:reviewer`,
and a Tab/Enter keyboard path selects a diff line.

### Agent and MCP clients (R-306)

`POST /hitl/tasks` is the single entry point for an agent or CI job that wants a human to review a
generated change. The body requires `title` and a non-empty `files` array (`{ path, before?, after?,
role? }`); optional fields are `id`, `kind` (default `artifact-review`), `revision`,
`subjectDigest`, `changeSetId`, `previousRevision`, `binding`, `prompt`, `assignment` and a partial
`decisionSchema`. `previousRevision` requires `changeSetId`; when both are present the previous
revision's annotations are migrated into the new snapshot. Malformed bodies fail 400
`E_HITL_ANSWER_INVALID` naming the field; a duplicate task id is refused 400 without overwriting the
existing task.

MCP exposes the same task model through three tools (`packages/mcp/src/tools/hitl-review.ts`) backed
by the shared HTTP client (`packages/shared/src/http/hitl-bridge.ts`, re-exported for MCP as
`packages/mcp/src/tools/hitl-bridge.ts`):

| Tool                   | Effect | Server call                                              | Purpose                                                               |
| ---------------------- | ------ | -------------------------------------------------------- | --------------------------------------------------------------------- |
| `review_task_open`     | write  | `POST /hitl/tasks`                                       | open a durable review task with files and optional revision chain     |
| `review_task_annotate` | write  | `POST /hitl/tasks/{taskId}/annotations`                  | attach an agent finding to an open task                               |
| `review_task_feedback` | read   | `GET /hitl/tasks/{taskId}` + `/review` + `/regeneration` | read the decision, annotations and deterministic regeneration request |

The bridge is configured by `CODE_ANALYZER_SERVER_URL`, optional `CODE_ANALYZER_API_KEY` and
`CODE_ANALYZER_API_PREFIX` (default `/api/v1`), or injected through `ToolContextOptions.hitl`. It
holds no second task model: the agent and the browser panel read and write the same durable objects.
A regeneration workflow is a client loop over `review_task_feedback` — the returned `regeneration.text`
is the deterministic instruction for the next revision; no extra task kind or parallel API exists.

### Standalone CLI client (R-308)

A script, CI step or terminal-only agent has no MCP transport, so the same loop ships as
`code-analyzer hitl` (`packages/cli/src/commands/hitl.ts`) over the shared `HitlBridge` client. It
holds no second task model and no copy of the protocol: the CLI, the MCP tools and the browser panel
read and write one durable object.

| Command                                   | Server call                              | Output                                                                                                             |
| ----------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `code-analyzer hitl open <snapshot.json>` | `POST /hitl/tasks`                       | `--format text` summary (default) or `--format json` `{ task, review, changeSet }`                                 |
| `code-analyzer hitl annotate <taskId>`    | `POST /hitl/tasks/{taskId}/annotations`  | `--path`, `--start-line`, `--end-line`, `--quote`, `--body`, optional `--suggestion`/`--source`; text or json      |
| `code-analyzer hitl feedback <taskId>`    | `GET` task + `/review` + `/regeneration` | `--format text` summary, `--format json` all three, or `--format regeneration` the exact `regeneration.text` bytes |

The snapshot file is a `code-analyzer/hitl-snapshot/1` JSON object: `schema`, `title`, a non-empty
`files` array and the optional `id`, `kind`, `revision`, `changeSetId`, `previousRevision`,
`subjectDigest`, `binding`, `prompt`, `assignment` and `decisionSchema` fields forwarded to the
route. Field-level validation of files and schemas stays on the server so one rule set governs every
client.

Configuration is the same environment the MCP tools read: `CODE_ANALYZER_SERVER_URL`, optional
`CODE_ANALYZER_API_KEY` and `CODE_ANALYZER_API_PREFIX` (default `/api/v1`). Exit codes: `0` success;
`1` server or network refusal (the status, protocol code and message go to stderr); `2` usage or
configuration (malformed snapshot, missing required annotation flag, unsupported format, missing
server URL).

**Byte-identical distillation output.** `hitl feedback <taskId> --format regeneration` writes the
`text` field with no envelope and no added newline, so it can be piped directly into the next
revision step. `benchmarks/hitl-cli-golden.json` pins the request and sha256 of that text for the
two-annotation review and for the migrated revision 2; `scripts/hitl-cli-gate.mjs` drives the real
CLI against a real server and recomputes `benchmarks/hitl-cli.json` (`code-analyzer/hitl-cli/1`),
refusing a drifted or missing artifact.

## Task object

Fields: `id`, `kind` (`ask | signoff | egress | authorization | artifact-review | release`),
`title`, `status` (`open | answered | expired | cancelled`), `revision`, `subjectDigest`,
`binding`, `prompt`, `assignment` (`approvers`, `minApprovers`, `forbidSelf`), `decisionSchema`
(`allowed`, `reasonRequiredFor`, `annotationsRequiredFor`, `approvalVerdicts`), `requestedBy`,
`createdAt`, `expiresAt`, `approvals`, `answer`, `cancelReason`. Timestamps come from the caller
(`at`), never from a clock; answers are reproducible.

`answer()` validates in this order: envelope → replay by `answerId` + canonical payload digest →
closed → expiry → revision → verdict/reason/annotations schema → `by` → self-approval/assignment →
quorum → `onDecision` listener → commit. `onDecision` is the single commit point; inline
annotation validation runs there, so a refused answer stores nothing and emits no events.

## Inline annotations

Fields: `path` (must exist in the revision), `startLine` (default 1), `endLine` (default
`startLine`), `quote` (verbatim new-file text; derived from the selected lines when omitted),
`body` (non-empty), optional `suggestion`. `request-changes` requires at least one annotation;
`reject` requires `reason`. Stored annotations carry `id`, `reviewId`, `changeSetId`, `revision`,
`side`, `source`, `author`, `createdAt` and `status` (`open | carried | orphaned`). Decision log
records `{ answerId, verdict, by, at, annotations }` once.

## Cross-revision migration

`HitlReviewHook` uses the product's real `DiffParser` and `CommentPositioner`. Outcomes:

- `carried`: `{ annotationId, status, startLine, endLine, positionMethod: exact | heuristic |
fallback, positionConfidence }`
- `orphaned`: `{ annotationId, status, reason: 'file-removed' | 'quote-missing', startLine,
endLine, positionMethod?, positionConfidence? }`

Worked example: an annotation on `const total = compute(a, b);` at line 2 moves to line 5 after
inserting three lines above it and is `carried` with `positionMethod: 'heuristic'` and
`positionConfidence: 1.0` (verbatim single-line quote → identical tokens). Changing the quoted line
in the next revision yields `orphaned` with `reason: 'quote-missing'`; deleting the file yields
`orphaned` with `reason: 'file-removed'`.

`regenerationRequest(taskId)` filters `status === 'open'`, sorts by `(path, startLine, id)` and
produces byte-identical output on repeated calls (`instruction`, `annotations`, `text`).

## AG-UI shaped event stream

Open: `RUN_STARTED → STATE_SNAPSHOT → CUSTOM(on_interrupt)`; answer: `STATE_DELTA →
CUSTOM(on_answer) → RUN_FINISHED(result: verdict)`; cancel/expiry: `STATE_DELTA →
RUN_FINISHED(result: 'cancelled' | 'expired')`; quorum step: `STATE_DELTA(/approvals)`.
Event ids are dense per task; each SSE frame is `id`, `event`, `data`. The interrupt is a
`CUSTOM(on_interrupt)` event carrying the full task (its `id`, `decisionSchema` and `expiresAt`
line up with AG-UI Interrupts; there is no `resume[]` and `RUN_FINISHED` carries `result` rather
than `outcome`), so this is AG-UI shaped, not a conformance claim.

## Web review surface

`HitlReviewPanel` (HITL Review tab) provides the task list, file tree with annotation counts,
guided review, unified and side-by-side diff, line/range selection, annotation body + suggestion
composer, drafts and accepted annotations tagged by source, live external annotations over SSE,
**Send feedback** / **Approve** exits, and a deterministic OpenUI-style generative preview of the
task prompt and decision schema. Diff lines are native buttons with `aria-pressed` selection state,
and every panel control has a `:focus-visible` outline, so line selection and review work from the
keyboard as well as the pointer.

**The selected task is view state in the address bar** (R-380, §448). A bare `#/hitl-review` selects
the first task in the list and writes no parameter; picking a task reports it to the shell
(`onTaskSelect`), which writes `#/hitl-review?task=<id>` with `replaceState` so typing never grows Back
while a shared link reopens the same task; and a fresh document at a link naming a task (for example
`#/hitl-review?task=hitl-queued`) opens that task, marks its row active and titles the browser tab
`HITL Review · Code Analyzer`. A link naming an unknown task keeps its honest task error, and a bare
tab falling back to the first task keeps the bare hash rather than rewriting it on load.

## Tests

- `packages/server/src/__tests__/hitl-hub.test.ts` — hub contract, validation order, replay, quorum, cancel.
- `packages/server/src/__tests__/hitl-review.test.ts` — diff snapshots, annotation validation,
  transaction rollback, migration with real parser/positioner, regeneration determinism.
- `packages/server/src/__tests__/hitl-http.test.ts` — all routes over real HTTP/TCP, SSE replay,
  status mapping, external annotations.
- `packages/server/src/__tests__/hitl-policy.test.ts` — RBAC permission matrix, identity binding,
  principal resolution and default-principal fallback.
- `packages/server/src/__tests__/hitl-auth-http.test.ts` — authenticated server over real TCP:
  missing/unknown keys, least privilege, impersonation refusal, principal-bound quorum and cancel,
  CI annotations and authenticated SSE.
- `packages/server/src/__tests__/hitl-agent-http.test.ts` — task creation and regeneration over real
  TCP: principal-bound `requestedBy`, optional fields, revision migration, duplicate id, viewer
  refusal, every malformed body, deterministic regeneration and 404 for unknown/plain tasks.
- `packages/server/src/__tests__/auth-proxy.test.ts` — real HTTP proxy: static bundle, 400/403/404/405
  mapping, key injection, client-credential stripping, custom header, upstream failure and abort,
  443/80 default ports and SSE disconnect propagation.
- `packages/web/src/__tests__/hitl-review-panel.test.tsx`, `hitl-api.test.ts` — panel interactions and API client.
- `tests/e2e/a-reviewer-answers-an-inline-annotation-over-http.test.ts` — HTTP user stories.
- `tests/e2e/a-reviewer-acts-under-an-authenticated-hitl-policy.test.ts` — organisation story with
  per-principal keys: audit, CI annotation, impersonation refusal, assigned reviewer, quorum, cancel.
- `tests/e2e/a-reviewer-reviews-and-annotates-in-a-real-browser.test.ts` +
  `scripts/hitl-browser-gate.ts` — real Chromium review flow behind the authenticated proxy
  (desktop + phone, keyboard line selection, principal-bound answer/annotation, the selected task in
  the address bar and a deep link to it, 29 checks).
- `packages/mcp/src/__tests__/hitl-bridge.test.ts` — MCP bridge and `review_task_*` tools against a
  real HTTP fixture: key forwarding, custom prefix, protocol errors, non-object responses,
  unconfigured context and network failure.
- `tests/e2e/an-agent-opens-a-hitl-review-task-from-mcp-and-reads-the-regeneration-request.test.ts` —
  real server + real MCP registry: agent opens a task, annotates it, a human requests changes, the
  agent reads the byte-identical regeneration request, revision 2 migrates annotations and
  regenerates only from open ones, and viewer/missing-key creation is refused.
- `packages/cli/src/__tests__/hitl.test.ts` — snapshot parsing, all three formats and fallbacks,
  option validation, protocol and network failures, and the commander tree against a real HTTP
  fixture; `packages/cli/src/commands/hitl.ts` measures 100% on all four coverage dimensions.
- `tests/e2e/a-standalone-cli-distills-a-hitl-review-task-into-a-regeneration-request.test.ts` —
  the shipped CLI entry against a real server with RBAC principals: open, annotate, human
  `request-changes`, the golden regeneration bytes (repeated reads identical), revision 2 migration
  and open-only regeneration, plus refusal of an unconfigured server, a viewer, a malformed snapshot
  and an unsupported format.
- `scripts/hitl-cli-gate.mjs` + `benchmarks/hitl-cli-golden.json` + `benchmarks/hitl-cli.json` —
  the `$0` Runner gate reproducing the golden regeneration request byte-for-byte (rev 1 and rev 2),
  guarded by `tests/unit/scripts/the-hitl-cli-gate-recomputes-its-golden-regeneration.test.ts`.
