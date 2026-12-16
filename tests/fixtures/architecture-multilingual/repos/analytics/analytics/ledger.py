"""Python ledger helpers used by the analytics report."""
from dataclasses import dataclass


@dataclass(frozen=True)
class LedgerEntry:
    order_id: str
    amount_cents: int


def summarize_ledger(entries: list[LedgerEntry]) -> str:
    total = sum(entry.amount_cents for entry in entries)
    return f"orders={len(entries)} total_cents={total}"
