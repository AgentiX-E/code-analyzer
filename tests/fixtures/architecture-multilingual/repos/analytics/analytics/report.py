"""Python analytics service: consumes order events and loads orders from the Java service."""
from analytics.ledger import LedgerEntry, summarize_ledger

ORDERS_ENDPOINT = "http://orders:8080/orders"


def render_order_report(order_id: str) -> str:
    entry = LedgerEntry(order_id=order_id, amount_cents=0)
    return summarize_ledger([entry])


def load_order(order_id: str) -> str:
    return f"{ORDERS_ENDPOINT}/{order_id}"
