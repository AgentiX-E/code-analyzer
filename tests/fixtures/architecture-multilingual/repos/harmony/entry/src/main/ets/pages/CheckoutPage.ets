// ArkTS checkout page for the HarmonyOS client.
import { OrderModel } from '../model/OrderModel';

@Entry
@Component
struct CheckoutPage {
  @State orderId: string = '';

  async submitCheckout(customerId: string, sku: string): Promise<void> {
    const response = await fetch('https://web.atlas.internal/checkout', {
      method: 'POST',
      body: JSON.stringify({ customerId, lines: [{ sku, quantity: 1 }] } as OrderModel.OrderRequest),
    });
    this.orderId = await response.text();
  }

  build() {
    Column() {
      Text(`Order ${this.orderId}`)
    }
  }
}
