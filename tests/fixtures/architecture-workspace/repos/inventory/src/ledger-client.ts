// Client for the ledger service contract.
// @ts-expect-error -- controlled fixture resolves this sibling package inside its own workspace
import { applyLedgerEntry } from '@acme/ledger/src/ledger-api';

export { applyLedgerEntry };

export interface LedgerEntry {
  readonly sku: string;
  readonly quantity: number;
}

export function recordLedgerEntry(sku: string, quantity: number): string {
  return applyLedgerEntry(sku, quantity);
}
