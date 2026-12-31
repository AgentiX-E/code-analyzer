// @code-analyzer/core — no-op context and feedback ports
//
// The default answers a host gets before it wires a real provider: an empty context block, no ids, and a sink
// whose `record` resolves without keeping anything. Frozen so a caller cannot mutate the shared constants.

import type { ContextProvider, ContextResult, ExperiencePort, FeedbackSink } from './ports.js';

/** The answer of a provider that has nothing to inject: empty text, no ids, provider `none`. */
export const EMPTY_CONTEXT: ContextResult = Object.freeze({
  text: '',
  ids: Object.freeze([]),
  provider: 'none',
});

/** A context provider that never injects anything. */
export const NOOP_CONTEXT_PROVIDER: ContextProvider = Object.freeze({
  name: 'none',
  async provide(): Promise<ContextResult> {
    return EMPTY_CONTEXT;
  },
});

/** A feedback sink that accepts every event and keeps none of them. */
export const NOOP_FEEDBACK_SINK: FeedbackSink = Object.freeze({
  name: 'none',
  async record(): Promise<void> {
    // Deliberately empty: the no-op sink is the default when a host has no feedback channel.
  },
});

/** Both ports in one object, for a host that wants the shape populated and no behaviour. */
export const NOOP_EXPERIENCE: ExperiencePort = Object.freeze({
  context: NOOP_CONTEXT_PROVIDER,
  feedback: NOOP_FEEDBACK_SINK,
});
