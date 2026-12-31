# Host experience store — the microglia reference adapter

`@code-analyzer/core` defines two vendor-neutral ports a host can implement to give review and ask optional
reference context and to record human or downstream feedback:

- `ContextProvider` — read side; `resolveHostContext` calls it with a timeout and clips the answer to a character
  budget.
- `FeedbackSink` — write side; the engine **never** calls it on its own, and never invents feedback from its output.

This guide is the **host-side reference**: how a host whose store is [`@agentix-e/microglia`](https://github.com/AgentiX-E/microglia)
implements both ports, how to check the implementation with the conformance suite shipped in
`@code-analyzer/core`, and the pre-registration a pilot must file before anyone reads a number from it.

> **Nothing here is a dependency of this repository.** `code-analyzer` imports neither microglia nor its SDK, and
> no publish unit lists it (`pnpm gate:telemetry-deps` enforces both). The adapter lives in the host's workspace,
> which depends on both projects; this document and the two port interfaces are the whole contract.

## 1. What the engine relies on (and what the conformance suite checks)

| Port              | Rule the engine relies on                                                                                            | Check name                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `ContextProvider` | `name` is 1–64 characters of `A-Z a-z 0-9 . _ : -` so it survives the receipt's source sanitiser                     | `named`                     |
| `ContextProvider` | `provide()` answers within the timeout with `{ text: string, ids: string[] }`                                        | `answers-within-timeout`    |
| `ContextProvider` | `text.length <= budgetChars`, checked at 64 and at 0                                                                 | `respects-budget`           |
| `ContextProvider` | every id is a non-empty string                                                                                       | `ids-are-non-empty-strings` |
| `ContextProvider` | ids are only cited when non-empty text was returned                                                                  | `ids-cite-text`             |
| `ContextProvider` | `result.provider` equals `provider.name`                                                                             | `provider-matches-name`     |
| `FeedbackSink`    | `name` is a non-empty string                                                                                         | `named`                     |
| `FeedbackSink`    | a minimal event resolves                                                                                             | `accepts-minimal-event`     |
| `FeedbackSink`    | every kind in the closed vocabulary (`outcome`, `rating`, `edit`, `preference`, `clarification`, `abstain`) resolves | `accepts-every-kind`        |
| `FeedbackSink`    | a second delivery of the same `idempotencyKey` resolves quietly                                                      | `idempotent-redelivery`     |

Every probe carries the `conformance:` prefix on its task, task id and idempotency keys
(`CONFORMANCE_PROBE_PREFIX`), so a host running the suite against a real store can either use a throwaway store
or filter those keys out. The checks are exported from `@code-analyzer/core`:

```ts
import { checkContextProvider, checkFeedbackSink } from '@code-analyzer/core';

const contextReport = await checkContextProvider(adapter.context);
const feedbackReport = await checkFeedbackSink(adapter.feedback);
// both are { port, name, checks: { name, passed, detail }[], passed }
```

With a failing adapter the report names the rule that failed (`detail` says what was measured), so a host's own
test suite can assert per check rather than on a boolean.

## 2. The adapter (reference implementation)

Run this in the **host** workspace. It imports microglia (the store) and the port **types** from
`@code-analyzer/core`; code-analyzer imports neither.

```ts
// host/microglia-adapter.ts
import { openMicroglia } from '@agentix-e/microglia';
import { EmbeddedMemory } from '@agentix-e/microglia/memory';
import { JsonlJournal } from '@agentix-e/microglia/memory/node';
import type { Microglia } from '@agentix-e/microglia';
import type { RunHandle, TaskHandle } from '@agentix-e/microglia';
import type { FeedbackOptions } from '@agentix-e/microglia';
import type { Json } from '@agentix-e/microglia';
import type {
  ContextProvider,
  ContextRequest,
  ContextResult,
  FeedbackEvent,
  FeedbackSink,
} from '@code-analyzer/core';

const ADAPTER_NAME = 'microglia';
const MAX_NAME = 120;
const MAX_ID = 128;
const ACTOR_TYPES = ['user', 'system', 'evaluator', 'verifier'] as const;
type ActorType = (typeof ACTOR_TYPES)[number];

export interface MicrogliaAdapterOptions {
  readonly app: string;
  readonly namespace: string;
  readonly dir: string;
  readonly corroborationFloor?: number;
}

export interface MicrogliaAdapter {
  readonly mg: Microglia;
  readonly context: ContextProvider;
  readonly feedback: FeedbackSink;
  /** Register the generation output of one attempt so an `edit` event diffs against it. */
  observeOutput(taskId: string, attempt: number, output: Json): void;
  distill: () => Promise<unknown>;
  close: () => Promise<void>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const objectOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const nameOr = (value: unknown, fallback: string): string => {
  const trimmed = text(value);
  return (trimmed.length > 0 ? trimmed : fallback).slice(0, MAX_NAME);
};

/** code-analyzer scope keys -> microglia KnowledgeScope fields; the adapter owns this mapping. */
function scopeOf(scope: Readonly<Record<string, string>>): Record<string, string> {
  const mapped: Record<string, string> = {};
  const domain = text(scope.domain) || text(scope.repository);
  if (domain.length > 0) mapped.domain = domain;
  const field = text(scope.field) || text(scope.language);
  if (field.length > 0) mapped.field = field;
  const intent = text(scope.intent) || text(scope.lens);
  if (intent.length > 0) mapped.intent = intent;
  const digest = text(scope.schemaDigest);
  if (digest.length > 0) mapped.schemaDigest = digest;
  const reason = text(scope.reasonCode);
  if (reason.length > 0) mapped.reasonCode = reason;
  return mapped;
}

function actorOf(actor: FeedbackEvent['actor']): FeedbackOptions['actor'] {
  if (actor === undefined) return undefined;
  const type = actor.type as ActorType;
  if (!ACTOR_TYPES.includes(type)) return undefined;
  const idHash = text(actor.idHash);
  return idHash.length > 0 ? { type, idHash } : { type };
}

export async function createMicrogliaAdapter(
  options: MicrogliaAdapterOptions,
): Promise<MicrogliaAdapter> {
  const store = await EmbeddedMemory.open(new JsonlJournal({ dir: options.dir }));
  const mg = await openMicroglia({
    app: options.app,
    namespace: options.namespace,
    store,
    ...(options.corroborationFloor === undefined
      ? {}
      : { corroborationFloor: options.corroborationFloor }),
  });

  // Adapter bookkeeping only; microglia's store is the durable record.
  const tasks = new Map<string, TaskHandle>();
  const runs = new Map<string, RunHandle>();
  const outputs = new Map<string, Json>();
  const seen = new Set<string>();

  const runKey = (taskId: string, attempt: number): string => `${taskId}#${String(attempt)}`;

  const context: ContextProvider = {
    name: ADAPTER_NAME,
    async provide(request: ContextRequest, signal?: AbortSignal): Promise<ContextResult> {
      const raw = request.budgetChars;
      const budgetChars = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
      if (signal?.aborted === true) {
        return { text: '', ids: [], decision: 'aborted', provider: ADAPTER_NAME };
      }
      const scope = scopeOf(request.scope);
      const pack = await mg.recall({
        task: nameOr(request.task, 'host.task'),
        text: request.text,
        ...(Object.keys(scope).length === 0 ? {} : { scope }),
        budget: budgetChars,
      });
      return {
        text: pack.rendered.slice(0, budgetChars),
        ids: pack.ids,
        decision: pack.suppressed ?? (pack.ids.length === 0 ? 'empty' : 'served'),
        provider: ADAPTER_NAME,
      };
    },
  };

  const runFor = async (event: FeedbackEvent): Promise<RunHandle> => {
    const taskId = nameOr(event.taskId, 'task');
    const taskType = nameOr(event.task, 'host.task');
    const hostAttempt =
      event.attempt !== undefined && Number.isInteger(event.attempt) && event.attempt >= 1
        ? event.attempt
        : 1;
    const key = runKey(taskId, hostAttempt);
    const existing = runs.get(key);
    if (existing !== undefined) return existing;
    let task = tasks.get(taskId);
    if (task === undefined) {
      task = mg.openTask({ taskId, taskType });
      tasks.set(taskId, task);
    }
    // microglia numbers attempts 1..n on the task, in order; the host's attempt is metadata.
    const run = task.begin({
      attempt: task.attemptCount + 1,
      input: { task: taskType, scope: { ...event.scope } },
      metadata: { hostAttempt },
    });
    // microglia requires complete() before any feedback: a correction must cite an output.
    await run.complete(outputs.get(key) ?? {});
    runs.set(key, run);
    return run;
  };

  const optionsOf = (event: FeedbackEvent): FeedbackOptions => {
    const actor = actorOf(event.actor);
    return {
      ...(event.trustCeiling === undefined ? {} : { trustCeiling: event.trustCeiling }),
      ...(actor === undefined ? {} : { actor }),
    };
  };

  const record = async (event: FeedbackEvent): Promise<void> => {
    if (seen.has(event.idempotencyKey)) return;
    const run = await runFor(event);
    const apply = optionsOf(event);
    const payload = objectOf(event.payload);
    const reason = text(event.reasonCode);
    switch (event.kind) {
      case 'outcome': {
        const ok = reason.length === 0;
        await run.outcome(ok, ok ? undefined : reason, undefined, apply);
        break;
      }
      case 'rating': {
        const value =
          payload['value'] === 'up' || payload['value'] === 'down'
            ? payload['value']
            : reason.length === 0
              ? 'up'
              : 'down';
        const comment = text(payload['comment']);
        await run.rate(value, reason.length === 0 ? [] : [reason], {
          ...apply,
          ...(comment.length === 0 ? {} : { comment: comment.slice(0, 500) }),
        });
        break;
      }
      case 'edit': {
        if (event.payload === undefined) {
          throw new Error('an edit feedback event needs the corrected object in payload');
        }
        await run.edit(event.payload as Json, {
          ...apply,
          ...(reason.length === 0 ? {} : { note: reason }),
        });
        break;
      }
      case 'preference': {
        const chosen = text(payload['chosenRunId']) || text(payload['chosen']);
        const rejected = text(payload['rejectedRunId']) || text(payload['rejected']);
        if (chosen.length === 0 || rejected.length === 0) {
          throw new Error('a preference feedback event needs chosen and rejected run references');
        }
        const criterion = text(payload['criterion']) || reason;
        await run.feedback(
          {
            type: 'preference',
            chosenRunId: chosen.slice(0, MAX_ID),
            rejectedRunId: rejected.slice(0, MAX_ID),
            ...(criterion.length === 0 ? {} : { criterion: criterion.slice(0, 120) }),
          },
          apply,
        );
        break;
      }
      case 'clarification': {
        const standalone = typeof event.payload === 'string' ? event.payload.trim() : '';
        const answer = standalone || text(payload['answer']) || reason;
        if (answer.length === 0) {
          throw new Error(
            'a clarification feedback event needs an answer in payload or reasonCode',
          );
        }
        const question = text(payload['question']) || nameOr(event.task, 'task');
        await run.clarify(question.slice(0, 300), answer.slice(0, 1000), apply);
        break;
      }
      case 'abstain': {
        await run.abstain((reason.length === 0 ? 'unspecified' : reason).slice(0, 200), apply);
        break;
      }
      default: {
        const unknown: never = event.kind;
        throw new Error(`unknown feedback kind: ${String(unknown)}`);
      }
    }
    seen.add(event.idempotencyKey);
  };

  return {
    mg,
    context,
    feedback: { name: ADAPTER_NAME, record },
    observeOutput(taskId: string, attempt: number, output: Json): void {
      outputs.set(runKey(nameOr(taskId, 'task'), attempt), output);
    },
    distill: () => mg.distill(),
    close: async (): Promise<void> => {
      await mg.close();
    },
  };
}
```

### 2.1 Payload conventions the adapter defines

The port types leave `payload` opaque; the adapter fixes one convention per kind:

| Kind            | `reasonCode`                                              | `payload`                                                                        | microglia call                                                                 |
| --------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `outcome`       | present ⇒ `ok = false` and the code; absent ⇒ `ok = true` | —                                                                                | `run.outcome(ok, code?)`                                                       |
| `rating`        | the reason list; absent ⇒ `'up'`                          | `{ value?: 'up' \| 'down', comment?: string }`                                   | `run.rate(value, reasons, { comment? })`                                       |
| `edit`          | optional `note`                                           | the corrected object (required)                                                  | `run.edit(after, { note? })`                                                   |
| `preference`    | optional `criterion`                                      | `{ chosen, rejected }` or `{ chosenRunId, rejectedRunId }` (distinct, non-empty) | `run.feedback({ type: 'preference', chosenRunId, rejectedRunId, criterion? })` |
| `clarification` | fallback answer text                                      | `{ question?, answer }` or a string answer                                       | `run.clarify(question, answer)`                                                |
| `abstain`       | the reason; absent ⇒ `'unspecified'`                      | —                                                                                | `run.abstain(reason)`                                                          |

`edit` diffs against the run's output. Call `observeOutput(taskId, attempt, output)` with what the generation
actually produced before the host sends the correction; without it the adapter completes the run with `{}` and a
non-empty correct object still records an edit, but the distance is measured against an empty object.

### 2.2 Scope mapping

code-analyzer's scope keys are low-cardinality host dimensions (`repository`, `language`, `lens`, `rule`, …);
microglia's `KnowledgeScope` is `{ task, domain, schemaDigest, intent, field, reasonCode }`. The adapter maps:

| code-analyzer key          | microglia field |
| -------------------------- | --------------- |
| `repository` (or `domain`) | `domain`        |
| `language` (or `field`)    | `field`         |
| `lens` (or `intent`)       | `intent`        |
| `schemaDigest`             | `schemaDigest`  |
| `reasonCode`               | `reasonCode`    |

Keys with no microglia counterpart (`rule`, the conformance probe's `probe`) are dropped on the read side; the
host that wants them to distinguish rules must fold them into `intent` or `reasonCode` at record time. Scope
matching inside microglia is asymmetric: an absent stored field matches any query value, a present one that
disagrees rejects.

## 3. Host rules → adapter obligations

Each row is a real tripwire in microglia's own tests or host contract; the adapter encodes it, and a host that
replaces the adapter must encode it too.

| Microglia rule                                                                                                  | Adapter obligation in code-analyzer terms                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `taskId` is the corroboration identity                                                                          | one task id per trace/run — e.g. `review:<repo>#<pr>` or `qa:<question-hash>` — stable across passes, distinct per PR or question. Not the repository, not the user's session                                                                                                            |
| `complete()` before feedback                                                                                    | the adapter completes the run before any `outcome` / `rate` / `edit`; a correction must cite an output                                                                                                                                                                                   |
| attempts are `1..n` in order per task                                                                           | the adapter numbers microglia attempts sequentially from `TaskHandle.attemptCount` and records the host's `attempt` in run metadata; a gap or reuse is rejected by microglia                                                                                                             |
| activation thresholds: 8 distinct tasks (outcome code), 17 (reasoned down-rating), 2 (clarification/abstention) | do not expect a rule to fire before the scope has seen that many **distinct tasks** (a task is one PR/question, not one event). A 50-PR pilot split in half cannot demonstrate an outcome-code rule; design scope families with enough tasks or rely on clarification/abstention signals |
| scope matching is asymmetric                                                                                    | keep a small fixed scope vocabulary and map free-text reasons into one closed `reasonCode` set at record time                                                                                                                                                                            |
| recall **after** a failure, before the repair turn (injecting before the first answer measured −3.7 pp)         | do not inject a pack into the first pass of an unseen scope; prefer second-pass/repair or repeated-scope flows                                                                                                                                                                           |
| no timers, no sockets, no model unless configured                                                               | call `distill()` / `curate()` from the host's scheduler, never inside a request path; `close()` on shutdown; the default rule interpreter needs no model (¥0)                                                                                                                            |
| store is host-owned data; erasure is supported                                                                  | keep the JSONL/SQLite store with the host, wire `mg.forget()` to the host's deletion path, never ship code to an external service from the adapter unless the host configured an LLM interpreter                                                                                         |
| idempotency is the host's                                                                                       | microglia has no idempotency-key field; the reference adapter deduplicates in memory and a production host persists `idempotencyKey` with its own review record so a restart re-delivery is still a no-op                                                                                |
| worker/tenant boundary                                                                                          | one `namespace` per tenant; microglia never crosses it; never share a store across tenants                                                                                                                                                                                               |

## 4. Verification against real microglia (host workspace, not this repository's CI)

The W5 acceptance is that the conformance suite passes against an in-memory fake **in this repository's tests**
(`packages/core/src/context/__tests__/conformance.test.ts`, 17 cases, 100 % coverage) and that the adapter is
exercised against **real microglia in a host workspace**. The host run below used
`@agentix-e/microglia@1.0.0` at `edf3438513a302a6574a01239b015a33e7a60d8b`, JSONL journal, `corroborationFloor: 0.5`:

| Step                                                                       | Result                                                                                                                                                                     |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkContextProvider(adapter.context)`, fresh store                       | **passed** — 6/6 checks (`named`, `answers-within-timeout`, `respects-budget`, `ids-are-non-empty-strings`, `ids-cite-text`, `provider-matches-name`)                      |
| `checkFeedbackSink(adapter.feedback)`, fresh store                         | **passed** — 4/4 checks (`named`, `accepts-minimal-event`, `accepts-every-kind` = all 6 kinds, `idempotent-redelivery`); store after the run: 8 events, 1 run, 0 knowledge |
| 3 `clarification` events on 3 distinct tasks in one scope → `mg.distill()` | 3 events, 3 candidates, **1 created**, 2 merged, 0 quarantined; stats: 3 events, 3 runs, 1 knowledge, 1 active                                                             |
| `context.provide(...)`, budget 1200                                        | **served** — 1 id, 431 characters of rendered pack                                                                                                                         |
| `context.provide(...)`, budget 80                                          | **empty** — `text` is `''`, no id cited (the wrapper does not fit, so no truncated block is returned)                                                                      |
| `checkContextProvider(adapter.context)` on the populated store             | **passed** — 6/6; real knowledge does not break the budget or timeout rules                                                                                                |

A host reproduces this in its own workspace with `tsx` (or any TypeScript runner) by importing
`checkContextProvider` / `checkFeedbackSink` from `@code-analyzer/core` and the adapter above. The repository's own
`gate:telemetry-deps` gate keeps the dependency direction one-way: no `microglia` in any manifest and no import in
any source file.

## 5. Pre-registered pilot template (W9)

Reviewer feedback is noisy (dismissal trust 0.45–0.60) and microglia has no shipped-effect evidence yet, so a pilot
is the **only** path by which the loop may become a default. Fill this in and commit it to the host repository
before collecting data; change nothing after unblinding.

| Field                                    | Pre-registered value                                                                                                                                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Feedback source**                      | real reviewer actions in the host deployment (GitHub thread reactions, dismissals, edits, HITL answers) correlated to the review run's `taskId`; never derived from benchmark goldens                                                                             |
| **Scope families**                       | fixed before collection: `{ repository, language, lens, rule }`, mapped to microglia `{ domain, field, intent, reasonCode }` by the adapter                                                                                                                       |
| **Closed `reasonCode` vocabulary**       | `false-positive`, `wrong-line`, `out-of-scope`, `duplicate`, `already-fixed`, `style-preference`, `severity-too-high`, `severity-too-low`                                                                                                                         |
| **Stop rule**                            | no readout until the target scope family has **≥ 40 distinct tasks** with feedback (above the 17-task reasoned-rating threshold; 40 gives a usable interval for a 5 pp effect). If 40 is not reached in six weeks, file "insufficient tasks", not a null          |
| **Primary endpoint**                     | held-out review quality on the host's own accepted-comment criterion: precision at a fixed emitted budget and recall, pack **off vs on**, same LLM, same prompts, paired per PR; exact McNemar for counts, paired bootstrap for means; report the paired interval |
| **Secondary readings**                   | token-cost delta and latency delta of the review call; `experience.context.calls{provider,outcome}` and `experience.context.bytes` from the telemetry port                                                                                                        |
| **Guardrails (any one stops promotion)** | precision worse than control; any prompt injection or scope leakage in a sampled audit (a pack from another tenant/repository); store-path failure rate > 0.1 %; `experience.context` failure rate > 1 %                                                          |
| **Promotion rule**                       | pre-register the minimum effect before unblinding (suggested ≥ +2.0 pp precision or F1 on the host metric, paired p < 0.05 and lower interval bound > 0); only then may a benchmark arm run with the feature as a distinct recorded treatment                     |
| **No benchmark movement**                | no score already on record (`AACR F1 0.4081` against same-LLM competitor `0.2144`; `Martian all-173 F1 0.4058` / `Core-158 0.4061` against `0.2591`) may move as a side effect                                                                                    |
| **Cost**                                 | rule interpreter ¥0; optional LLM distillation bounded by the host's own ceiling and outside the code-analyzer budget; code-analyzer side ¥0                                                                                                                      |

## 6. Privacy, security and operations

- **No egress by default.** The adapter runs in-process with a local JSONL/SQLite store; code-analyzer opens no
  microglia socket or route. A host that runs microglia's HTTP server calls it from its own adapter.
- **Data minimisation.** Feedback payloads carry findings and summaries, not whole files; `ContextRequest.text` is
  bounded; the receipt records counts, provider, ids, decision, bytes and a SHA-256 — never the text; telemetry
  content capture is off by default.
- **Tenanting.** One namespace per tenant; the two ports are per request and the adapter never shares a store
  across tenants.
- **Prompt injection.** The injected block is delimited and labelled `<host_context source="…" trust="untrusted">`;
  the provider's own text cannot close it; the prompt instructs the model to ignore it when irrelevant and never to
  report a finding solely because of it.
- **Failure isolation.** Both ports are fail-open at the engine boundary: a hung provider is bounded by
  `contextTimeoutMs` (default 2000 ms) and becomes `timeout`/`empty`; a failing sink is the host's error surface,
  not a review error.
- **Erasure.** The host calls `mg.forget(...)` beside its own deletion; the seam stores nothing of its own.
- **Version pinned for the pilot.** microglia is not on npm at the inspected commit; the host links a workspace or
  tarball, which is invisible to `gate:telemetry-deps` because code-analyzer references neither.
