// @code-analyzer/verify — the verdict ledger records only what a green rerun observed.
//
// A positive `formally-verified` row is refused when the process exit code was non-zero. Skipped,
// timed-out, refused and failed runs keep their own status and can never be read as proof.

export type LedgerStatus =
  'formally-verified' | 'verifier-failed' | 'skipped' | 'timeout' | 'refused';

export interface LedgerRow {
  readonly obligationId: string;
  readonly status: LedgerStatus;
  readonly evidence: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly tool: string;
  readonly sourceDigest: string;
}

/** Append-only JSONL ledger with the green-rerun invariant enforced at the single write point. */
export class VerdictLedger {
  private readonly lines: string[] = [];
  private readonly statuses: LedgerStatus[] = [];

  append(row: LedgerRow): string {
    if (row.status === 'formally-verified' && row.exitCode !== 0) {
      throw new Error('refusing to record formally-verified for a non-zero exit code');
    }
    const line = JSON.stringify(row);
    this.lines.push(line);
    this.statuses.push(row.status);
    return line;
  }

  rows(): readonly string[] {
    return [...this.lines];
  }

  count(status: LedgerStatus): number {
    return this.statuses.filter((candidate) => candidate === status).length;
  }

  toJsonl(): string {
    return this.lines.join('\n');
  }
}
