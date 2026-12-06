/**
 * **A derived step that throws on a corpus it cannot score fails the whole benchmark run.** The Martian dispatch of
 * R-218 succeeded in the core benchmark - it published a genuine, non-degenerate competitor file arm (210 findings,
 * 48 paired pull requests) - but the `aacr-file-cut-table` step threw because the artifact carried no
 * `rankedFindings[].fileLevelGoldens`. That is not an artifact that predates the instrument: `file_semantic_judge=on`
 * was requested, and the instrument filed zero verdicts because **every Martian golden carries `path: null`**, so the
 * file-level planner grouped no files and asked the judge nothing. Two different facts - "instrument not applicable to
 * this corpus" and "artifact too old to carry the instrument" - were folded into one throw, and the run went red over a
 * derived table.
 *
 * The honest outcome is a **named non-applicability**: the step publishes a JSON that says why no cut can be priced,
 * with `rows: []` so the workflow's `for (const r of t.rows)` line is a no-op, and exits green. It must still refuse an
 * artifact that genuinely predates the instrument (`file_semantic_judge` never on), because scoring that would print
 * pairwise verdicts under the file-shaped protocol's name. This suite registers both decisions.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-file-cut-table.mjs');

const finding = (fileLevelGoldens?: number[]) => ({
  pr: 'https://github.com/x/y/pull/1',
  path: 'src/a.ts',
  score: 0.9,
  features: { grounded: true },
  ...(fileLevelGoldens === undefined ? {} : { fileLevelGoldens }),
});

function run(artifact: object): { out: string; code: number } {
  const dir = mkdtempSync(join(tmpdir(), 'cut-table-'));
  const path = join(dir, 'artifact.json');
  writeFileSync(path, JSON.stringify(artifact));
  try {
    const out = execFileSync('node', [SCRIPT, path, '--json'], { encoding: 'utf8', cwd: ROOT });
    return { out, code: 0 };
  } catch (error) {
    const e = error as { status?: number; stdout?: string };
    return { out: String(e.stdout ?? ''), code: Number(e.status ?? 1) };
  }
}

const base = {
  measuredAt: '2026-12-06',
  configuration: { fileSemanticJudge: true },
  scoring: {
    fileSemantic: {
      fileLevelJudge: { calls: 0, files: 0 },
      fileSemanticJudge: { calls: 0, files: 0 },
    },
  },
  fullEmission: { truePositives: 10, falseNegatives: 5 },
  rankedFindings: [finding(), finding()],
};

describe('the cut table names the corpus it cannot score', () => {
  it('publishes a named non-applicability, not a throw, when the judge ran but filed no verdicts', () => {
    const { out, code } = run(base);
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed.rows).toEqual([]);
    expect(String(parsed.notApplicable)).toMatch(
      /no golden file paths|file.level judge|no verdict/i,
    );
  });

  it('still refuses an artifact that predates the instrument', () => {
    const predates = {
      ...base,
      configuration: { fileSemanticJudge: false },
      scoring: { fileSemantic: {} },
    };
    const { code } = run(predates);
    expect(code).not.toBe(0);
  });
});
