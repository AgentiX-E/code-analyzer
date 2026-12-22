// End-to-end: `review pr --agent` reads the callers of a changed function before it comments
//
// **The user story.** *I changed `formatPrice` to take dollars and return the number without dividing by 100. The
// diff looks right, but every caller still hands it cents — the cart total comes out a hundred times too large. The
// review saw the caller and said where it was.*
//
// **Why this is an end-to-end test.** `find_callers` and `find_callees` have their own unit suite over a hand-built
// repository. What this test pins is that the command a user types offers them, that their bounded evidence reaches
// the next model round, that their spend is reported beside the other reviewer counts, and that the finding produced
// from that evidence survives grounding into the report.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { formatPrReviewReport, runPrReview } from '../../packages/cli/src/commands/pr-review.js';

import type {
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const BASE_PRICE = [
  'export function formatPrice(cents) {',
  '  return (cents / 100).toFixed(2);',
  '}',
].join('\n');

const CHANGED_PRICE = [
  'export function formatPrice(dollars) {',
  '  return dollars.toFixed(2);',
  '}',
].join('\n');

const CART = [
  "import { formatPrice } from './price.js';", // 1
  '', // 2
  'export function cartSummary(items) {', // 3
  '  const total = items.reduce((sum, item) => sum + item.cents, 0);', // 4
  '  return `Total: ${formatPrice(total)}`;', // 5
  '}', // 6
].join('\n');

function pullRequestThatChangesPriceUnits(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-call-graph-e2e-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf-8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.com',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.com',
      },
    });
  git('init', '--initial-branch=main', '--quiet');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'price.js'), `${BASE_PRICE}\n`, 'utf8');
  writeFileSync(join(dir, 'src', 'cart.js'), `${CART}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('checkout', '--quiet', '-b', 'feature');
  writeFileSync(join(dir, 'src', 'price.js'), `${CHANGED_PRICE}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'price in dollars');
  return dir;
}

class CallGraphReader implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  readonly offered: string[][] = [];
  private round = 0;

  async healthCheck(): Promise<boolean> {
    return true;
  }

  async complete(prompt: string): Promise<CompletionResult> {
    this.prompts.push(prompt);
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    this.offered.push(tools.map((tool) => tool.name));
    this.round += 1;
    if (this.round === 1) {
      return this.result('Reading who calls formatPrice.', [
        { name: 'find_callers', arguments: JSON.stringify({ symbol: 'formatPrice' }) },
      ]);
    }
    if (this.round === 2) {
      return this.result('Checking what formatPrice itself calls.', [
        {
          name: 'find_callees',
          arguments: JSON.stringify({ path: 'src/price.js', symbol: 'formatPrice' }),
        },
      ]);
    }
    if (this.round === 3) {
      return this.result('Confirming the changed file.', [
        { name: 'read_file', arguments: JSON.stringify({ path: 'src/price.js' }) },
      ]);
    }
    return this.result('Filing the unit mismatch at the caller.', [
      {
        name: 'file_comment',
        arguments: JSON.stringify({
          comments: [
            {
              path: 'src/price.js',
              content:
                'formatPrice now takes dollars, but cartSummary passes a cents total from items, so every price ' +
                'is a hundred times too large. Convert at the caller or keep the cents contract.',
              existing_code: '  return dollars.toFixed(2);',
              category: 'bug',
              severity: 'high',
            },
          ],
        }),
      },
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/price.js'], skipped: ['src/cart.js'] }),
      },
    ]);
  }

  private result(
    content: string,
    calls: ReadonlyArray<{ name: string; arguments: string }> = [],
  ): CompletionResult {
    return {
      content,
      model: this.model,
      createdAt: new Date(0).toISOString(),
      finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
      ...(calls.length === 0
        ? {}
        : {
            toolCalls: calls.map((call, at) => ({
              id: `call-${String(at)}`,
              name: call.name,
              arguments: call.arguments,
            })),
          }),
    };
  }
}

describe('`review pr --agent` — caller and callee evidence reaches the finding', () => {
  it('offers the call-graph tools, shows the caller to the filing round and reports their spend', async () => {
    const dir = pullRequestThatChangesPriceUnits();
    const provider = new CallGraphReader();
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);
    const { report } = run;

    expect(provider.offered[0]).toContain('find_callers');
    expect(provider.offered[0]).toContain('find_callees');
    // **The caller evidence is in the prompt the model reads before filing.** A tool result that never reaches the
    // next round would be a call that spent money and changed no decision.
    expect(provider.prompts[1]).toContain('Callers of "formatPrice"');
    expect(provider.prompts[1]).toContain('src/cart.js:5 [call, in cartSummary]');
    expect(provider.prompts[2]).toContain('Calls in src/price.js within formatPrice');

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      file: 'src/price.js',
      line: 2,
      severity: 'high',
      lens: 'agent',
    });
    expect(report.agent).toMatchObject({
      callLookups: 2,
      callScanFiles: 3,
    });
    expect(report.agent?.callScanChars).toBeGreaterThan(0);

    const text = formatPrReviewReport(report, 'text');
    expect(text).toContain('Call graph: 2 bounded lookup(s)');
    expect(text).toContain('[HIGH] src/price.js:2');
  });
});
