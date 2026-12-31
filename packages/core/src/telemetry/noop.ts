// @code-analyzer/core — No-op telemetry
//
// The default everywhere. Every method answers without allocating, and every span is the same frozen object,
// so a call site guarded by `telemetry.enabled` pays one boolean, and one that is not guarded still pays
// nothing observable.

import type {
  Telemetry,
  TelemetryAttributes,
  TelemetryDiagnostics,
  TelemetrySpan,
} from './types.js';

const EMPTY_ATTRIBUTES: TelemetryAttributes = Object.freeze({});

const ZERO_DIAGNOSTICS: TelemetryDiagnostics = Object.freeze({
  droppedAttributes: 0,
  truncatedValues: 0,
  droppedPoints: 0,
  sinkErrors: 0,
});

class NoopSpan implements TelemetrySpan {
  readonly traceId = '';
  readonly spanId = '';
  setAttribute(): void {
    /* no-op */
  }
  setAttributes(): void {
    /* no-op */
  }
  addEvent(): void {
    /* no-op */
  }
  recordError(): void {
    /* no-op */
  }
  setStatus(): void {
    /* no-op */
  }
  end(): void {
    /* no-op */
  }
}

/** Returned for every `startSpan` on the no-op telemetry; frozen so identity is comparable. */
export const NOOP_SPAN: TelemetrySpan = Object.freeze(new NoopSpan());

/** The disabled implementation. A single instance is shared by every defaulted option. */
export class NoopTelemetry implements Telemetry {
  readonly enabled = false;
  readonly attributes = EMPTY_ATTRIBUTES;
  readonly capturesContent = false;

  startSpan(): TelemetrySpan {
    return NOOP_SPAN;
  }
  counter(): void {
    /* no-op */
  }
  histogram(): void {
    /* no-op */
  }
  gauge(): void {
    /* no-op */
  }
  event(): void {
    /* no-op */
  }
  validation(): void {
    /* no-op */
  }
  child(): Telemetry {
    return this;
  }
  flush(): Promise<void> {
    return Promise.resolve();
  }
  diagnostics(): TelemetryDiagnostics {
    return ZERO_DIAGNOSTICS;
  }
}

/** The singleton every option defaults to. */
export const NOOP_TELEMETRY: Telemetry = new NoopTelemetry();
