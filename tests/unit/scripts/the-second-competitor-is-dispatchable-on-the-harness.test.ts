// **The second same-LLM competitor arm, followed from the dispatch input to the runner's own contract.** (R-312)
//
// The Martian board's first same-model row was `open-code-review` on `deepseek-chat` (§62, §278). The question it
// answered is not answered for **PR-Agent (Qodo)** until the harness can install it pinned, run it on the same corpus
// with our endpoint, and let the same judge score it beside ours. **A script that runs locally and a workflow that
// never passes the variable is the split these tests exist to prevent**: the pin, the route selector, the credential
// name and the model name all have to agree between the workflow and the arm.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');
const ARM = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-competitor.mjs'), 'utf8');
const MODULE = readFileSync(join(ROOT, 'scripts', 'lib', 'pr-agent-arm.mjs'), 'utf8');

describe('the second competitor reaches the harness', () => {
  it('is a dispatch choice beside the first, defaulting to the first', () => {
    expect(WORKFLOW).toMatch(
      /competitor_tool:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'open-code-review'\n\s+options: \['open-code-review', 'pr-agent'\]/u,
    );
  });

  it('pins PR-Agent to the measured release and prints the version it installed', () => {
    expect(WORKFLOW).toContain('pr-agent==0.50.0');
    // **A bare, unpinned install is the defect** the competitor-version gate was built for: the pin must be on the
    // package spec itself, not on the venv path that happens to carry the same name.
    expect(WORKFLOW).not.toMatch(/\bpip install[^\n]*\spr-agent(?!==)/u);
    expect(WORKFLOW).toContain('PR_AGENT_VERSION:');
  });

  it('installs and runs the selected arm only, with the selector passed to the script', () => {
    expect(WORKFLOW).toMatch(
      /if: inputs\.competitor == 'record' && inputs\.competitor_tool == 'pr-agent'/u,
    );
    expect(WORKFLOW).toMatch(
      /if: inputs\.competitor == 'record' && inputs\.competitor_tool == 'open-code-review'/u,
    );
    expect(WORKFLOW).toContain('MARTIAN_COMPETITOR: pr-agent');
    expect(WORKFLOW).toContain('MARTIAN_COMPETITOR: open-code-review');
    expect(WORKFLOW).toContain('PR_AGENT_API_BASE: https://api.deepseek.com/v1');
    expect(WORKFLOW).toContain('PR_AGENT_VERSION:');
  });

  it('gives PR-Agent the model through its documented LiteLLM environment, not a config file', () => {
    // The CLI's `--extra_config_url` was measured not to override the model in 0.50.0; `CONFIG__MODEL` and
    // `CONFIG__FALLBACK_MODELS` are what landed the smoke review on `deepseek/deepseek-chat`.
    expect(MODULE).toContain('CONFIG__MODEL');
    expect(MODULE).toContain('CONFIG__FALLBACK_MODELS');
    expect(MODULE).toContain('DEEPSEEK_API_KEY');
    expect(MODULE).toContain('DEEPSEEK_API_BASE');
    expect(MODULE).toContain("'--diff-file'");
    expect(MODULE).toContain("'--json-output'");
    expect(MODULE).toContain("'review'");
  });

  it('the runner reads the selector, refuses a name it cannot run, and owns a tool name per arm', () => {
    expect(ARM).toContain("env['MARTIAN_COMPETITOR']");
    expect(ARM).toContain('export function parseCompetitor');
    expect(ARM).toContain("name: 'pr-agent'");
    expect(ARM).toContain("name: 'open-code-review'");
    expect(ARM).toContain("'open-code-review-deepseek'");
    expect(ARM).toContain("'pr-agent-deepseek'");
    expect(ARM).toContain('reviewDiff');
    expect(ARM).toContain('fetchDiff');
    expect(ARM).toContain('selfCheckPrAgent');
  });

  it('the free self-check step in the workflow exercises both arms', () => {
    expect(WORKFLOW).toContain('node .github/scripts/run-martian-competitor.mjs --self-check');
    expect(ARM).toContain('selfCheckPrAgent');
  });
});
