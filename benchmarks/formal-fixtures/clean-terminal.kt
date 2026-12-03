class Flow {
    fun step(event: String) {
        when (state) {
            PayState.IDLE ->
                state = PayState.PAYING
            PayState.PAYING ->
                state = PayState.DONE
            PayState.DONE ->
                state = PayState.DONE
        }
    }
}
