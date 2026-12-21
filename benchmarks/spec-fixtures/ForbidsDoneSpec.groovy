// Explicit negative assertion used by the R-301 spec-discovery gate.
class ForbidsDoneSpec {
    void neverDone() {
        assert payment.state != "DONE"
    }
}
