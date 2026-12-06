// @code-analyzer/e2e — R-216 user story: a maintainer asks "can this checkout reducer get stuck?".
//
// The answer must come from the product's real path: read a real reducer from disk, extract it with
// the same reader the safety pipeline uses, and speak a liveness finding ONLY when the counterexample
// path into the deadlock still literally appears in the bytes. A reducer edited so the hop no longer
// exists is refused — a suppressed finding must never be posted as a defect. This mirrors the safety
// E2E stories (R-200..212) but answers the complementary liveness question.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { extractFsm, verifyLiveness } from '@code-analyzer/intelligence';

const REPO = resolve(import.meta.dirname, '../..');
const DEADLOCK = resolve(REPO, 'benchmarks/formal-fixtures/deadlock-sink.ts');
const LIVE = resolve(REPO, 'benchmarks/formal-fixtures/live-terminal.ts');

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('a deadlocking reducer is reported, and a suppressed one is not', () => {
  it('names the sink state and the grounded source line a maintainer can open', () => {
    const source = read(DEADLOCK);
    const extracted = extractFsm({
      name: 'Checkout',
      file: 'deadlock-sink.ts',
      source,
      initial: 'idle',
      invariants: [],
    });

    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['done'] });

    expect(verdict.kind).toBe('confirmed-liveness-finding');
    if (verdict.kind === 'confirmed-liveness-finding') {
      expect(verdict.trap).toBe('stuck');
      expect(verdict.counterexample).toEqual(['idle', 'stuck']);
      // The quoted line is a line the maintainer can actually open at the reported number.
      const hop = verdict.groundedHops[0]!;
      const line = source.split('\n')[hop.anchor.line - 1];
      expect(line).toContain("case 'idle': this.state = 'stuck'");
      expect(line).toContain(hop.anchor.text);
    }
  });

  it('holds on the reducer where every reachable state reaches the terminal', () => {
    const source = read(LIVE);
    const extracted = extractFsm({
      name: 'Checkout',
      file: 'live-terminal.ts',
      source,
      initial: 'idle',
      invariants: [],
    });
    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['done'] });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses the finding when the source was edited after extraction', () => {
    const source = read(DEADLOCK);
    const extracted = extractFsm({
      name: 'Checkout',
      file: 'deadlock-sink.ts',
      source,
      initial: 'idle',
      invariants: [],
    });
    // Time-of-check/time-of-use gap: the reviewer reads different bytes than the extractor saw.
    const changed = source.replace("this.state = 'stuck'", "this.state = 'paying'");
    const verdict = verifyLiveness({ extracted, replaySource: changed, terminals: ['done'] });
    expect(verdict.kind).toBe('model-false-positive');
    if (verdict.kind === 'model-false-positive') {
      expect(verdict.brokenHop).toEqual({ from: 'idle', to: 'stuck' });
    }
  });
});
