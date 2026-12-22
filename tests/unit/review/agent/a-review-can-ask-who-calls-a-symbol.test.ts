// The reading reviewer can ask who calls a symbol and what a function calls — within a stated bound
//
// **Why these two tools exist.** The single-shot lanes see a diff and a window around each hunk, and the reading
// reviewer sees files it chooses to open. **A defect in a changed function is often only visible in its callers**: a
// new parameter that every caller still passes in the old order, a return value a caller still compares to the old
// shape, an exception the caller does not catch. `search_code` can find a name, but a review has to know **where the
// caller is, what encloses the call and whether the scan actually reached the end of the index** — the same three
// facts that keep an absence claim from being read out of a truncated scan.
//
// These are lexical, deterministic lookups over the repository the reviewer was given. They are bounded per call by
// files, characters and hits, and **a bound that stopped the scan is reported rather than hidden**, because the only
// dangerous answer a caller lookup can give is a complete-looking list that was cut short.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { AgentBudget } from '../../../../packages/intelligence/src/review/agent/budget.js';
import {
  DEFAULT_CALL_SCAN_CHARS,
  DEFAULT_CALL_SCAN_FILES,
  MAX_CALL_HITS,
  findCalleesIn,
  findCallersIn,
  formatCallerLookup,
  formatCalleeLookup,
  isCallSymbol,
} from '../../../../packages/intelligence/src/review/agent/call-graph.js';
import { DirectoryRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import { ReviewAgent } from '../../../../packages/intelligence/src/review/agent/review-agent.js';
import {
  AGENT_TOOLS,
  dispatchTool,
} from '../../../../packages/intelligence/src/review/agent/tools.js';
import type { ReviewRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../../packages/intelligence/src/review/llm/provider.js';

const created: string[] = [];

function writeTree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(absolute.slice(0, absolute.lastIndexOf('/')), { recursive: true });
    writeFileSync(absolute, text);
  }
}

afterEach(() => {
  for (const root of created) rmSync(root, { recursive: true, force: true });
  created.splice(0);
});

const RATE_TS = [
  'export function rate(x: number): number {', // 1
  '  return x * 2;', // 2
  '}', // 3
  '', // 4
  'export function total(xs: number[]): number {', // 5
  '  return xs.reduce((sum, x) => sum + rate(x), 0);', // 6
  '}', // 7
  '', // 8
  'export const alias = rate;', // 9
].join('\n');

const APP_TS = [
  "import { rate } from './rate.js';", // 1
  '', // 2
  'export function charge(amount: number): number {', // 3
  '  const direct = rate(amount);', // 4
  '  return direct + 1;', // 5
  '}', // 6
  'export function useAlias(value: number): number {', // 7
  '  return charge(value) + rate(1);', // 8
  '}', // 9
].join('\n');

const JOB_PY = [
  'def compute(x):', // 1
  '    return helper(x)', // 2
  '', // 3
  'def helper(x):', // 4
  '    return x + 1', // 5
].join('\n');

function fixture(): ReviewRepository {
  const root = mkdtempSync(join(tmpdir(), 'agent-call-graph-'));
  created.push(root);
  writeTree(root, {
    'src/rate.ts': RATE_TS,
    'src/app.ts': APP_TS,
    'src/job.py': JOB_PY,
    'docs/readme.md': 'Calling `rate(3)` is documented here.\n',
    'notes.txt': 'rate(1)\n',
  });
  return new DirectoryRepository({ root, changed: new Map() });
}

describe('a caller lookup names where a symbol is used and how complete the scan was', () => {
  it('finds real references, excludes the declaration and the import, and names the enclosing scope', () => {
    const lookup = findCallersIn(fixture(), 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.symbol).toBe('rate');
    expect(lookup.coverage).toMatchObject({
      filesEligible: 3,
      filesScanned: 3,
      exhaustive: true,
      reason: 'complete',
    });
    expect(lookup.coverage.charsScanned).toBeGreaterThan(0);
    // **The declaration is not a caller, and the import is a binding rather than a use.** Both contain the name, and
    // returning either as a call site is the false positive that makes a caller list untrustworthy.
    expect(lookup.hits.map((hit) => `${hit.path}:${String(hit.line)}`)).toEqual([
      'src/app.ts:4',
      'src/app.ts:8',
      'src/rate.ts:6',
      'src/rate.ts:9',
    ]);
    expect(lookup.hits.map((hit) => [hit.kind, hit.enclosing])).toEqual([
      ['call', 'charge'],
      ['call', 'useAlias'],
      ['call', 'total'],
      ['mention', 'alias'],
    ]);
    expect(lookup.hits[0]?.text).toBe('const direct = rate(amount);');
  });

  it('reports a file, character or hit bound as an incomplete scan rather than a short answer', () => {
    const repository = fixture();
    const fileBounded = findCallersIn(repository, 'rate', { maxFiles: 1 });
    expect(fileBounded.ok).toBe(true);
    if (!fileBounded.ok) return;
    expect(fileBounded.hits.map((hit) => hit.path)).toEqual(['src/app.ts', 'src/app.ts']);
    expect(fileBounded.coverage).toMatchObject({
      filesScanned: 1,
      filesEligible: 3,
      exhaustive: false,
      reason: 'file-limit',
    });

    const hitBounded = findCallersIn(repository, 'rate', { maxHits: 1 });
    expect(hitBounded.ok).toBe(true);
    if (!hitBounded.ok) return;
    expect(hitBounded.hits).toHaveLength(1);
    expect(hitBounded.coverage).toMatchObject({
      exhaustive: false,
      reason: 'hit-limit',
    });

    const charBounded = findCallersIn(repository, 'rate', { maxChars: 50 });
    expect(charBounded.ok).toBe(true);
    if (!charBounded.ok) return;
    expect(charBounded.coverage).toMatchObject({
      filesScanned: 0,
      exhaustive: false,
      reason: 'char-limit',
    });
  });

  it('treats a truncated file read as an incomplete scan', () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-call-graph-'));
    created.push(root);
    writeTree(root, { 'src/rate.ts': RATE_TS, 'src/app.ts': APP_TS });
    const repository = new DirectoryRepository({
      root,
      changed: new Map(),
      limits: { maxFileChars: 40 },
    });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.coverage.exhaustive).toBe(false);
    expect(lookup.coverage.reason).toBe('truncated-read');
  });

  it('distinguishes a complete empty answer from an unresolved one', () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-call-graph-'));
    created.push(root);
    writeTree(root, { 'src/job.py': JOB_PY });
    const repository = new DirectoryRepository({ root, changed: new Map() });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toEqual([]);
    expect(lookup.coverage.exhaustive).toBe(true);
    expect(formatCallerLookup(lookup)).toContain('absence holds');

    const partial = findCallersIn(fixture(), 'rate', { maxFiles: 1 });
    expect(partial.ok).toBe(true);
    const text = formatCallerLookup(partial);
    expect(text).toContain('NOT exhaustive (file-limit)');
    expect(text).toContain('not proof of absence');
  });

  it('renders each reference with its path, line, kind and enclosing symbol', () => {
    const lookup = findCallersIn(fixture(), 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    const text = formatCallerLookup(lookup);
    expect(text).toContain('src/app.ts:4 [call, in charge]');
    expect(text).toContain('src/rate.ts:9 [mention, in alias]');
    expect(text).toContain('const direct = rate(amount);');
    expect(text).toContain('3 of 3 source file(s)');
  });

  it('accepts a plain identifier as a symbol and refuses a path, regular expression or empty name', () => {
    expect(isCallSymbol('rate')).toBe(true);
    expect(isCallSymbol('$helper_2')).toBe(true);
    expect(isCallSymbol('')).toBe(false);
    expect(isCallSymbol('a.b')).toBe(false);
    expect(isCallSymbol('a b')).toBe(false);
    expect(isCallSymbol('.*')).toBe(false);
  });
});

describe('a callee lookup lists what a function calls and where each target is declared', () => {
  it('lists the calls in one function in source order with same-file declarations resolved', () => {
    const lookup = findCalleesIn(fixture(), 'src/rate.ts', 'total');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.scope).toEqual({ symbol: 'total', startLine: 5, endLine: 7 });
    expect(lookup.hits).toEqual([
      { symbol: 'reduce', path: 'src/rate.ts', line: 6, declaredAtLine: null },
      { symbol: 'rate', path: 'src/rate.ts', line: 6, declaredAtLine: 1 },
    ]);
    expect(lookup.coverage).toMatchObject({ exhaustive: true, reason: 'complete' });
    const text = formatCalleeLookup(lookup);
    expect(text).toContain('within total (lines 5-7): 2 call(s)');
    expect(text).toContain('line 6: reduce() [not declared in this file]');
    expect(text).toContain('line 6: rate() [declared in src/rate.ts:1]');
  });

  it('reads a Python function and resolves its declaration line', () => {
    const lookup = findCalleesIn(fixture(), 'src/job.py', 'compute');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toEqual([
      { symbol: 'helper', path: 'src/job.py', line: 2, declaredAtLine: 4 },
    ]);
    expect(formatCalleeLookup(lookup)).toContain('line 2: helper() [declared in src/job.py:4]');
  });

  it('refuses an absent path and an unknown symbol distinctly', () => {
    const repository = fixture();
    const absent = findCalleesIn(repository, 'src/missing.ts', 'total');
    expect(absent).toEqual({
      ok: false,
      reason: 'absent',
      path: 'src/missing.ts',
      symbol: 'total',
    });
    const unknown = findCalleesIn(repository, 'src/rate.ts', 'nope');
    expect(unknown).toEqual({
      ok: false,
      reason: 'symbol-not-found',
      path: 'src/rate.ts',
      symbol: 'nope',
    });
  });

  it('names the hit bound when it stops a listing early', () => {
    const lookup = findCalleesIn(fixture(), 'src/rate.ts', 'total', { maxHits: 1 });
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toHaveLength(1);
    expect(lookup.coverage).toMatchObject({ exhaustive: false, reason: 'hit-limit' });
  });

  it('reports declared bounds rather than private literals', () => {
    expect(DEFAULT_CALL_SCAN_FILES).toBeGreaterThan(0);
    expect(DEFAULT_CALL_SCAN_CHARS).toBeGreaterThan(0);
    expect(MAX_CALL_HITS).toBeGreaterThan(0);
  });
});

describe('the dispatcher and the budget own the two tools', () => {
  const lookupContext = (
    repository: ReviewRepository,
    overrides: Partial<Parameters<typeof dispatchTool>[1]> = {},
  ) => ({
    repository,
    round: 1,
    changedPaths: ['src/rate.ts'],
    takeToolCall: () => ({ ok: true as const }),
    chargeRead: () => ({ ok: true as const }),
    ...overrides,
  });

  it('offers seven tools and names both call-graph tools in the schema', () => {
    expect(AGENT_TOOLS.map((tool) => tool.name)).toEqual([
      'read_file',
      'search_code',
      'read_diff',
      'find_callers',
      'find_callees',
      'file_comment',
      'task_done',
    ]);
    expect(AGENT_TOOLS.find((tool) => tool.name === 'find_callers')?.parameters).toMatchObject({
      required: ['symbol'],
    });
    expect(AGENT_TOOLS.find((tool) => tool.name === 'find_callees')?.parameters).toMatchObject({
      required: ['path'],
    });
  });

  it('dispatches a caller lookup with a readable bounded answer and charges the call', () => {
    const seen: string[] = [];
    const outcome = dispatchTool(
      { name: 'find_callers', arguments: { symbol: 'rate' } },
      lookupContext(fixture(), {
        takeToolCall: (kind) => {
          seen.push(kind);
          return { ok: true as const };
        },
      }),
    );
    expect(seen).toEqual(['find_callers']);
    expect(outcome.comments).toEqual([]);
    expect(outcome.done).toBeNull();
    expect(outcome.refused).toBeNull();
    expect(outcome.text).toContain('Callers of "rate"');
    expect(outcome.text).toContain('src/app.ts:4 [call, in charge]');

    const budget = new AgentBudget();
    budget.recordCallScan(3, 100);
    expect(budget.report().callScanFiles).toBe(3);
    expect(budget.report().callScanChars).toBe(100);
  });

  it('passes the scan budget to the lookup and records what it read', () => {
    const recorded: Array<[number, number]> = [];
    const outcome = dispatchTool(
      { name: 'find_callers', arguments: { symbol: 'rate' } },
      lookupContext(fixture(), {
        callScan: {
          maxFiles: 1,
          maxChars: DEFAULT_CALL_SCAN_CHARS,
          onScan: (files, chars) => recorded.push([files, chars]),
        },
      }),
    );
    expect(outcome.refused).toBeNull();
    expect(outcome.text).toContain('NOT exhaustive (file-limit)');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.[0]).toBe(1);
    expect(recorded[0]?.[1]).toBeGreaterThan(0);
  });

  it('refuses a malformed symbol, a missing path and an unknown callee symbol', () => {
    const repository = fixture();
    const badSymbol = dispatchTool(
      { name: 'find_callers', arguments: { symbol: 'rate.*' } },
      lookupContext(repository),
    );
    expect(badSymbol.refused).toBe('invalid symbol');
    expect(badSymbol.text).toContain('single identifier');

    const missing = dispatchTool(
      { name: 'find_callers', arguments: {} },
      lookupContext(repository),
    );
    expect(missing.refused).toBe('no symbol');
    expect(missing.text).toContain('find_callers needs a symbol');

    const noPath = dispatchTool({ name: 'find_callees', arguments: {} }, lookupContext(repository));
    expect(noPath.refused).toBe('no path');
    expect(noPath.text).toContain('find_callees needs a path');

    const absent = dispatchTool(
      { name: 'find_callees', arguments: { path: 'src/missing.ts' } },
      lookupContext(repository),
    );
    expect(absent.refused).toBe('absent');
    expect(absent.text).toContain('is not in this repository');

    const unknown = dispatchTool(
      { name: 'find_callees', arguments: { path: 'src/rate.ts', symbol: 'nope' } },
      lookupContext(repository),
    );
    expect(unknown.refused).toBe('symbol not found');
    expect(unknown.text).toContain('no declaration named "nope"');
  });

  it('accepts find_callees for a whole file when no symbol is given', () => {
    const outcome = dispatchTool(
      { name: 'find_callees', arguments: { path: 'src/rate.ts' } },
      lookupContext(fixture()),
    );
    expect(outcome.refused).toBeNull();
    expect(outcome.text).toContain('in the whole file');
    expect(outcome.text).toContain('rate() [declared in src/rate.ts:1]');
  });

  it('caps call lookups per group and keeps the counters in the ledger', () => {
    const budget = new AgentBudget({ maxCallLookups: 1, maxToolCalls: 9 });
    expect(budget.takeToolCall('find_callers').ok).toBe(true);
    expect(budget.report().callLookups).toBe(1);
    const refused = budget.takeToolCall('find_callees');
    expect(refused.ok).toBe(false);
    expect(refused.ok === false ? refused.reason : '').toContain('1-call-lookup budget');
    expect(budget.policy().maxCallScanFiles).toBe(DEFAULT_CALL_SCAN_FILES);
    expect(budget.policy().maxCallScanChars).toBe(DEFAULT_CALL_SCAN_CHARS);
    budget.recordCallScan(2, 55);
    expect(budget.report().callScanFiles).toBe(2);
    expect(budget.report().callScanChars).toBe(55);
  });

  it('the review agent runs a caller lookup before filing, with the scan recorded in its ledger', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-call-graph-'));
    created.push(root);
    writeTree(root, { 'src/rate.ts': RATE_TS, 'src/app.ts': APP_TS });
    const repository = new DirectoryRepository({
      root,
      changed: new Map([['src/rate.ts', RATE_TS]]),
    });
    const prompts: string[] = [];
    const offered: string[][] = [];
    let round = 0;
    const provider: LLMProvider = {
      name: 'scripted',
      model: 'scripted-1',
      async healthCheck() {
        return true;
      },
      async complete() {
        return result('{"remove": []}');
      },
      async completeWithTools(prompt: string, tools: ToolDefinition[]) {
        prompts.push(prompt);
        offered.push(tools.map((tool) => tool.name));
        round += 1;
        if (round === 1) {
          return result('Reading the callers.', [
            { name: 'find_callers', arguments: JSON.stringify({ symbol: 'rate' }) },
          ]);
        }
        if (round === 2) {
          return result('Filing the caller-visible defect.', [
            {
              name: 'file_comment',
              arguments: JSON.stringify({
                comments: [
                  {
                    path: 'src/rate.ts',
                    content: 'rate doubles its input, and charge adds one to that doubled value.',
                    existing_code: 'return x * 2;',
                    category: 'bug',
                    severity: 'medium',
                  },
                ],
              }),
            },
            { name: 'task_done', arguments: JSON.stringify({ reviewed: ['src/rate.ts'] }) },
          ]);
        }
        return result('Done.');
      },
    };
    function result(
      content: string,
      calls: ReadonlyArray<{ name: string; arguments: string }> = [],
    ): CompletionResult {
      return {
        content,
        model: 'scripted-1',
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
    const outcome = await new ReviewAgent(provider, {
      filter: false,
      limits: { maxRounds: 2 },
    }).review({
      repository,
      changedPaths: ['src/rate.ts'],
    });
    expect(offered[0]).toContain('find_callers');
    expect(offered[0]).toContain('find_callees');
    expect(offered[1]).toEqual(['file_comment', 'task_done']);
    expect(prompts[1]).toContain('Callers of "rate"');
    expect(prompts[1]).toContain('src/app.ts:4 [call, in charge]');
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.callLookups).toBe(1);
    expect(outcome.ledger.callScanFiles).toBe(2);
    expect(outcome.ledger.callScanChars).toBeGreaterThan(0);
  });
});

function repositoryWith(
  files: Record<string, string>,
  limits?: { maxFileChars?: number },
): ReviewRepository {
  const root = mkdtempSync(join(tmpdir(), 'agent-call-graph-'));
  created.push(root);
  writeTree(root, files);
  return new DirectoryRepository({
    root,
    changed: new Map(),
    ...(limits === undefined ? {} : { limits }),
  });
}

describe('the lexical scan masks comments and string bodies without hiding template code', () => {
  // Every `rate(n)` below sits inside a comment or a string body, except the calls on lines 8, 9 and 11. A scanner
  // that reports a name in prose or in a message is the false positive that makes a caller list not worth reading.
  const SYNTAX_TS = [
    '// rate(1) in a line comment with trailing characters',
    '/* block rate(2)',
    '   still block rate(3) */ const open = 1;',
    "const single = 'it\\'s rate(4)';",
    'const double = "quote \\" rate(5)";',
    'const template = `plain rate(6)`;',
    'const escaped = `a \\` rate(7)`;',
    'const interp = `Total: ${rate(8)} and ${ {a: rate(9)}.a }`;',
    'const nested = `a ${`b ${rate(10)}`} c rate(11)`;',
    "const broken = 'unterminated rate(12);",
    'const calls = rate(13);',
  ].join('\n');

  const PY_DOC = [
    'def spec():',
    '    """A rate(1) docstring',
    '    still rate(2) docstring"""',
    "    x = 'rate(3)'",
    '    y = "rate(4)"',
    '    # rate(5) comment',
    '    return rate(6)',
    '',
    'def doc2():',
    "    '''single rate(7)",
    "    quotes rate(8)'''",
    '    return 0',
  ].join('\n');

  const GO_SRC = [
    'package main',
    'const raw = `rate(1)`',
    'var c = rate(2)',
    'func main() {}',
  ].join('\n');

  const C_SRC = ['#include <rate.h>', 'int x = rate(1);'].join('\n');

  it('masks comments, escaped strings and template text while keeping interpolated calls visible', () => {
    const repository = repositoryWith({ 'src/syntax.ts': SYNTAX_TS });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits.map((hit) => [`${hit.path}:${String(hit.line)}`, hit.kind])).toEqual([
      ['src/syntax.ts:8', 'call'],
      ['src/syntax.ts:9', 'call'],
      ['src/syntax.ts:11', 'call'],
    ]);
    expect(lookup.coverage.exhaustive).toBe(true);
  });

  it('masks Python triple-quoted strings, ordinary strings and hash comments', () => {
    const repository = repositoryWith({ 'src/doc.py': PY_DOC });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits.map((hit) => `${hit.path}:${String(hit.line)}`)).toEqual(['src/doc.py:7']);
    expect(lookup.hits[0]?.enclosing).toBe('spec');
  });

  it('keeps a Go raw string literal masked and a plain call visible', () => {
    const repository = repositoryWith({ 'main.go': GO_SRC });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits.map((hit) => hit.line)).toEqual([3]);
    const packageName = findCallersIn(repository, 'main');
    expect(packageName.ok).toBe(true);
    if (!packageName.ok) return;
    expect(packageName.hits).toEqual([]);
  });

  it('skips include, using and require lines as bindings rather than uses', () => {
    const c = findCallersIn(repositoryWith({ 'src/io.c': C_SRC }), 'rate');
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.hits.map((hit) => hit.line)).toEqual([2]);

    const cs = findCallersIn(
      repositoryWith({ 'src/alias.cs': 'using rate = System.Int32;\n' }),
      'rate',
    );
    expect(cs.ok).toBe(true);
    if (!cs.ok) return;
    expect(cs.hits).toEqual([]);

    const js = findCallersIn(
      repositoryWith({ 'src/req.js': "require('./rate.js');\nrate(1);\n" }),
      'rate',
    );
    expect(js.ok).toBe(true);
    if (!js.ok) return;
    expect(js.hits.map((hit) => hit.line)).toEqual([2]);

    const ts = findCallersIn(
      repositoryWith({
        'src/re.ts':
          "export { rate } from './rate.js';\nexport * from './rate.js';\nconst a = rate(1);\n",
      }),
      'rate',
    );
    expect(ts.ok).toBe(true);
    if (!ts.ok) return;
    expect(ts.hits.map((hit) => hit.line)).toEqual([3]);
  });

  it('treats a listed path the reader cannot open as an incomplete scan, not as absence', () => {
    const base = fixture();
    const repository: ReviewRepository = {
      changedPaths: () => base.changedPaths(),
      diffOf: (path) => base.diffOf(path),
      readFile: (path) => (path === 'src/ghost.ts' ? null : base.readFile(path)),
      search: (query, options) => base.search(query, options),
      listFiles: () => [...base.listFiles(), 'src/ghost.ts'],
    };
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toHaveLength(4);
    expect(lookup.coverage).toMatchObject({
      filesScanned: 3,
      filesEligible: 4,
      exhaustive: false,
      reason: 'truncated-read',
    });
  });

  it('names a member declaration as the enclosing scope of a call to a method', () => {
    const repository = repositoryWith({
      'src/charger.ts': [
        'export class Charger {',
        '  rate(x: number): number {',
        '    return x * 2;',
        '  }',
        '}',
        'export function run(): number {',
        '  const c = new Charger();',
        '  return c.rate(3);',
        '}',
      ].join('\n'),
    });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toEqual([
      {
        path: 'src/charger.ts',
        line: 8,
        text: 'return c.rate(3);',
        kind: 'call',
        enclosing: 'run',
      },
    ]);
    const text = formatCallerLookup(lookup);
    expect(text).toContain('src/charger.ts:8 [call, in run]');
  });
});

describe('a callee lookup skips keywords, declarations and duplicates and says when the scan stopped', () => {
  const FLOW_TS = [
    'export function helper(x: number): number {',
    '  if (x > 0) {',
    '    return helper(x - 1) + helper(x - 2);',
    '  }',
    '  return 0;',
    '}',
    'export function quiet(): number {',
    '  return 1;',
    '}',
  ].join('\n');

  it('skips the declaration line, control-flow keywords and repeated calls on one line', () => {
    const repository = repositoryWith({ 'src/flow.ts': FLOW_TS });
    const lookup = findCalleesIn(repository, 'src/flow.ts', 'helper');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toEqual([
      { symbol: 'helper', path: 'src/flow.ts', line: 3, declaredAtLine: 1 },
    ]);
    expect(formatCalleeLookup(lookup)).toContain('line 3: helper() [declared in src/flow.ts:1]');
  });

  it('renders an empty scope explicitly and says when the read was truncated', () => {
    const repository = repositoryWith({ 'src/flow.ts': FLOW_TS });
    const empty = findCalleesIn(repository, 'src/flow.ts', 'quiet');
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    expect(empty.hits).toEqual([]);
    expect(formatCalleeLookup(empty)).toContain('No calls found in that scope.');

    const truncated = findCalleesIn(
      repositoryWith({ 'src/flow.ts': FLOW_TS }, { maxFileChars: 30 }),
      'src/flow.ts',
    );
    expect(truncated.ok).toBe(true);
    if (!truncated.ok) return;
    expect(truncated.scope).toBeNull();
    expect(truncated.coverage).toMatchObject({ exhaustive: false, reason: 'truncated-read' });
    expect(formatCalleeLookup(truncated)).toContain('in the whole file');
    expect(formatCalleeLookup(truncated)).toContain('NOT exhaustive (truncated-read)');
  });
});

describe('the remaining lexical edges keep their reported coverage and rendering honest', () => {
  it('renders a non-exhaustive empty caller scan as unresolved rather than absent', () => {
    const repository = repositoryWith({
      'src/a.ts': 'export const one = 1;\n',
      'src/b.ts': 'export const two = 2;\n',
    });
    const lookup = findCallersIn(repository, 'missing', { maxFiles: 1 });
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toEqual([]);
    const text = formatCallerLookup(lookup);
    expect(text).toContain('NOT exhaustive (file-limit)');
    expect(text).toContain('scan was not exhaustive');
  });

  it('renders a top-level reference without an enclosing scope', () => {
    const repository = repositoryWith({ 'src/top.js': 'rate(1);\n' });
    const lookup = findCallersIn(repository, 'rate');
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.hits).toHaveLength(1);
    expect(lookup.hits[0]?.enclosing).toBeNull();
    expect(formatCallerLookup(lookup)).toContain('src/top.js:1 [call]');
  });

  it('picks the innermost of two enclosing declarations and the first of two same-name members', () => {
    const repository = repositoryWith({
      'src/nested.ts': [
        'export class Service {',
        '  run(): number {',
        '    return this.rate(1);',
        '  }',
        '  rate(x: number): number {',
        '    return x;',
        '  }',
        '}',
      ].join('\n'),
      'src/two.ts': [
        'class Fast {',
        '  rate(x: number): number { return x; }',
        '}',
        'class Slow {',
        '  rate(x: number): number { return x + 1; }',
        '}',
      ].join('\n'),
    });
    const nested = findCallersIn(repository, 'rate');
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    const nestedHit = nested.hits.find((hit) => hit.path === 'src/nested.ts');
    expect(nestedHit?.enclosing).toBe('run');

    const duplicate = findCalleesIn(repository, 'src/two.ts', 'rate');
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) return;
    expect(duplicate.scope).toEqual({ symbol: 'rate', startLine: 2, endLine: 2 });
  });
});
