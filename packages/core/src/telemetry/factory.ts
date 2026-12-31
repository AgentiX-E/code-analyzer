// @code-analyzer/core — createTelemetry
//
// The factory a host or the CLI calls. Disabled (`mode` off, or no `enabled: true`) returns the no-op
// singleton; enabled returns the port over a caller-supplied sink. Attribute validation is shared with
// every other implementation.

import { normaliseHostAttributes, normaliseMetricDimensions } from './attributes.js';
import { LiveSpan } from './live-span.js';
import { NOOP_TELEMETRY } from './noop.js';
import { CoreTelemetry } from './port.js';
import { createDiagnostics, isTelemetryMode, signalFlagsFor } from './types.js';

import type { TelemetryBackend } from './port.js';
import type { DiagnosticsState, Telemetry, TelemetryMode, TelemetrySink } from './types.js';

/** Options for `createTelemetry`. */
export interface CreateTelemetryOptions {
  /** Explicit signal mode; takes precedence over `enabled`. Default off. */
  mode?: TelemetryMode;
  /** Convenience: `true` means `mode: 'all'` when `mode` is omitted. */
  enabled?: boolean;
  attributes?: Record<string, string>;
  metricDimensions?: readonly string[];
  sink?: TelemetrySink;
  captureContent?: boolean;
  redact?: (text: string) => string;
}

function resolveMode(options: CreateTelemetryOptions): TelemetryMode {
  if (options.mode !== undefined) return isTelemetryMode(options.mode) ? options.mode : 'off';
  return options.enabled === true ? 'all' : 'off';
}

/**
 * Build a telemetry instance. Returns the no-op singleton when disabled, when `mode` is not a known value,
 * or when the options are not an object.
 */
export function createTelemetry(options: CreateTelemetryOptions = {}): Telemetry {
  if (options === null || typeof options !== 'object') return NOOP_TELEMETRY;
  const mode = resolveMode(options);
  if (mode === 'off') return NOOP_TELEMETRY;
  const flags = signalFlagsFor(mode);

  const diagnostics: DiagnosticsState = createDiagnostics();
  const hostAttributes = normaliseHostAttributes(
    options.attributes,
    diagnostics,
    options.captureContent,
    options.redact,
  );
  const metricDimensions = normaliseMetricDimensions(options.metricDimensions);
  const sink: TelemetrySink =
    options.sink !== null && typeof options.sink === 'object' ? options.sink : {};
  const failSink = (): void => {
    diagnostics.sinkErrors += 1;
  };

  const backend: TelemetryBackend = {
    startSpan: (init) =>
      new LiveSpan(init, (span) => {
        if (!sink.span) return;
        try {
          sink.span(span);
        } catch {
          failSink();
        }
      }),
    metric: (point) => {
      if (!sink.metric) {
        diagnostics.droppedPoints += 1;
        return;
      }
      try {
        sink.metric(point);
      } catch {
        failSink();
      }
    },
    event: (recorded) => {
      if (!sink.event) {
        diagnostics.droppedPoints += 1;
        return;
      }
      try {
        sink.event(recorded);
      } catch {
        failSink();
      }
    },
  };
  if (sink.flush) {
    backend.flush = async (): Promise<void> => {
      await sink.flush?.();
    };
  }

  return new CoreTelemetry({
    hostAttributes,
    metricDimensions,
    flags,
    backend,
    diagnostics,
    captureContent: options.captureContent,
    redact: options.redact,
  });
}
