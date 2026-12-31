// @code-analyzer/cli — telemetry from the environment contract
//
// **Off unless the deployment asks for it.** The CLI reads `CODE_ANALYZER_TELEMETRY` and the rest of the env
// contract through the same parser the server uses, so a `CODE_ANALYZER_TELEMETRY=off` shell pays one call that
// returns the no-op singleton and allocates nothing. A host that wants the signals exported runs the server or
// passes its own telemetry to the library directly; the CLI's job is only to honour the declared switch.

import { createTelemetry, telemetryConfigFromEnv } from '@code-analyzer/core';

import type { Telemetry } from '@code-analyzer/core';

/** Minimal environment shape, so a test can pass a fixture instead of mutating `process.env`. */
export type CliTelemetryEnvironment = Readonly<Record<string, string | undefined>>;

/** Build the CLI's telemetry port from the environment contract; the no-op singleton when the mode is unset/off. */
export function cliTelemetry(env: CliTelemetryEnvironment = process.env): Telemetry {
  const config = telemetryConfigFromEnv(env);
  if (config.mode === undefined || config.mode === 'off') return createTelemetry({ mode: 'off' });
  return createTelemetry({
    mode: config.mode,
    ...(config.attributes === undefined ? {} : { attributes: config.attributes }),
    ...(config.metricDimensions === undefined ? {} : { metricDimensions: config.metricDimensions }),
  });
}
