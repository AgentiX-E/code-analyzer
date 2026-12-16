// HTTP client for the inventory service.
export const INVENTORY_BASE_URL = 'http://inventory:8080/reserve';

export function reserveStock(sku: string, quantity: number): string {
  return `${sku}:${String(quantity)}`;
}
