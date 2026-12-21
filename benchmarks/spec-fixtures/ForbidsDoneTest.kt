// Explicit negative assertion used by the R-301 spec-discovery gate.
import org.junit.jupiter.api.Assertions.assertNotEquals

class ForbidsDoneTest {
    fun neverDone() {
        assertNotEquals(PayState.DONE, payment.state)
    }
}
