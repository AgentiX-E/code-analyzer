// A real, hand-enumerable switch-on-state reducer with a liveness defect. The `idle` state moves
// to `stuck`, and `stuck` has no outgoing case — a run entering it can never reach the `done`
// terminal. Safety (`crossCheck` with a caller rule) can hold here while liveness is violated.
// This fixture is SHA-256-pinned by liveness-corpus.json.
export type FlowState = 'idle' | 'paying' | 'done' | 'stuck';

export class Checkout {
  state: FlowState = 'idle';

  transition(event: 'pay' | 'ok' | 'reset'): void {
    switch (this.state) {
      case 'idle': this.state = 'stuck'; break;
      case 'paying': this.state = 'done'; break;
    }
  }
}
