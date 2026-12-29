// @code-analyzer/web — reading a tool reply the way a reader sees it
//
// Two consoles (Ask and Dead code) print the text a tool returned; these are the two rules they share: join every
// text payload and name an empty reply rather than showing nothing, and turn a failed reply into the sentence the
// tool itself wrote when it wrote one.

import type { ToolCallResponse } from './client';

/** Join every text payload of a tool reply, or name the empty reply rather than showing nothing. */
export function toolReplyText(response: ToolCallResponse): string {
  const parts = response.content
    .map((item) => item.text ?? item.data ?? '')
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join('\n\n') : '(no content)';
}

/** The first text payload that parses as JSON, or `null` when the reply carries none.
 *
 * The server wraps every tool answer in `{tool, success, content: [{type, text}]}`; a panel that reads the wrapper
 * as the payload draws zeros forever. One helper here, used by the cross-repo panels, keeps the unwrapping rule in
 * one place beside the two text readers. */
export function parseToolReply<T>(response: ToolCallResponse): T | null {
  for (const item of response.content ?? []) {
    if (typeof item.text !== 'string') continue;
    try {
      return JSON.parse(item.text) as T;
    } catch {
      // Not JSON: keep looking at the next content item.
    }
  }
  return null;
}

/** Turn a failed tool reply into a sentence: the tool's own `error` field when it has one, its text otherwise. */
export function toolErrorText(response: ToolCallResponse): string {
  const text = toolReplyText(response);
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const error = (parsed as { error?: unknown }).error;
      if (typeof error === 'string' && error.length > 0) return error;
    }
  } catch {
    // A tool that failed with plain prose is reported in that prose.
  }
  return text;
}
