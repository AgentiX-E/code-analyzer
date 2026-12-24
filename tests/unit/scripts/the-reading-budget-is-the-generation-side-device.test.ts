/**
 * **The reading agent's per-group round budget is the generation-side device, named in the harness before it is bought.**
 * (R-337, §389)
 *
 * The fold test pattern: the harness reads the switch with a bounded default, records the value on the configuration
 * and spreads one limits object over both agent construction sites; the workflow declares the input and passes it to
 * the scoring step. A run that asked for six rounds and silently got four would be priced as the wrong product, so the
 * out-of-range refusal is asserted textually beside the default.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const text = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('the reading budget reaches the harness, the workflow and the record', () => {
  const harness = text('.github/scripts/run-martian-harness.mjs');
  const workflow = text('.github/workflows/martian-harness.yml');
  const artifact = JSON.parse(text('benchmarks/martian-harness-agent-fold-b7.json')) as {
    agentArm?: { options?: { limits?: { maxRounds?: number; maxToolCalls?: number } } };
  };

  it('reads the round ceiling in the harness, defaults it to the published four and refuses a value out of range', () => {
    expect(harness).toContain("process.env['MARTIAN_AGENT_ROUNDS'] ?? '4'");
    expect(harness).toContain('Number(raw) < 4 || Number(raw) > 8');
    expect(harness).toContain('not a round budget: use a whole number from 4 to 8');
    expect(harness).toContain('...(AGENT ? { agentRounds: AGENT_ROUNDS } : {}),');
  });

  it('spreads one limits object over both agent construction sites, scaling tool calls with the rounds', () => {
    expect(harness).toContain('const AGENT_LIMITS = AGENT');
    expect(harness).toContain('maxRounds: AGENT_ROUNDS, maxToolCalls: AGENT_ROUNDS * 3');
    expect(harness).not.toContain('limits: { ...DEFAULT_AGENT_LIMITS },');
    expect(harness.match(/limits: \{ \.\.\.AGENT_LIMITS \},/gu)?.length).toBe(2);
  });

  it('declares the dispatch input defaulting to four and passes it to the scoring step', () => {
    expect(workflow).toMatch(
      /agent_rounds:\n\s+description: '[^']*'\n\s+required: false\n\s+type: string\n\s+default: '4'/u,
    );
    expect(workflow).toContain("MARTIAN_AGENT_ROUNDS: ${{ inputs.agent_rounds || '4' }}");
  });

  it('reads the published four-round ceiling from the committed reading agent artifact', () => {
    expect(artifact.agentArm?.options?.limits?.maxRounds).toBe(4);
    expect(artifact.agentArm?.options?.limits?.maxToolCalls).toBe(12);
  });
});
