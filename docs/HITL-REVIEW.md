# HITL Review API

Human-in-the-loop review over generated change sets: durable tasks, inline annotations anchored by
quoted text, cross-revision migration, a deterministic regeneration request and an AG-UI shaped
event stream. Routes are mounted under `${config.apiPrefix}/hitl` (default `/api/v1/hitl`) by
`createServer`; see `packages/server/src/hitl/` and `packages/server/src/routes/hitl.ts`.

## Routes

| Method | Path                               | Result                                                                                                                   |
| ------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/hitl/tasks`                      | `{ tasks }`; optional `status` / `kind` filters                                                                          |
| `GET`  | `/hitl/tasks/{taskId}`             | `{ task }`; unknown task 404                                                                                             |
| `GET`  | `/hitl/tasks/{taskId}/events`      | SSE stream; `Last-Event-ID` header or `lastEventId` query replays later events; closed tasks end the stream after replay |
| `POST` | `/hitl/tasks/{taskId}/answers`     | first commit 201; identical replay 200 (`duplicate: true`); different payload for the same `answerId` 409                |
| `POST` | `/hitl/tasks/{taskId}/cancel`      | `{ task }`                                                                                                               |
| `GET`  | `/hitl/tasks/{taskId}/review`      | `{ review }` revision snapshot (files with diffs, parsed ranges, annotations, decision log)                              |
| `POST` | `/hitl/tasks/{taskId}/annotations` | external annotation (linter/CI/agent), 201, streams `CUSTOM(on_annotation)`                                              |

Error codes: `E_HITL_TASK_UNKNOWN` 404; `E_HITL_ANSWER_INVALID` 400; `E_HITL_CLOSED`,
`E_HITL_REVISION_CONFLICT`, `E_HITL_ANSWER_CONFLICT` 409; `E_HITL_SELF_APPROVAL`,
`E_HITL_NOT_ASSIGNED` 403; `E_HITL_EXPIRED` 410; `E_HITL_INTERNAL` 500. An expired answer moves the
task to `expired` and emits `STATE_DELTA` + `RUN_FINISHED(result: 'expired')` before the 410.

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
task prompt and decision schema.

## Tests

- `packages/server/src/__tests__/hitl-hub.test.ts` — hub contract, validation order, replay, quorum, cancel.
- `packages/server/src/__tests__/hitl-review.test.ts` — diff snapshots, annotation validation,
  transaction rollback, migration with real parser/positioner, regeneration determinism.
- `packages/server/src/__tests__/hitl-http.test.ts` — all routes over real HTTP/TCP, SSE replay,
  status mapping, external annotations.
- `packages/web/src/__tests__/hitl-review-panel.test.tsx`, `hitl-api.test.ts` — panel interactions and API client.
- `tests/e2e/a-reviewer-answers-an-inline-annotation-over-http.test.ts` — HTTP user stories.
- `tests/e2e/a-reviewer-reviews-and-annotates-in-a-real-browser.test.ts` +
  `scripts/hitl-browser-gate.ts` — real Chromium review flow (desktop + phone).
