/**
 * **As a researcher, the two-pass arm is one recorded input of the Martian harness** (R-343, §403).
 *
 * The price of the merge is a record (§402); the device only becomes measurable when a dispatch can ask for it and the
 * artifact says it did. These tests read the harness and the workflow as text, the same way the other arm knobs are
 * tested, so a refactor that drops the input or forgets to record it fails here rather than producing a row that
 * cannot be told from the one-pass arm.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const harness = readFileSync('.github/scripts/run-martian-harness.mjs', 'utf8');
const workflow = readFileSync('.github/workflows/martian-harness.yml', 'utf8');
const field = readFileSync('scripts/martian-field.mjs', 'utf8');

describe('the two-pass arm is one recorded input of the harness', () => {
  it('parses MARTIAN_AGENT_PASSES, defaults it to one, and refuses a value outside 1..4', () => {
    expect(harness).toContain("process.env['MARTIAN_AGENT_PASSES'] ?? '1'");
    expect(harness).toContain('Number(raw) < 1 || Number(raw) > 4');
    expect(harness).toContain('not a pass count: use a whole number from 1 to 4');
    expect(harness).toContain('...(AGENT ? { agentPasses: AGENT_PASSES } : {}),');
  });

  it('passes the pass count to both agent construction sites and records it in the arm options', () => {
    expect(harness.match(/passes: AGENT_PASSES,/gu)?.length).toBe(2);
    expect(
      harness.match(/fold: AGENT_FOLD,\n\s+discovery: AGENT_DISCOVERY,\n\s+passes: AGENT_PASSES,/gu)
        ?.length,
    ).toBe(2);
  });

  it('declares the dispatch input defaulting to one and passes it to the scoring step', () => {
    expect(workflow).toMatch(
      /agent_passes:\n\s+description: '[^']*'\n\s+required: false\n\s+type: string\n\s+default: '1'/u,
    );
    expect(workflow).toContain("MARTIAN_AGENT_PASSES: ${{ inputs.agent_passes || '1' }}");
  });

  it('sums the pass count and the per-pass draft counts into the harness counters', () => {
    expect(harness).toContain('passes: 0,');
    expect(harness).toContain('passDrafts: [],');
    expect(harness).toContain(
      'agentCounters.passes = Math.max(agentCounters.passes, outcome.ledger.passes);',
    );
    expect(harness).toContain(
      'agentCounters.passDrafts[at] = (agentCounters.passDrafts[at] ?? 0) + count;',
    );
  });

  it('carries the pass count into the field record and refuses a value outside 1..4', () => {
    expect(field).toContain('const passCount = harness?.configuration?.agentPasses;');
    expect(field).toContain('? { agentPasses: passCount }');
    expect(field).toContain('engine.agentPasses < 1 ||');
    expect(field).toContain('engine.agentPasses > 4');
  });
});
