// Order contract shared between the storefront and the orders service.
export interface OrderLine {
  readonly sku: string;
  readonly quantity: number;
}

export interface OrderRequest {
  readonly customerId: string;
  readonly lines: readonly OrderLine[];
  readonly currency: 'CNY' | 'USD' | 'EUR';
}
