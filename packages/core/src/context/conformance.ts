// @code-analyzer/core — conformance checks for the two host ports
//
// **A host adapter is code outside this repository, so the port contract has to be checkable from outside too.**
// `checkContextProvider` and `checkFeedbackSink` exercise a candidate implementation with the rules the engine
// itself relies on — a stable name, an answer within the timeout, a block within the budget, ids that cite real
// text, and a sink that accepts every feedback kind quietly and twice for the same key — and return a report a
// host can print or assert on.
//
// **These are probes, not measurements.** Each check records a result rather than throwing: a failing adapter gets
// a report naming the rule that failed, so a host's own test suite can say which rule. Probe events use the
// `conformance:` prefix on task and idempotency ids so a real store can filter them out.

import type {
  ContextProvider,
  ContextRequest,
  ContextResult,
  FeedbackEvent,
  FeedbackKind,
  FeedbackSink,
} from './ports.js';

/** Prefix every conformance probe carries on its task, taskId and idempotency keys. */
export const CONFORMANCE_PROBE_PREFIX = 'conformance';

/** Default ceiling on one probe call, in milliseconds. */
export const DEFAULT_CONFORMANCE_TIMEOUT_MS = 2000;

/** The alphabet a provider name may use to survive the receipt's source sanitiser unchanged. */
const SAFE_PROVIDER_NAME = /^[A-Za-z0-9._:-]{1,64}$/u;

/** The probe task name; a store that logs tasks can ignore this one. */
const PROBE_TASK = `${CONFORMANCE_PROBE_PREFIX}.probe`;

/** One rule and its result. `detail` always says what was measured, pass or fail. */
export interface ConformanceCheck {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

/** The report of one port conformance run. `passed` is true only when every check passed. */
export interface ConformanceReport {
  readonly port: 'context' | 'feedback';
  readonly name: string;
  readonly checks: readonly ConformanceCheck[];
  readonly passed: boolean;
}

/** Options for both checks. */
export interface ConformanceOptions {
  /** Ceiling on each probe call, in milliseconds. Defaults to `DEFAULT_CONFORMANCE_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

const FEEDBACK_KINDS: readonly FeedbackKind[] = [
  'outcome',
  'rating',
  'edit',
  'preference',
  'clarification',
  'abstain',
];

function buildReport(
  port: ConformanceReport['port'],
  name: string,
  checks: readonly ConformanceCheck[],
): ConformanceReport {
  return { port, name, checks, passed: checks.every((check) => check.passed) };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Await a promise with a ceiling, turning a rejection or a timeout into a detail sentence. */
async function settle<T>(
  work: Promise<T>,
  timeoutMs: number,
): Promise<
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly detail: string }
> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${String(timeoutMs)} ms`)),
        timeoutMs,
      );
    });
    const value = await Promise.race([work, timeout]);
    return { ok: true, value };
  } catch (error) {
    return { ok: false, detail: messageOf(error) };
  } finally {
    clearTimeout(timer);
  }
}

function contextRequest(budgetChars: number): ContextRequest {
  return {
    task: PROBE_TASK,
    text: 'conformance probe',
    scope: { probe: 'true' },
    budgetChars,
  };
}

function isContextResult(value: unknown): value is ContextResult {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as { text?: unknown; ids?: unknown };
  return typeof candidate.text === 'string' && Array.isArray(candidate.ids);
}

/** The `text` field of an unknown result when it is a string, otherwise null. */
function textOf(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null;
  const text = (value as { text?: unknown }).text;
  return typeof text === 'string' ? text : null;
}

function feedbackProbe(kind: FeedbackKind, index: number): FeedbackEvent {
  const base = {
    idempotencyKey: `${CONFORMANCE_PROBE_PREFIX}:${kind}:${String(index)}`,
    taskId: `${CONFORMANCE_PROBE_PREFIX}:task`,
    task: PROBE_TASK,
    scope: { probe: 'true' },
    kind,
  };
  switch (kind) {
    case 'outcome':
      return { ...base, reasonCode: 'false-positive' };
    case 'rating':
      return { ...base, reasonCode: 'false-positive' };
    case 'edit':
      return { ...base, payload: { probe: true } };
    case 'preference':
      return { ...base, payload: { chosen: 'a', rejected: 'b' } };
    case 'clarification':
      return { ...base, payload: 'probe' };
    case 'abstain':
      return { ...base, reasonCode: 'no-signal' };
  }
}

/**
 * Check a `ContextProvider` against the rules the engine relies on.
 *
 * The checks: the name survives the receipt's source sanitiser; a request is answered within the timeout with a
 * string `text` and an array `ids`; neither a 64-character nor a zero budget is exceeded; every id is a non-empty
 * string; ids are only cited when text was returned; and the result's `provider` names the provider itself.
 */
export async function checkContextProvider(
  provider: ContextProvider,
  options: ConformanceOptions = {},
): Promise<ConformanceReport> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONFORMANCE_TIMEOUT_MS;
  const checks: ConformanceCheck[] = [];
  const name: unknown = provider.name;
  const named = typeof name === 'string' && SAFE_PROVIDER_NAME.test(name);
  checks.push({
    name: 'named',
    passed: named,
    detail: named
      ? `name ${JSON.stringify(name)} fits the receipt source alphabet`
      : `name ${JSON.stringify(name)} must be 1..64 characters of A-Z a-z 0-9 . _ : -`,
  });

  const signal = new AbortController().signal;
  const call = (budgetChars: number): Promise<unknown> =>
    Promise.resolve().then(() => provider.provide(contextRequest(budgetChars), signal));
  const wide = await settle(call(64), timeoutMs);
  const result = wide.ok ? wide.value : undefined;
  const answered = wide.ok && isContextResult(result);
  checks.push({
    name: 'answers-within-timeout',
    passed: answered,
    detail: wide.ok
      ? answered
        ? 'answered with a string text and an array ids'
        : 'result must be an object with a string text and an array ids'
      : wide.detail,
  });

  const narrow = await settle(call(0), timeoutMs);
  const wideText = wide.ok ? textOf(wide.value) : null;
  const narrowText = narrow.ok ? textOf(narrow.value) : null;
  const budgetRespected =
    wideText !== null && wideText.length <= 64 && narrowText !== null && narrowText.length === 0;
  checks.push({
    name: 'respects-budget',
    passed: budgetRespected,
    detail: budgetRespected
      ? '64-character and zero-character budgets were both respected'
      : 'text must be at most the requested budgetChars (checked at 64 and 0)',
  });

  const ids = answered ? result.ids : [];
  const idsAreStrings = answered && ids.every((id) => typeof id === 'string' && id.length > 0);
  checks.push({
    name: 'ids-are-non-empty-strings',
    passed: idsAreStrings,
    detail: idsAreStrings
      ? `${String(ids.length)} id(s), each a non-empty string`
      : 'every id must be a non-empty string',
  });

  const cites = ids.length === 0 || (wideText !== null && wideText.length > 0);
  checks.push({
    name: 'ids-cite-text',
    passed: answered && cites,
    detail:
      ids.length === 0
        ? 'no ids were cited'
        : cites
          ? 'cited ids come with non-empty text'
          : 'ids were cited but no text was returned',
  });

  const matches = answered && result.provider === name;
  checks.push({
    name: 'provider-matches-name',
    passed: matches,
    detail: matches
      ? 'result.provider equals the provider name'
      : 'result.provider must equal provider.name',
  });

  return buildReport('context', named ? String(name) : 'unnamed', checks);
}

/**
 * Check a `FeedbackSink` against the rules the engine relies on.
 *
 * The checks: the sink is named; it accepts a minimal event; it accepts every kind in the closed vocabulary; and a
 * second delivery of the same idempotency key resolves quietly (a sink keeps no read surface, so the check can
 * only observe that the redelivery was accepted without error). Use a throwaway store or filter `conformance:` ids.
 */
export async function checkFeedbackSink(
  sink: FeedbackSink,
  options: ConformanceOptions = {},
): Promise<ConformanceReport> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONFORMANCE_TIMEOUT_MS;
  const checks: ConformanceCheck[] = [];
  const name: unknown = sink.name;
  const named = typeof name === 'string' && name.length > 0;
  checks.push({
    name: 'named',
    passed: named,
    detail: named ? `name ${JSON.stringify(name)}` : 'name must be a non-empty string',
  });

  const record = (event: FeedbackEvent): Promise<void> =>
    Promise.resolve().then(() => sink.record(event));
  // A key of its own, distinct from the per-kind probes below, so a sink that rejects duplicates is not tripped
  // by the probe ordering itself.
  const minimal = await settle(record(feedbackProbe('outcome', 1000)), timeoutMs);
  checks.push({
    name: 'accepts-minimal-event',
    passed: minimal.ok,
    detail: minimal.ok ? 'the probe event resolved' : minimal.detail,
  });

  let failingKind: string | null = null;
  let failureDetail = '';
  for (const [index, kind] of FEEDBACK_KINDS.entries()) {
    const result = await settle(record(feedbackProbe(kind, index)), timeoutMs);
    if (!result.ok) {
      failingKind = kind;
      failureDetail = result.detail;
      break;
    }
  }
  checks.push({
    name: 'accepts-every-kind',
    passed: failingKind === null,
    detail:
      failingKind === null
        ? `all ${String(FEEDBACK_KINDS.length)} kinds resolved`
        : `kind ${failingKind} failed: ${failureDetail}`,
  });

  const redelivered = feedbackProbe('rating', 99);
  const first = await settle(record(redelivered), timeoutMs);
  const second = first.ok ? await settle(record(redelivered), timeoutMs) : first;
  checks.push({
    name: 'idempotent-redelivery',
    passed: second.ok,
    detail: second.ok
      ? 'a repeated idempotency key resolved without error'
      : `a repeated idempotency key failed: ${second.detail}`,
  });

  return buildReport('feedback', named ? String(name) : 'unnamed', checks);
}
