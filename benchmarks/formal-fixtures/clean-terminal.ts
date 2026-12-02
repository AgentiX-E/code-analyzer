// A clean switch-on-state reducer: 'done' is terminal, nothing leads back to a forbidden state.
// The F2 gate uses this as the "holds" case — a machine that reaches no declared bad state.
export type FlowState = 'idle' | 'paying' | 'done';

export class Flow {
  state: FlowState = 'idle';

  step(event: string): void {
    switch (this.state) {
      case 'idle': this.state = 'paying'; break;
      case 'paying': this.state = 'done'; break;
      case 'done': this.state = 'done'; break;
    }
  }
}
