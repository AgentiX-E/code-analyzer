// JavaScript legacy cart emitter kept for the pre-migration storefront.
export function cartAbandoned(cartId, sku) {
  return JSON.stringify({ event: 'cart-abandoned', cartId, sku, at: new Date().toISOString() });
}

export function legacyLineTotal(price, quantity) {
  return Number(price) * Number(quantity);
}
