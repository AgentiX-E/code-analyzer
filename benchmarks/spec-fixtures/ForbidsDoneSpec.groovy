// Spock data-driven assertion read by the R-303 spec-discovery gate: the where table binds the
// forbidden state and the test assertion stays a candidate until a reviewer accepts its id.
class ForbidsDoneSpec extends Specification {
    def "payment never reaches the forbidden state"() {
        when:
        payment.pay()

        then:
        payment.state != forbidden

        where:
        forbidden | note
        "DONE"    | "terminal"
    }
}
