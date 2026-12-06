// A real, hand-enumerable switch-on-state reducer that satisfies liveness: every state reachable
// from `idle` can reach the declared `done` terminal. It is the clean control beside deadlock-sink.ts.
// This fixture is SHA-256-pinned by liveness-corpus.json.
export type FlowState = 'idle' | 'paying' | 'done';

export class Checkout {
  state: FlowState = 'idle';

  transition(event: 'pay' | 'ok'): void {
    switch (this.state) {
      case 'idle': this.state = 'paying'; break;
      case 'paying': this.state = 'done'; break;
    }
  }
}
