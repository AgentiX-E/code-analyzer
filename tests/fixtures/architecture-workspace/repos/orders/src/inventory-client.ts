// HTTP client for the inventory service.
export function reserveStock(sku: string, quantity: number): string {
  return `${sku}:${String(quantity)}`;
}
