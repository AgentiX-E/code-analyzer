package com.atlas.orders;

import java.util.List;
import java.util.UUID;

/** Java order service: creates orders and loads them for analytics callbacks. */
public class OrderService {
  private final BillingClient billingClient;

  public OrderService(BillingClient billingClient) {
    this.billingClient = billingClient;
  }

  public String createOrder(String customerId, List<String> skus) {
    String orderId = UUID.randomUUID().toString();
    billingClient.emitOrderCharged(orderId);
    return orderId;
  }

  public String loadOrder(String orderId) {
    return "order:" + orderId + ":" + customerIdOf(orderId);
  }

  private String customerIdOf(String orderId) {
    return orderId.substring(0, 8);
  }
}
