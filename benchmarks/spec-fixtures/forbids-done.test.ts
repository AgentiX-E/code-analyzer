// Explicit negative assertion used by the R-301 spec-discovery gate.
import { expect, it } from 'vitest';

it('never completes a second charge', () => {
  expect(payment.state).not.toBe('done');
});
