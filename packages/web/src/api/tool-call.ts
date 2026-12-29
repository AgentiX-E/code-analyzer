// @code-analyzer/web — shared tool-call helpers behind the panels
//
// **A refused call or a non-JSON reply is a null answer, never a throw.** Each panel already has an empty or error
// state; a reader that has to guard its own JSON parsing repeats the same six lines and gets one of them wrong.
// `describeError` is the sentence a failed call should show: an `Error`'s own message, not `"Error: "` or
// `"ApiError: "` in front of it.

import { callTool } from './client';
import { parseToolReply } from './tool-reply';

import type { ToolCallResponse } from './client';

/** The sentence a failed call should show: an Error's own message, or the value it was thrown as. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Call a tool and parse its text payload; a transport failure or an unparseable reply is `null`. */
export async function callToolJson<T>(
  tool: string,
  args: Record<string, unknown>,
): Promise<T | null> {
  let response: ToolCallResponse;
  try {
    response = await callTool(tool, args);
  } catch {
    return null;
  }
  return parseToolReply<T>(response);
}
