// Explicit negative assertion used by the R-301 spec-discovery gate.
import static org.junit.jupiter.api.Assertions.assertNotEquals;

class ForbidsDoneTest {
  void neverDone() {
    assertNotEquals(PayState.DONE, payment.state);
  }
}
