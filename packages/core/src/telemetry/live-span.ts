// @code-analyzer/core — LiveSpan
//
// The in-memory span used by `RecordingTelemetry` and by `createTelemetry`'s sink backend. The port layer
// validates every attribute before it reaches this class; this class only stores what happened and reports
// a frozen snapshot once when `end()` is called.

import { describeError } from './attributes.js';

import type {
  RecordedSpan,
  RecordedSpanEvent,
  SpanKind,
  TelemetryAttributeValue,
  TelemetryAttributes,
  TelemetrySpan,
} from './types.js';

const EMPTY_ATTRIBUTES: TelemetryAttributes = Object.freeze({});

/** Everything a span needs at creation. */
export interface LiveSpanInit {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly kind: SpanKind;
  readonly attributes: TelemetryAttributes;
}

/** A span that exists as data until it ends, then calls `onEnd` exactly once. */
export class LiveSpan implements TelemetrySpan {
  readonly traceId: string;
  readonly spanId: string;
  private readonly name: string;
  private readonly parentSpanId?: string;
  private readonly kind: SpanKind;
  private readonly attributes: Record<string, TelemetryAttributeValue>;
  private readonly events: RecordedSpanEvent[] = [];
  private readonly errors: string[] = [];
  private status: 'ok' | 'error' | undefined;
  private statusMessage: string | undefined;
  private readonly startTime: number;
  private ended = false;

  constructor(
    init: LiveSpanInit,
    private readonly onEnd: (span: RecordedSpan) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.name = init.name;
    this.traceId = init.traceId;
    this.spanId = init.spanId;
    this.parentSpanId = init.parentSpanId;
    this.kind = init.kind;
    this.attributes = { ...init.attributes };
    this.startTime = this.now();
  }

  setAttribute(key: string, value: TelemetryAttributeValue): void {
    if (this.ended) return;
    this.attributes[key] = value;
  }

  setAttributes(attributes: TelemetryAttributes): void {
    if (this.ended) return;
    for (const [key, value] of Object.entries(attributes)) this.attributes[key] = value;
  }

  addEvent(name: string, attributes?: TelemetryAttributes): void {
    if (this.ended) return;
    this.events.push(
      Object.freeze({ name, attributes: attributes ?? EMPTY_ATTRIBUTES, time: this.now() }),
    );
  }

  recordError(error: unknown): void {
    if (this.ended) return;
    this.errors.push(describeError(error));
  }

  setStatus(status: 'ok' | 'error', message?: string): void {
    if (this.ended) return;
    this.status = status;
    this.statusMessage = message;
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    const endTime = this.now();
    const snapshot: RecordedSpan = {
      name: this.name,
      traceId: this.traceId,
      spanId: this.spanId,
      ...(this.parentSpanId !== undefined ? { parentSpanId: this.parentSpanId } : {}),
      kind: this.kind,
      attributes: Object.freeze({ ...this.attributes }),
      events: Object.freeze([...this.events]),
      errors: Object.freeze([...this.errors]),
      ...(this.status !== undefined ? { status: this.status } : {}),
      ...(this.statusMessage !== undefined ? { statusMessage: this.statusMessage } : {}),
      startTime: this.startTime,
      endTime,
      durationMs: endTime - this.startTime,
    };
    this.onEnd(Object.freeze(snapshot));
  }
}
