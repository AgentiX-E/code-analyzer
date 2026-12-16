// Orders service entry point (fixture for the architecture explorer workspace).
import { reserveStock } from './inventory-client';
import { publishOrderPlaced } from './publisher';

export function placeOrder(sku: string, quantity: number): string {
  const reservation = reserveStock(sku, quantity);
  publishOrderPlaced(sku, reservation);
  return reservation;
}
