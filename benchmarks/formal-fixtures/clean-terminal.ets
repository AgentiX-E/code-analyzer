@Component
struct FlowView {
    @State currentState: PayState = PayState.IDLE;

    step(): void {
        switch (this.currentState) {
            case PayState.IDLE:
                this.currentState = PayState.PAYING;
                break;
            case PayState.PAYING:
                this.currentState = PayState.DONE;
                break;
            case PayState.DONE:
                this.currentState = PayState.DONE;
                break;
        }
    }
}
