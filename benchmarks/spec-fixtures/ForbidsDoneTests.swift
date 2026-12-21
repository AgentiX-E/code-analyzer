// Explicit negative assertion used by the R-301 spec-discovery gate.
import XCTest

class ForbidsDoneTests: XCTestCase {
    func testNeverDone() {
        XCTAssertNotEqual(payment.state, .done)
    }
}
