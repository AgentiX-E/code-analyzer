// Event publisher for order lifecycle events.
export function publishOrderPlaced(sku: string, reservation: string): string {
  return `order.placed:${sku}:${reservation}`;
}
