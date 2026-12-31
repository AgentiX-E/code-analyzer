// @code-analyzer/intelligence — one vocabulary for refused model answers
//
// **Every parse site outside the lane engine refused an answer in its own words.** The metric that says a model
// answered prose instead of JSON is `llm.validation.failures{feature,stage,validator,reason}`, and a feature whose
// refusal is never recorded reads as a feature that never failed. This module is the one classifier and the one
// recorder those sites share, so the tuple a metric is grouped by cannot drift between them.
//
// **The classifier does not re-decide the refusal.** A site calls it only after its own reader has already refused,
// and it answers one question the reader does not: was there a JSON object in the text at all? If there was, the
// refusal was a shape refusal (`shape`); if there was not, the model did not answer in the requested format
// (`invalid-json`). The reader stays the only authority on what a valid answer is.

import type { Telemetry } from '@code-analyzer/core';

/** Why an answer was refused, in the bounded vocabulary `llm.validation.failures` carries. */
export type RefusalReason = 'invalid-json' | 'shape' | 'empty';

/**
 * Whether the text contains a JSON object the readers would have looked at.
 *
 * The extraction mirrors the answer readers: a fence or a sentence may surround one `{...}` span, so the outermost
 * braces are sliced rather than the whole string parsed. A JSON array or scalar does not count, because every reader
 * in this package asks for an object with named fields.
 */
export function answerHasJsonObject(raw: string): boolean {
  const text = String(raw ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  const body = start !== -1 && end > start ? text.slice(start, end + 1) : text.trim();
  if (body === '') return false;
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/**
 * The refusal reason for an answer a reader refused: no parseable object is `invalid-json`, one that parsed but was
 * refused is `shape`.
 */
export function classifyRefusal(raw: string): 'invalid-json' | 'shape' {
  return answerHasJsonObject(raw) ? 'shape' : 'invalid-json';
}

/** Record one refused answer on the port's single validation tuple. A no-op without a telemetry instance. */
export function recordRefusal(
  telemetry: Telemetry | undefined,
  feature: string,
  validator: string,
  reason: string,
  stage = 'parse',
): void {
  telemetry?.validation({ feature, stage, validator, reason, outcome: 'rejected' });
}
