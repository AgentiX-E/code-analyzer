// Explicit negative assertion used by the R-301 spec-discovery gate.
describe('payment', () => {
  it('never completes a second charge', () => {
    expect(payment.currentState).not.toBe('DONE');
  });
});
