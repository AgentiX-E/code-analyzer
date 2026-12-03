enum class PayState { IDLE, PAYING, DONE }

class Payment(var state: PayState = PayState.IDLE) {
    fun transition(event: String) {
        when (state) {
            PayState.IDLE ->
                state = PayState.PAYING
            PayState.PAYING ->
                state = PayState.DONE
            PayState.DONE ->
                state = PayState.PAYING
        }
    }
}
