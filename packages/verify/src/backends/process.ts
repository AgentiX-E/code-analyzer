// @code-analyzer/verify — the process backend adapter talks to an external checker over one JSON
// protocol and the same downgrade vocabulary as every other adapter.
//
// **Why this is a subprocess, not a plugin.** An external checker (Kani, Verus, CBMC) is a binary
// with its own release cadence and its own failure modes. Running it as a child process keeps the
// trust boundary at the process edge: the adapter sends `{ protocol, obligation, context }` on stdin
// and accepts exactly one JSON `AdapterResult` on stdout. A crash, a timeout, a non-zero status or
// malformed output becomes `refused` or `timeout` — never `holds`. The binary's identity and digest
// are pinned in the registration record by `createProcessBackendAdapter`, so two machines running
// the same descriptor cannot silently execute different checkers.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import type { AdapterResult, BackendAdapter, VerificationContext } from './contract.js';
import type { VerificationObligation } from '../vir/obligation.js';

/** The one stdin/stdout wire shape this adapter speaks. */
export const PROCESS_PROTOCOL = 'code-analyzer/backend-protocol/1';

export interface ProcessBackendConfig {
  readonly id: string;
  readonly source: string;
  readonly command: string;
  readonly args?: readonly string[];
  readonly timeoutMs?: number;
}

/** Deterministic digest pins the protocol, identity, source and exact argv of the checker. */
export function processBackendDigest(
  id: string,
  source: string,
  command: string,
  args: readonly string[] = [],
): string {
  return createHash('sha256')
    .update([PROCESS_PROTOCOL, id, source, command, ...args].join('|'))
    .digest('hex');
}

const POSITIVE_KINDS = ['holds', 'confirmed-finding', 'confirmed-liveness-finding'] as const;
const NEGATIVE_KINDS = [
  'model-false-positive',
  'disagree',
  'budget-exceeded',
  'skipped',
  'timeout',
  'refused',
] as const;

function refused(reason: string): AdapterResult {
  return { kind: 'refused', reason };
}

/** Parse one response line set into the adapter vocabulary; anything unrecognized is a refusal. */
export function parseProcessResponse(stdout: string): AdapterResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    return refused(`malformed backend response: ${(error as Error).message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return refused('malformed backend response: expected a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  const kind = record['kind'];
  if (typeof kind !== 'string') {
    return refused('malformed backend response: missing string kind');
  }
  if ((POSITIVE_KINDS as readonly string[]).includes(kind)) {
    if (!('evidence' in record)) {
      return refused(`malformed backend response: '${kind}' requires evidence`);
    }
    return {
      kind: kind as (typeof POSITIVE_KINDS)[number],
      evidence: record['evidence'],
    };
  }
  if ((NEGATIVE_KINDS as readonly string[]).includes(kind)) {
    const reason = record['reason'];
    if (typeof reason !== 'string') {
      return refused(`malformed backend response: '${kind}' requires a string reason`);
    }
    return { kind: kind as (typeof NEGATIVE_KINDS)[number], reason };
  }
  return refused(`malformed backend response: unknown kind '${kind}'`);
}

/** Build the adapter that executes one configured checker binary. */
export function createProcessBackendAdapter(config: ProcessBackendConfig): BackendAdapter {
  const args = config.args ?? [];
  const digest = processBackendDigest(config.id, config.source, config.command, args);
  const timeoutMs = config.timeoutMs ?? 30_000;
  return {
    id: config.id,
    digest,
    verify(obligation: VerificationObligation, context?: VerificationContext): AdapterResult {
      const payload = JSON.stringify({ protocol: PROCESS_PROTOCOL, obligation, context });
      const result = spawnSync(config.command, [...args], {
        input: payload,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      });
      if (result.error !== undefined) {
        const code = (result.error as NodeJS.ErrnoException).code;
        if (code === 'ETIMEDOUT') {
          return { kind: 'timeout', reason: `backend exceeded ${timeoutMs}ms` };
        }
        return refused(`backend process failed: ${result.error.message}`);
      }
      if (result.status !== 0) {
        const stderr = result.stderr.trim();
        const exit =
          result.status === null ? `signal ${String(result.signal)}` : String(result.status);
        return refused(
          stderr.length === 0 ? `backend exited ${exit}` : `backend exited ${exit}: ${stderr}`,
        );
      }
      return parseProcessResponse(result.stdout);
    },
  };
}
