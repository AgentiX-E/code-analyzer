// Client for the ledger service contract.
import { applyLedgerEntry } from '@acme/ledger';

export { applyLedgerEntry };

export interface LedgerEntry {
  readonly sku: string;
  readonly quantity: number;
}

export function recordLedgerEntry(sku: string, quantity: number): string {
  return applyLedgerEntry(sku, quantity);
}
