// TypeScript checkout facade for the atlas storefront.
import type { OrderRequest } from './types/order';

export interface CheckoutResult {
  readonly orderId: string;
  readonly accepted: boolean;
}

export async function submitCheckout(request: OrderRequest): Promise<CheckoutResult> {
  const response = await fetch(`${process.env['ORDERS_URL'] ?? 'http://orders:8080'}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  const orderId = (await response.json()) as string;
  return { orderId, accepted: response.ok };
}
