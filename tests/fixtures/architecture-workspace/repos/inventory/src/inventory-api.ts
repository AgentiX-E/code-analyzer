// Inventory service handlers.
import { applyLedgerEntry } from './ledger-client';

export function reserveStock(sku: string, quantity: number): string {
  applyLedgerEntry(sku, quantity);
  return `${sku}:${String(quantity)}`;
}

export function onOrderPlaced(event: string): string {
  return event.trim();
}
