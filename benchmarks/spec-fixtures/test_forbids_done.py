# Explicit negative assertion used by the R-301 spec-discovery gate.
def test_never_done(payment):
    assert payment.state != PayState.DONE
