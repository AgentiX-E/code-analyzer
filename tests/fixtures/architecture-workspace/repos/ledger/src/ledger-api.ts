// Ledger service entry point.
export function applyLedgerEntry(sku: string, quantity: number): string {
  return `${sku}:${String(quantity)}`;
}
