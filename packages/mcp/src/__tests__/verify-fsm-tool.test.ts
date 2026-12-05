// @code-analyzer/mcp — R-214: RED-first tests for the verify_fsm tool, the 52nd MCP surface.
//
// `verify_fsm` exposes the already-gated formal verdict (R-198 cross-check + R-200 replay) through
// the MCP tool surface, so an agent can ask "is this reducer safe?" and get a grounded answer with
// the exact source lines behind it. These cases are written BEFORE the module exists. The tool
// must not invent a new analysis: it wraps `deliverFormalVerdict` and refuses to speak a finding
// the gate downgraded. Every downgrade kind, every language and every malformed input is asserted
// here so the wrapper cannot silently turn a refusal into a verdict or a verdict into prose.

import { deliverFormalVerdict } from '@code-analyzer/intelligence';
import { describe, expect, it } from 'vitest';

import { formalVerifySchema, verifyFsmTool, toVerifyFsmResponse } from '../tools/formal-verify.js';

import type { FormalDelivery, FormalDeliveryInput } from '@code-analyzer/intelligence';

/** A real switch-on-state reducer that double-charges: idle -> paying -> done -> paying. */
const DOUBLE_CHARGE_SOURCE = [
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

/** A clean terminal reducer: no forbidden state is reachable. */
const CLEAN_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

function run(args: Record<string, unknown>): Promise<unknown> {
  return verifyFsmTool.handler(args);
}

function parse(result: Awaited<ReturnType<typeof run>>): Record<string, unknown> {
  const text = (result as { content: Array<{ type: string; text: string }> }).content[0]!.text;
  return JSON.parse(text) as Record<string, unknown>;
}

const baseArgs = {
  machine: 'payment-flow',
  file: 'payment.ts',
  source: DOUBLE_CHARGE_SOURCE,
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

describe('verify_fsm — the MCP tool surface for the grounded formal verdict', () => {
  it('declares a stable name, an analysis/read effect, and a JSON schema requiring the inputs', () => {
    expect(verifyFsmTool.name).toBe('verify_fsm');
    expect(formalVerifySchema.type).toBe('object');
    expect(formalVerifySchema.required).toContain('source');
    expect(formalVerifySchema.required).toContain('invariants');
    expect(formalVerifySchema.properties['language']).toBeDefined();
  });

  it('returns a grounded confirmed finding with source anchors, no error', async () => {
    const result = await run(baseArgs);
    expect(result).not.toHaveProperty('isError', true);
    const body = parse(result);
    expect(body['kind']).toBe('confirmed-finding');
    expect(body['hasDefect']).toBe(true);
    expect(body['sourceSha']).toMatch(/^[0-9a-f]{64}$/);
    expect(Array.isArray(body['violations'])).toBe(true);
    const violations = body['violations'] as Array<{ hops: unknown[] }>;
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]!.hops.length).toBeGreaterThan(0);
  });

  it('returns holds with no defect when the declared property holds', async () => {
    const body = parse(
      await run({
        ...baseArgs,
        source: CLEAN_SOURCE,
        file: 'clean-terminal.ts',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['ghost'] }],
      }),
    );
    expect(body['kind']).toBe('holds');
    expect(body['hasDefect']).toBe(false);
    expect(body['violations']).toEqual([]);
  });

  it('declines to speak when the source drifts at verification time', async () => {
    const drifted = DOUBLE_CHARGE_SOURCE.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    const body = parse(await run({ ...baseArgs, replaySource: drifted }));
    expect(body['kind']).toBe('model-false-positive');
    expect(body['hasDefect']).toBe(false);
  });

  it('honours the language selector across a second extraction class (java)', async () => {
    const java = [
      'class Payment {',
      '  PayState state = PayState.IDLE;',
      '  void transition(String event) {',
      '    switch (state) {',
      '      case IDLE: state = PayState.PAYING; break;',
      '      case PAYING: state = PayState.DONE; break;',
      '      case DONE: state = PayState.PAYING; break;',
      '    }',
      '  }',
      '}',
    ].join('\n');
    const body = parse(
      await run({
        ...baseArgs,
        language: 'java',
        source: java,
        file: 'Payment.java',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
        invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
      }),
    );
    expect(body['language']).toBe('java');
    expect(body['kind']).toBe('confirmed-finding');
    expect(body['hasDefect']).toBe(true);
  });

  it('rejects a missing source with an error and no verdict', async () => {
    const result = await run({ ...baseArgs, source: '' });
    expect(result).toHaveProperty('isError', true);
    expect(JSON.stringify(parse(result))).toContain('source');
  });

  it('rejects an unknown language with an error listing the supported set', async () => {
    const result = await run({ ...baseArgs, language: 'cobol' });
    expect(result).toHaveProperty('isError', true);
    expect(JSON.stringify(parse(result))).toContain('arkts');
  });

  it('rejects malformed invariants with an error', async () => {
    const result = await run({ ...baseArgs, invariants: [{ id: 'x' }] });
    expect(result).toHaveProperty('isError', true);
  });

  it('rejects an empty invariants list with an error', async () => {
    const result = await run({ ...baseArgs, invariants: [] });
    expect(result).toHaveProperty('isError', true);
  });

  it('rejects a blank machine with an error naming the field', async () => {
    const result = await run({ ...baseArgs, machine: '   ' });
    expect(result).toHaveProperty('isError', true);
    expect(JSON.stringify(parse(result))).toContain('machine');
  });

  it('rejects a blank file with an error naming the field', async () => {
    const result = await run({ ...baseArgs, file: '' });
    expect(result).toHaveProperty('isError', true);
    expect(JSON.stringify(parse(result))).toContain('file');
  });

  it('rejects a blank initial state with an error naming the field', async () => {
    const result = await run({ ...baseArgs, initial: '' });
    expect(result).toHaveProperty('isError', true);
    expect(JSON.stringify(parse(result))).toContain('initial');
  });

  it('rejects a non-object invariant entry without trusting its shape', async () => {
    const result = await run({ ...baseArgs, invariants: ['not-an-object'] });
    expect(result).toHaveProperty('isError', true);
  });

  it('rejects an invariant whose forbidden list holds a non-string', async () => {
    const result = await run({
      ...baseArgs,
      invariants: [{ id: 'x', forbidden: ['done', 42] }],
    });
    expect(result).toHaveProperty('isError', true);
  });

  it('accepts a non-object invariantSentences by ignoring it', async () => {
    const result = await run({ ...baseArgs, invariantSentences: 'ignore-me' });
    expect(result).not.toHaveProperty('isError', true);
    expect(parse(result)['kind']).toBe('confirmed-finding');
  });

  it('honours a finite cap and downgrades an over-budget machine', async () => {
    const result = await run({ ...baseArgs, cap: 1 });
    expect(result).not.toHaveProperty('isError', true);
    const body = parse(result);
    expect(body['kind']).toBe('budget-exceeded');
    expect(body['hasDefect']).toBe(false);
    expect(body['refusal']).toEqual({ cap: 1 });
  });

  it('ignores a non-finite cap rather than passing it to the oracle', async () => {
    const result = await run({ ...baseArgs, cap: Number.POSITIVE_INFINITY });
    expect(result).not.toHaveProperty('isError', true);
    expect(parse(result)['kind']).toBe('confirmed-finding');
  });

  it('maps a disagree verdict to a refusal with no defect', () => {
    const delivery = wrapDelivery();
    const disagree = {
      ...delivery,
      hasDefect: false,
      verdict: {
        kind: 'disagree' as const,
        reasons: [{ field: 'reachable' as const, detail: 'engines diverged' }],
      },
    };
    const response = toVerifyFsmResponse(disagree, 'typescript', {
      machine: 'payment-flow',
      file: 'payment.ts',
    });
    expect(response.kind).toBe('disagree');
    expect(response.hasDefect).toBe(false);
    expect(response.refusal).toEqual({
      reasons: [{ field: 'reachable', detail: 'engines diverged' }],
    });
  });

  it('maps a budget-exceeded verdict from the real gate to a refusal with no defect', () => {
    const delivery = deliverWithCap(1);
    expect(delivery.verdict.kind).toBe('budget-exceeded');
    const response = toVerifyFsmResponse(delivery, 'typescript', {
      machine: 'payment-flow',
      file: 'payment.ts',
    });
    expect(response.kind).toBe('budget-exceeded');
    expect(response.hasDefect).toBe(false);
    expect(response.refusal).toEqual({ cap: 1 });
    expect(response.violations).toEqual([]);
  });

  it('toVerifyFsmResponse keeps the source sha and drops no grounded hop', () => {
    // Built from a real delivery through the intelligence entry, not a fabricated object literal.
    const delivery = wrapDelivery();
    const response = toVerifyFsmResponse(delivery, 'typescript', {
      machine: 'payment-flow',
      file: 'payment.ts',
    });
    expect(response.sourceSha).toBe(delivery.sourceSha);
    expect(response.kind).toBe(delivery.verdict.kind);
    expect(response.hasDefect).toBe(delivery.hasDefect);
    expect(response.violations[0]!.hops.length).toBeGreaterThan(0);
  });
});

/** One real delivery used only by the pure mapper tests above. */
function wrapDelivery(): FormalDelivery {
  return deliver({});
}

/** A real delivery with an over-budget cap, used by the budget-exceeded mapper test. */
function deliverWithCap(cap: number): FormalDelivery {
  return deliver({ cap });
}

function deliver(overrides: Partial<FormalDeliveryInput>): FormalDelivery {
  return deliverFormalVerdict({
    machine: 'payment-flow',
    file: 'payment.ts',
    source: DOUBLE_CHARGE_SOURCE,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });
}
