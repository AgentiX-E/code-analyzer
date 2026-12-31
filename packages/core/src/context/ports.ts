// @code-analyzer/core — host context and feedback ports
//
// Two vendor-neutral ports a host implements to feed review/ask optional, untrusted reference context and to
// record human or downstream signal. Names carry no vendor: a host with a memory store, a wiki, or nothing at
// all implements the same two interfaces, and the engine depends on these types only.
//
// **Nothing here is called by default.** With no `ExperiencePort` supplied the product behaves exactly as it
// did before these types existed; the engine never invents feedback from its own output.

/** One request for reference context, phrased in the host's own vocabulary. */
export interface ContextRequest {
  /** The task in the host's vocabulary, e.g. `review.pull_request`, `review.file`, `qa.ask`. */
  task: string;
  /** A bounded text query (question, pull-request title + paths, etc.); never the whole diff by default. */
  text: string;
  /** Low-cardinality scope keys understood by the provider, e.g. `{ repository, language, lens }`. */
  scope: Readonly<Record<string, string>>;
  /** Hard character budget the returned text must not exceed. */
  budgetChars: number;
  traceId?: string;
}

/** What a provider returns: an already-rendered block of untrusted data, plus provenance. */
export interface ContextResult {
  /** The rendered data block. Empty string means "nothing to inject". */
  text: string;
  /** Provider-side ids of the items used, for provenance and later feedback. */
  ids: readonly string[];
  /** The provider's own decision label when it has one (`served` / `withheld` / `empty`). */
  decision?: string;
  /** Stable provider name, recorded in artifacts and never interpreted by code-analyzer. */
  provider: string;
}

/** A source of optional reference context (a memory store, a knowledge base, nothing). */
export interface ContextProvider {
  /** Stable provider name for telemetry and artifact provenance. */
  readonly name: string;
  provide(request: ContextRequest, signal?: AbortSignal): Promise<ContextResult>;
}

/** The closed vocabulary of signals a host may record. */
export type FeedbackKind =
  'outcome' | 'rating' | 'edit' | 'preference' | 'clarification' | 'abstain';

/** One feedback observation. A second delivery of the same `idempotencyKey` must be a no-op for the sink. */
export interface FeedbackEvent {
  /** Idempotency key. */
  idempotencyKey: string;
  /** One id per trace/task; stable across its attempts, distinct across tasks. */
  taskId: string;
  /** Task type in the host's vocabulary. */
  task: string;
  attempt?: number;
  scope: Readonly<Record<string, string>>;
  kind: FeedbackKind;
  /** Closed-vocabulary reason code the host adapter maps its own reason onto. */
  reasonCode?: string;
  /** Provider ids the task cited, when the result came from a `ContextProvider`. */
  knowledgeIds?: readonly string[];
  /** Structured payload (for an edit, the corrected object). Size-capped by the sink. */
  payload?: unknown;
  /** The host's ceiling on how much this observation may count (0–1), when the channel is weak. */
  trustCeiling?: number;
  /** Hashed actor identity, when the host tracks one. */
  actor?: { type: string; idHash: string };
}

/** A destination for host feedback. Never called by the engine on its own. */
export interface FeedbackSink {
  readonly name: string;
  record(event: FeedbackEvent): Promise<void>;
}

/** The pair a host supplies as one optional option. Either side may be absent. */
export interface ExperiencePort {
  readonly context?: ContextProvider;
  readonly feedback?: FeedbackSink;
}
