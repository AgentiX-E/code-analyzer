// The second OWASP tree, as a user story: "score the same engine on an independently labelled checkout, and tell me
// whether the released tree's number was a measurement or a coincidence".
//
// **This is the acceptance criterion for row 31 leaving `PART`.** The v1.2beta tag is a separate checkout: 2 740
// testcases whose code differs from released in all 2 740 files, its own `expectedresults-1.2beta.csv`, and its own
// `benchmark.properties`. The answer file labels the two trees identically (0 label differences), which is what makes
// it a real cross-check: the only variable is the code. This suite reads the real beta tree through the real pipeline
// and asserts (1) every vulnerable case is still found, (2) the published beta artifact is reproduced exactly, and
// (3) the precision gap is the named weak-cipher cases — the beta testcode hardcodes `DESEDE/ECB` in 76 cases the
// answer file calls safe, and reporting a real weak cipher is correct rather than a regression to be hidden.
//
// Skipped when `OWASP_BETA_CORPUS` is unset. The `.github/workflows/owasp-benchmark.yml` job downloads the pinned beta
// tag, sets the variable, and is where the published number is produced.

import { JavaProvider, buildCallSites, groupCaptures } from '@code-analyzer/analyzer';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { analyzeInterproceduralTaint } from '../../packages/intelligence/src/security/interprocedural-entry.js';
import {
  evaluateSecurityRules,
  type RuleSourceFile,
} from '../../packages/intelligence/src/security/rule-families.js';

import type { ParsedFile } from '@code-analyzer/shared';

const EXPECTED_RESULTS = 'expectedresults-1.2beta.csv';
const TESTCODE = 'src/main/java/org/owasp/benchmark/testcode';

interface Label {
  readonly name: string;
  readonly category: string;
  readonly vulnerable: boolean;
}

interface Scored {
  readonly name: string;
  readonly category: string;
  readonly vulnerable: boolean;
  readonly flagged: boolean;
  readonly rules: readonly string[];
}

function corpusRoot(): string | null {
  const configured = process.env['OWASP_BETA_CORPUS'];
  if (!configured) return null;
  if (existsSync(join(configured, EXPECTED_RESULTS)) && existsSync(join(configured, TESTCODE)))
    return configured;
  const nested = readdirSync(configured)
    .map((entry) => join(configured, entry))
    .find(
      (candidate) =>
        existsSync(join(candidate, EXPECTED_RESULTS)) && existsSync(join(candidate, TESTCODE)),
    );
  if (!nested)
    throw new Error(
      `no ${EXPECTED_RESULTS} under ${configured} — this suite scores the pinned beta tree`,
    );
  return nested;
}

function labels(root: string): Map<string, Label> {
  const out = new Map<string, Label>();
  for (const line of readFileSync(join(root, EXPECTED_RESULTS), 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const [name, category, vulnerable] = trimmed.split(',');
    if (!name || !category) continue;
    out.set(name.trim(), {
      name: name.trim(),
      category: category.trim(),
      vulnerable: (vulnerable ?? '').trim() === 'true',
    });
  }
  return out;
}

function configuration(root: string): readonly RuleSourceFile[] {
  const directory = join(root, 'src/main/resources');
  return readdirSync(directory)
    .filter((entry) => entry.endsWith('.properties'))
    .map((entry) => ({
      path: `src/main/resources/${entry}`,
      language: 'properties',
      text: readFileSync(join(directory, entry), 'utf8'),
    }));
}

function score(root: string, label: Label, config: readonly RuleSourceFile[]): Scored {
  const file = `${label.name}.java`;
  const code = readFileSync(join(root, TESTCODE, file), 'utf8');
  const provider = new JavaProvider();
  const captures = provider.parse(code, file) as Array<{ tag?: string }>;
  const grouped = groupCaptures(captures as Parameters<typeof groupCaptures>[0], file);
  const parsed = {
    filePath: file,
    language: 'java',
    symbols: grouped.symbols,
    references: grouped.references,
    scopeTree: grouped.scopeTree,
    ast: captures,
  } as unknown as ParsedFile;
  const extraction = new Map([
    [
      file,
      {
        sources: provider.extractTaintSources(code),
        sinks: provider.extractTaintSinks(code),
        sanitizers: provider.extractSanitizers(code),
        constants: provider.extractConstantFacts(code),
        returnLines: provider.extractReturnLines(code),
        conditionalRegions: provider.extractConditionalRegions(code),
        discardedValueRegions: provider.extractDiscardedValueRegions(code),
        scopeRegions: provider.extractScopeRegions(code),
        containerCalls: provider.extractContainerCalls(code),
      },
    ],
  ]);
  const callSites = buildCallSites([parsed], grouped.references);
  const result = analyzeInterproceduralTaint([parsed], callSites, extraction);
  const live = result.findings.filter((finding) => !finding.sanitized);
  const caseFile: RuleSourceFile = { path: file, language: 'java', text: code };
  const rules = evaluateSecurityRules([caseFile, ...config])
    .filter((finding) => finding.filePath === file)
    .map((finding) => finding.ruleId);
  return {
    name: label.name,
    category: label.category,
    vulnerable: label.vulnerable,
    flagged: live.length > 0 || rules.length > 0,
    rules,
  };
}

const ROOT = corpusRoot();

describe.skipIf(ROOT === null)('the second OWASP tree (v1.2beta)', () => {
  it('refuses to run on a corpus that is not the pinned 2 740 / 1 415 beta tree', () => {
    const all = labels(ROOT!);
    expect(all.size).toBe(2740);
    expect([...all.values()].filter((item) => item.vulnerable).length).toBe(1415);
  });

  it('finds every vulnerable case in every category — recall generalizes to an independent tree', () => {
    const all = labels(ROOT!);
    const config = configuration(ROOT!);
    const scored: Scored[] = [];
    for (const label of all.values()) scored.push(score(ROOT!, label, config));
    for (const category of [...new Set(scored.map((item) => item.category))].sort()) {
      const vulnerable = scored.filter((item) => item.category === category && item.vulnerable);
      expect(vulnerable.length, `${category} has a declared vulnerable set`).toBeGreaterThan(0);
      expect(vulnerable.filter((item) => item.flagged).length, `${category} recall`).toBe(
        vulnerable.length,
      );
    }
  });

  it('reproduces the published beta artifact exactly, not a bound below it', () => {
    const all = labels(ROOT!);
    const config = configuration(ROOT!);
    const scored: Scored[] = [];
    for (const label of all.values()) scored.push(score(ROOT!, label, config));
    const vulnerable = scored.filter((item) => item.vulnerable);
    const safe = scored.filter((item) => !item.vulnerable);
    const artifact = JSON.parse(
      readFileSync(join(process.cwd(), 'benchmarks/owasp-benchmark-beta.json'), 'utf8'),
    ) as {
      corpus: {
        tree: string;
        expectedFile: string;
        expectedResultsSha256: string;
        cases: number;
        vulnerable: number;
      };
      overall: { truePositives: number; falsePositives: number };
    };
    expect(artifact.corpus.tree).toBe('beta');
    expect(artifact.corpus.expectedFile).toBe(EXPECTED_RESULTS);
    expect(artifact.corpus.cases).toBe(scored.length);
    expect(artifact.corpus.vulnerable).toBe(vulnerable.length);
    expect(vulnerable.filter((item) => item.flagged).length).toBe(artifact.overall.truePositives);
    expect(safe.filter((item) => item.flagged).length).toBe(artifact.overall.falsePositives);
  });

  it('names the precision gap: beta hardcodes DESEDE/ECB in safe-labelled crypto cases', () => {
    const all = labels(ROOT!);
    const config = configuration(ROOT!);
    const cryptoFalsePositives: Scored[] = [];
    for (const label of all.values()) {
      if (label.category !== 'crypto' || label.vulnerable) continue;
      const item = score(ROOT!, label, config);
      if (item.flagged && item.rules.includes('weak-cipher')) cryptoFalsePositives.push(item);
    }
    // 76 of 116 safe crypto cases: the answer file calls them safe but the beta code uses a weak cipher.
    expect(cryptoFalsePositives.length).toBe(76);
    for (const name of ['BenchmarkTest00058', 'BenchmarkTest00126', 'BenchmarkTest00209']) {
      expect(cryptoFalsePositives.map((item) => item.name)).toContain(name);
    }
  });
});
