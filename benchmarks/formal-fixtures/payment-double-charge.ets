enum PayState {
    IDLE,
    PAYING,
    DONE
}

@Component
struct PaymentView {
    @State currentState: PayState = PayState.IDLE;

    transition(event: string): void {
        switch (this.currentState) {
            case PayState.IDLE:
                this.currentState = PayState.PAYING;
                break;
            case PayState.PAYING:
                this.currentState = PayState.DONE;
                break;
            case PayState.DONE:
                this.currentState = PayState.PAYING;
                break;
        }
    }
}
