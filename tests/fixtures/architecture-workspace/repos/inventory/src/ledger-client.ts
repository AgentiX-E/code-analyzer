// Client for the ledger service contract.
export interface LedgerEntry {
  readonly sku: string;
  readonly quantity: number;
}

export function applyLedgerEntry(sku: string, quantity: number): LedgerEntry {
  return { sku, quantity };
}
