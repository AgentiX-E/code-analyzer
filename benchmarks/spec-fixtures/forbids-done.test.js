// Explicit negative assertion used by the R-301 spec-discovery gate.
import assert from 'node:assert/strict';

assert.notStrictEqual(payment.state, 'done');
