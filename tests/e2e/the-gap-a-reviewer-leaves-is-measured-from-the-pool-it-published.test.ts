/**
 * **As a researcher, I see which reference goldens each reviewer can reach and the shapes left over - offline, with a
 * refusal on any corpus that disagrees with its matrix.**
 *
 * R-263 showed the ranking and cap were not the remaining loss; this case builds a tiny pool matrix beside a golden
 * corpus with the corpus's own categories, and checks the generation-gap script prints the partition, writes a record CI
 * can re-derive, refuses a drifted copy, and renders the byte-checked page that lists the competitor-only misses.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/martian-generation-gap.mjs';
const PAGE = 'scripts/martian-generation-gap-page.mjs';

const poolRow = (overrides: Record<string, unknown>) => ({
  i: 0,
  text: 'comment',
  path: 'src/a.ts',
  line: 1,
  lane: 'security',
  severity: 'High',
  severityRank: 3,
  score: 0.9,
  evidence: { agreement: 1 },
  emitted: true,
  arrival: 0,
  pathCrowding: 0,
  matches: [],
  unanswered: 0,
  ...overrides,
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'martian-generation-gap-e2e-'));
  const goldensDir = join(dir, 'golden_comments');
  mkdirSync(goldensDir, { recursive: true });
  const matrix = {
    version: 'judge-matrix-v1',
    measuredAt: '2026-12-15',
    judge: {
      model: 'deepseek-chat',
      endpoint: 'https://api.deepseek.com/v1',
      prompt: 'step3_judge_comments',
    },
    prs: {
      'https://github.com/o/r/pull/1': {
        goldens: 3,
        tools: {
          'agentix-e': {
            ranked: true,
            rows: [
              poolRow({ i: 0, lane: 'security', matches: [0] }),
              poolRow({ i: 1, lane: 'security', matches: [1], emitted: false }),
              poolRow({ i: 2, lane: 'architecture', matches: [] }),
            ],
          },
          'open-code-review-deepseek': {
            ranked: false,
            rows: [
              poolRow({
                i: 0,
                lane: '',
                severityRank: null,
                score: null,
                evidence: null,
                matches: [0, 2],
              }),
            ],
          },
        },
      },
      'https://github.com/o/r/pull/2': {
        goldens: 1,
        tools: {
          'agentix-e': { ranked: true, rows: [poolRow({ i: 0, lane: 'testing', matches: [] })] },
          'open-code-review-deepseek': {
            ranked: false,
            rows: [
              poolRow({
                i: 0,
                lane: '',
                severityRank: null,
                score: null,
                evidence: null,
                matches: [],
              }),
            ],
          },
        },
      },
    },
  };
  writeFileSync(
    join(goldensDir, 'r.json'),
    JSON.stringify([
      {
        url: 'https://github.com/o/r/pull/1',
        pr_title: 'first',
        comments: [
          { comment: 'covered by both', severity: 'High', category: 'bug' },
          { comment: 'only our capped pool reaches', severity: 'Low', category: 'doc_defect' },
          { comment: 'only the rival reaches', severity: 'Medium', category: 'style' },
        ],
      },
      {
        url: 'https://github.com/o/r/pull/2',
        pr_title: 'second',
        comments: [{ comment: 'neither reaches', severity: 'Critical', category: 'security' }],
      },
    ]),
  );
  const matrixPath = join(dir, 'pool-matrix.json');
  writeFileSync(matrixPath, `${JSON.stringify(matrix, null, 2)}\n`);
  return { dir, matrix: matrixPath, goldens: goldensDir, json: join(dir, 'gap.json') };
}

function run(args: string[]): { stdout: string; status: number } {
  try {
    const stdout = execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
    return { stdout, status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      status: failure.status ?? 1,
    };
  }
}

describe('a generation gap prices what each pool reaches and what it leaves over', () => {
  it('prints the partition, the lane table and the miss categories, and writes the record', () => {
    const files = fixture();
    const { stdout, status } = run([
      files.matrix,
      '--goldens',
      files.goldens,
      '--json',
      files.json,
    ]);
    expect(status).toBe(0);
    expect(stdout).toContain('2 pull requests');
    expect(stdout).toContain('4 goldens');
    expect(stdout).toContain('both 1');
    expect(stdout).toContain('ours-only 1');
    expect(stdout).toContain('competitor-only 1');
    expect(stdout).toContain('neither 1');

    const record = JSON.parse(readFileSync(files.json, 'utf8')) as {
      version: string;
      corpus: { pullRequests: number; goldens: number };
      tools: { ours: string; competitor: string };
      coverage: {
        ours: { poolReachable: number; emittedScored: number; cappedOnly: number };
        competitor: { poolReachable: number; emittedScored: number };
        partition: { both: number; oursOnly: number; competitorOnly: number; neither: number };
      };
      categories: { category: string; goldens: number; competitorOnly: number }[];
      misses: { competitorOnly: { text: string; category: string }[]; neither: { text: string }[] };
    };
    expect(record.version).toBe('martian-generation-gap-v1');
    expect(record.corpus).toEqual({ pullRequests: 2, goldens: 4 });
    expect(record.tools).toEqual({ ours: 'agentix-e', competitor: 'open-code-review-deepseek' });
    expect(record.coverage.ours).toMatchObject({
      poolReachable: 2,
      emittedScored: 1,
      cappedOnly: 1,
    });
    expect(record.coverage.competitor).toMatchObject({ poolReachable: 2, emittedScored: 1 });
    expect(record.coverage.partition).toEqual({
      both: 1,
      oursOnly: 1,
      competitorOnly: 1,
      neither: 1,
    });
    expect(record.categories.find((entry) => entry.category === 'style')).toMatchObject({
      goldens: 1,
      competitorOnly: 1,
    });
    expect(record.misses.competitorOnly.map((miss) => miss.text)).toEqual([
      'only the rival reaches',
    ]);
    expect(record.misses.neither.map((miss) => miss.text)).toEqual(['neither reaches']);
  });

  it('refuses a committed gap record that no longer follows from the matrix and corpus', () => {
    const files = fixture();
    expect(run([files.matrix, '--goldens', files.goldens, '--json', files.json]).status).toBe(0);
    const committed = JSON.parse(readFileSync(files.json, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      files.json,
      JSON.stringify({ ...committed, corpus: { pullRequests: 99, goldens: 99 } }),
    );
    const { stdout, status } = run([
      files.matrix,
      '--goldens',
      files.goldens,
      '--json',
      files.json,
      '--check',
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('does not match the generation gap');
  });

  it('holds the scored counts to the published comparison and refuses a table that disagrees', () => {
    const files = fixture();
    const comparison = join(files.dir, 'pool-comparison.json');
    writeFileSync(
      comparison,
      JSON.stringify({
        rows: [
          { tool: 'agentix-e', tp: 1 },
          { tool: 'open-code-review-deepseek', tp: 1 },
        ],
      }),
    );
    expect(run([files.matrix, '--goldens', files.goldens, '--comparison', comparison]).status).toBe(
      0,
    );
    writeFileSync(
      comparison,
      JSON.stringify({
        rows: [
          { tool: 'agentix-e', tp: 2 },
          { tool: 'open-code-review-deepseek', tp: 1 },
        ],
      }),
    );
    const { stdout, status } = run([
      files.matrix,
      '--goldens',
      files.goldens,
      '--comparison',
      comparison,
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('different emissions');
  });

  it('refuses a golden corpus directory that does not exist', () => {
    const files = fixture();
    const { stdout, status } = run([files.matrix, '--goldens', join(files.dir, 'missing')]);
    expect(status).toBe(2);
    expect(stdout).toContain('does not exist');
  });

  it('draws a clickable page from the record and refuses one that drifted', () => {
    const files = fixture();
    expect(run([files.matrix, '--goldens', files.goldens, '--json', files.json]).status).toBe(0);
    const page = join(files.dir, 'martian-generation-gap.html');
    const drawn = execFileSync('node', [PAGE, '--from', files.json, '--out', page], {
      encoding: 'utf8',
    });
    expect(drawn).toContain('wrote');
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('Before generation');
    expect(html).toContain('4</b> goldens');
    expect(html).toContain('Before the cap');
    expect(html).toContain('only the rival reaches');
    expect(html).toContain('neither reaches');
    expect(html).toContain('martian-pool.html');
    expect(html).toContain('capability-register.html');
    expect(
      execFileSync('node', [PAGE, '--check', '--out', page, '--from', files.json], {
        encoding: 'utf8',
      }),
    ).toBe('');
    writeFileSync(page, `${html}<!-- edited -->`);
    let refused = false;
    try {
      execFileSync('node', [PAGE, '--check', '--out', page, '--from', files.json], {
        encoding: 'utf8',
      });
    } catch (error) {
      refused = true;
      expect(String((error as { stderr?: string }).stderr ?? '')).toContain('is not what');
    }
    expect(refused).toBe(true);
  });
});
