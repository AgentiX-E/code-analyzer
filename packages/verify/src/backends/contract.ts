// @code-analyzer/verify — every verification backend implements one contract with one downgrade
// vocabulary. A backend that cannot run says `skipped`, `timeout` or `refused`; none of those values
// may be counted as `proven`, and none is folded into `holds`.

import type { VerificationObligation } from '../vir/obligation.js';
import type { FsmInvariant } from '@code-analyzer/intelligence';

export type AdapterResult =
  | {
      readonly kind: 'holds' | 'confirmed-finding' | 'confirmed-liveness-finding';
      readonly evidence: unknown;
    }
  | {
      readonly kind:
        'model-false-positive' | 'disagree' | 'budget-exceeded' | 'skipped' | 'timeout' | 'refused';
      readonly reason: string;
    };

/** Source-backed context for adapters that read real bytes. The obligation remains backend-neutral. */
export interface VerificationContext {
  readonly source: string;
  readonly replaySource?: string;
  readonly initial: string;
  readonly invariants: readonly FsmInvariant[];
  readonly toolName?: string;
  readonly toolVersion?: string;
  readonly invariantSentences?: Readonly<Record<string, string>>;
  /** Optional state budget forwarded to the in-repo checker; exceeding it yields timeout/budget-exceeded. */
  readonly cap?: number;
}

export interface BackendAdapter {
  readonly id: string;
  readonly digest: string;
  verify(
    obligation: VerificationObligation,
    context?: VerificationContext,
  ): AdapterResult | Promise<AdapterResult>;
}

export const DEFAULT_TOOL_NAME = 'code-analyzer';
export const DEFAULT_TOOL_VERSION = '0.1.0';
