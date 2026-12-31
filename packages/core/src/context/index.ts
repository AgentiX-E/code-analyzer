// @code-analyzer/core — host context and feedback ports
//
// The port types and their no-op defaults. Both are vendor-neutral: a host implements `ContextProvider` and
// `FeedbackSink` over whatever store it owns, and the product imports neither the store nor its SDK.

export type {
  ContextProvider,
  ContextRequest,
  ContextResult,
  ExperiencePort,
  FeedbackEvent,
  FeedbackKind,
  FeedbackSink,
} from './ports.js';
export {
  EMPTY_CONTEXT,
  NOOP_CONTEXT_PROVIDER,
  NOOP_EXPERIENCE,
  NOOP_FEEDBACK_SINK,
} from './noop.js';
