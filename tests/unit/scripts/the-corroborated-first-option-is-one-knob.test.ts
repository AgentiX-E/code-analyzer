/**
 * **As a researcher, the corroboration-first order is one recorded knob from the option to the harness row** (R-345,
 * §406).
 *
 * The re-cut is priced at $0 on the committed two-pass draws; the device only becomes measurable when the product
 * option, the CLI flag, the harness input and the artifact field all name it. These tests read the wiring as text,
 * the same way the other arm knobs are tested, so a refactor that drops one link fails here rather than producing a
 * row that cannot be told from the arrival-order arm.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const agent = readFileSync('packages/intelligence/src/review/agent/review-agent.ts', 'utf8');
const prReview = readFileSync('packages/cli/src/commands/pr-review.ts', 'utf8');
const cli = readFileSync('packages/cli/src/index.ts', 'utf8');
const harness = readFileSync('.github/scripts/run-martian-harness.mjs', 'utf8');
const workflow = readFileSync('.github/workflows/martian-harness.yml', 'utf8');
const field = readFileSync('scripts/martian-field.mjs', 'utf8');

describe('the corroboration-first order is one knob from the agent to the harness row', () => {
  it('declares the option on the agent, keeps it off in both arms, and orders after the fold', () => {
    expect(agent).toContain('corroboratedFirst?: boolean;');
    expect(agent).toContain('corroboratedFirst: false,');
    expect(agent).toContain('corroboratedFirst: options.corroboratedFirst === true,');
    expect(agent).toContain('if (this.options.corroboratedFirst && this.options.passes > 1) {');
    expect(agent).toContain(
      'comments = [...comments].sort(\n        (left, right) => (right.agreement ?? 1) - (left.agreement ?? 1),\n      );',
    );
  });

  it('parses the CLI flag, passes it into the reviewer, and spends the report budget corroborated-first', () => {
    expect(cli).toContain("'--corroborated-first',");
    expect(cli).toContain('corroboratedFirst: opts.corroboratedFirst === true ? true : undefined,');
    expect(prReview).toContain('corroboratedFirst?: boolean;');
    expect(prReview).toContain(
      '...(options.corroboratedFirst === true ? { corroboratedFirst: true } : {}),',
    );
    expect(prReview).toContain(
      'options.corroboratedFirst === true\n      ? [\n          ...merged.filter((finding) => (finding.agreement ?? 1) >= 2),',
    );
  });

  it('parses MARTIAN_AGENT_CORROBORATED_FIRST, defaults it off, and records it beside the pass count', () => {
    expect(harness).toContain("process.env['MARTIAN_AGENT_CORROBORATED_FIRST'] ?? 'off'");
    expect(harness).toContain("if (raw === 'off') return false;");
    expect(harness).toContain("if (raw === 'on') return true;");
    expect(harness).toContain("is not an order: use 'off' or 'on'");
    expect(harness).toContain(
      "...(AGENT ? { agentCorroboratedFirst: AGENT_CORROBORATED_FIRST ? 'on' : 'off' } : {}),",
    );
  });

  it('passes the option to both agent construction sites and records it in the arm options', () => {
    expect(harness.match(/corroboratedFirst: AGENT_CORROBORATED_FIRST,/gu)?.length).toBe(2);
    expect(
      harness.match(/passes: AGENT_PASSES,\n\s+corroboratedFirst: AGENT_CORROBORATED_FIRST,/gu)
        ?.length,
    ).toBe(2);
  });

  it('declares the dispatch input defaulting to off and passes it to the scoring step', () => {
    expect(workflow).toMatch(
      /agent_corroborated_first:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
    expect(workflow).toContain(
      "MARTIAN_AGENT_CORROBORATED_FIRST: ${{ inputs.agent_corroborated_first || 'off' }}",
    );
  });

  it('carries the order into the field record when the harness wrote it', () => {
    expect(field).toContain(
      'const corroboratedFirst = harness?.configuration?.agentCorroboratedFirst;',
    );
    expect(field).toContain('? { agentCorroboratedFirst: corroboratedFirst }');
    expect(field).toContain('...agentCorroboratedFirst,');
    expect(field).toContain(
      "(engine.agentCorroboratedFirst !== undefined &&\n        engine.agentCorroboratedFirst !== 'on' &&\n        engine.agentCorroboratedFirst !== 'off')",
    );
  });
});
