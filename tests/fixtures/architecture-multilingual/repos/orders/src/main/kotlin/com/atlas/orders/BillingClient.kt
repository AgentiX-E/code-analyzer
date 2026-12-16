package com.atlas.orders

/** Kotlin billing client that publishes order events and consumes cart events. */
class BillingClient(private val topic: String) {
    fun emitOrderCharged(orderId: String): String = "$topic:order-charged:$orderId"

    fun onCartAbandoned(cartId: String): Boolean = cartId.isNotBlank()
}
