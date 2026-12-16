// ArkTS order model shared by HarmonyOS pages.
export namespace OrderModel {
  export interface OrderLine {
    sku: string;
    quantity: number;
  }

  export interface OrderRequest {
    customerId: string;
    lines: OrderLine[];
  }

  export interface OrderDocument {
    orderId: string;
    customerId: string;
    lines: OrderLine[];
  }
}
