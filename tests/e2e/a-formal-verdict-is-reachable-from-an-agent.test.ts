// @code-analyzer — the acceptance test for the formal-verification agent surface.
//
// **A user's story, not a package's:** "I am an agent reviewing a pull request. I have a state
// reducer in front of me and a business rule it must obey. I want to call ONE tool and be told
// whether the rule holds, with the exact source lines behind any counterexample — and I want a
// refused verdict when the code has drifted since the analysis, so I never post a stale finding."
//
// The unit suite drives `verifyFsmTool.handler` directly. This file drives the PUBLIC entry an
// agent actually uses: the tool registry, by name, through `execute`, under a real profile. A tool
// whose handler works but is not registered, or is registered under a name an agent cannot call,
// is invisible to the user — and only this shape of test can catch that join.

import { describe, expect, it } from 'vitest';

import { createToolRegistry } from '@code-analyzer/mcp';

const DOUBLE_CHARGE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

function bodyOf(
  result: Awaited<ReturnType<ReturnType<typeof createToolRegistry>['execute']>>,
): Record<string, unknown> {
  if (result.isError) throw new Error('the agent call was refused');
  return JSON.parse(result.content[0]!.text as string) as Record<string, unknown>;
}

describe('an agent can obtain a grounded formal verdict from the 52-tool registry', () => {
  const registry = createToolRegistry();

  it('is advertised and callable under the analysis profile', () => {
    expect(registry.size).toBe(52);
    const advertised = registry.listByProfile('analysis').some((t) => t.name === 'verify_fsm');
    expect(advertised).toBe(true);
    expect(registry.authorize({ profile: 'analysis' }, 'verify_fsm').allowed).toBe(true);
  });

  it('answers a grounded question through execute, with the counterexample in the response', async () => {
    const result = await registry.execute(
      'verify_fsm',
      {
        machine: 'payment-flow',
        file: 'payment.ts',
        source: DOUBLE_CHARGE,
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
        invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
      },
      undefined,
      { profile: 'analysis' },
    );
    const body = bodyOf(result);
    expect(body['kind']).toBe('confirmed-finding');
    expect(body['hasDefect']).toBe(true);
    // The response carries the source line the agent can quote in its review comment.
    expect(JSON.stringify(body)).toContain("case 'paying': this.state = 'done'");
  });

  it('refuses to speak when the source drifts, so the agent cannot post a stale finding', async () => {
    const drifted = DOUBLE_CHARGE.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    const result = await registry.execute(
      'verify_fsm',
      {
        machine: 'payment-flow',
        file: 'payment.ts',
        source: DOUBLE_CHARGE,
        replaySource: drifted,
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
        invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
      },
      undefined,
      { profile: 'analysis' },
    );
    const body = bodyOf(result);
    expect(body['kind']).toBe('model-false-positive');
    expect(body['hasDefect']).toBe(false);
  });
});
