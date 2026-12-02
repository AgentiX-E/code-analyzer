// A real, hand-enumerable switch-on-state payment reducer used by the F2 false-positive oracle.
// Three states (idle, paying, done); the defect is that 'done' can transition back to 'paying',
// so a second charge is reachable. This fixture is SHA-256-pinned by fsm-extract-corpus.json.
export type PayState = 'idle' | 'paying' | 'done';

export class Payment {
  state: PayState = 'idle';

  transition(event: 'pay' | 'ok' | 'callbackAgain'): void {
    switch (this.state) {
      case 'idle': this.state = 'paying'; break;
      case 'paying': this.state = 'done'; break;
      case 'done': this.state = 'paying'; break;
    }
  }
}
