def _duplicate():
    return "from b"


def _live():
    return "called by run"


def run():
    # The reference binds to this module's _duplicate (the nearest definition),
    # exactly as flask's sansio/app.py:225 binds to the sansio copy.
    return _live() + _duplicate()
