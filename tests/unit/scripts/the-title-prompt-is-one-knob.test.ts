/**
 * **As a researcher, the title shown in the reading prompt is one recorded knob from the option to the harness row**
 * (R-355, §421).
 *
 * §420 priced the title at $0 (`title-open`); the device only becomes measurable when the agent option, the harness
 * input and the artifact field all name it. These tests read the wiring as text, so a refactor that drops one link
 * fails here rather than producing a row that cannot be told from the shipped prompt that never saw a title.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const agent = readFileSync('packages/intelligence/src/review/agent/review-agent.ts', 'utf8');
const prReview = readFileSync('packages/cli/src/commands/pr-review.ts', 'utf8');
const cli = readFileSync('packages/cli/src/index.ts', 'utf8');
const changeSet = readFileSync('packages/cli/src/commands/change-set.ts', 'utf8');
const harness = readFileSync('.github/scripts/run-martian-harness.mjs', 'utf8');
const workflow = readFileSync('.github/workflows/martian-harness.yml', 'utf8');
const field = readFileSync('scripts/martian-field.mjs', 'utf8');

describe('the pull request title is one knob from the agent to the harness row', () => {
  it('declares the option on the agent, keeps it off in both arms, and injects the block only when asked', () => {
    expect(agent).toContain('title?: boolean;');
    expect(agent).toContain('title: false,');
    expect(agent).toContain('title: options.title === true,');
    expect(agent).toContain('title?: string;');
    expect(agent).toContain('const title = this.options.title');
    expect(agent).toContain(
      'passResults.push(await this.readPass(pass, repository, changed, title));',
    );
    expect(agent).toContain('groupPrompt(entries, others, title)');
    expect(agent).toContain('<pull_request_title>');
    expect(agent).toContain(
      "title.length === 0 ? '' : `<pull_request_title>\\n${title}\\n</pull_request_title>\\n\\n`",
    );
  });

  it('parses the CLI flag, reads the PR title only when asked, and passes it into the reviewer', () => {
    expect(cli).toContain("'--agent-title',");
    expect(cli).toContain('agentTitle: opts.agentTitle === true ? true : undefined,');
    expect(prReview).toContain('agentTitle?: boolean;');
    expect(prReview).toContain('title: options.agentTitle === true,');
    expect(prReview).toContain('...(options.agentTitle === true ? { title: true } : {}),');
    expect(prReview).toContain('...(change.title === undefined ? {} : { title: change.title }),');
    expect(changeSet).toContain('getPR(owner, name, request.pr)');
    expect(changeSet).toContain('title?: boolean;');
    expect(changeSet).toContain('title?: string;');
  });

  it('parses MARTIAN_AGENT_TITLE, defaults it off, and records it beside the arm', () => {
    expect(harness).toContain("process.env['MARTIAN_AGENT_TITLE'] ?? 'off'");
    expect(harness).toContain("if (raw === 'off') return false;");
    expect(harness).toContain("if (raw === 'on') return true;");
    expect(harness).toContain("is not a switch: use 'off' or 'on'");
    expect(harness).toContain("...(AGENT ? { agentTitle: AGENT_TITLE ? 'on' : 'off' } : {}),");
  });

  it('passes the option to both agent option sites and the title into the review call', () => {
    expect(harness.match(/title: AGENT_TITLE,/gu)?.length).toBe(2);
    expect(harness).toContain('title: pr.prTitle,');
  });

  it('declares the dispatch input defaulting to off and passes it to the scoring step', () => {
    expect(workflow).toMatch(
      /agent_title:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
    expect(workflow).toContain("MARTIAN_AGENT_TITLE: ${{ inputs.agent_title || 'off' }}");
  });

  it('carries the title switch into the field record when the harness wrote it', () => {
    expect(field).toContain('const titleShown = harness?.configuration?.agentTitle;');
    expect(field).toContain('? { agentTitle: titleShown }');
    expect(field).toContain('...agentTitle,');
    expect(field).toContain(
      "(engine.agentTitle !== undefined && engine.agentTitle !== 'on' && engine.agentTitle !== 'off')",
    );
  });
});
