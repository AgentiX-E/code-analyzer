/**
 * **As a reader, the two-arm board names the model of both arms from the artifacts themselves, and an arm that produced
 * no row prints its own reason instead of a zero.** (R-348, §151.6 — registered as #41)
 *
 * `scripts/competitor-board.mjs` is the page that prints *two reviewers, one model, one judge, one set of goldens*. The
 * claim is only checkable if the model cell is read from the artifact and never inferred, so this case runs the real
 * generator over a scratch workspace holding artifacts that record the model on both rows, over one that does not, and
 * over one whose competitor arm produced no row at all; then it re-reads the committed board against the committed
 * artifacts with `--check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');
const GENERATOR = join(ROOT, 'scripts', 'competitor-board.mjs');

/** One arm as the board record writes it; every field is read from the artifact, never inferred. */
type BoardArm = {
  arm?: string;
  model?: string | null;
  endpoint?: string;
  tool?: string;
  measured?: boolean;
  reason?: string;
  f1?: number;
};

type Board = { board: string; judge?: string; arms: BoardArm[] };

function runBoard(
  cwd: string,
  args: string[] = [],
): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(
      process.execPath,
      [join(cwd, 'scripts', 'competitor-board.mjs'), ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      status: failure.status ?? 1,
    };
  }
}

/** A scratch root holding a copy of the generator and the three artifacts it reads. */
function workspace(artifacts: { aacr: unknown; martian: unknown; profile?: unknown }): {
  dir: string;
  json: string;
  html: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'competitor-board-e2e-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'benchmarks'), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'competitor-board.mjs'), readFileSync(GENERATOR, 'utf8'));
  writeFileSync(join(dir, 'benchmarks', 'aacr-bench.json'), JSON.stringify(artifacts.aacr));
  writeFileSync(join(dir, 'benchmarks', 'martian-bench.json'), JSON.stringify(artifacts.martian));
  if (artifacts.profile !== undefined)
    writeFileSync(
      join(dir, 'benchmarks', 'martian-profile.json'),
      JSON.stringify(artifacts.profile),
    );
  return {
    dir,
    json: join(dir, 'benchmarks', 'competitor-board.json'),
    html: join(dir, 'docs', 'competitor-board.html'),
  };
}

function artifact({
  ourModel,
  competitor,
}: {
  ourModel?: string;
  competitor?: Record<string, unknown>;
}) {
  return {
    corpus: 'synthetic two-arm corpus',
    measuredAt: '2026-12-25',
    route: 'our engine reading each pull request',
    judge: { model: 'deepseek-chat' },
    configuration: ourModel === undefined ? {} : { reviewer: { model: ourModel } },
    truePositives: 20,
    falseNegatives: 80,
    precision: 0.3,
    recall: 0.2,
    f1: 0.24,
    findings: 50,
    ...(competitor === undefined ? {} : { secondReviewer: competitor }),
  };
}

describe('the two-arm board names the model on both rows', () => {
  it('prints the model the artifacts recorded on both arms, so the model is not the difference', () => {
    const { dir, json, html } = workspace({
      aacr: artifact({
        ourModel: 'deepseek-chat',
        competitor: {
          tool: 'open-code-review',
          model: 'deepseek-chat',
          endpoint: 'https://api.deepseek.com/v1',
          precision: 0.31,
          recall: 0.22,
          f1: 0.26,
          findings: 40,
          mode: 'replay',
          comparable: true,
        },
      }),
      martian: artifact({
        competitor: { tool: 'open-code-review', mode: 'off', modeReason: 'not dispatched' },
      }),
    });
    const run = runBoard(dir);
    expect(run.status).toBe(0);
    const board = JSON.parse(readFileSync(json, 'utf8')) as { boards: Board[] };
    const aacr = board.boards.find((b) => b.board === 'AACR-Bench');
    expect(aacr?.arms.map((arm) => arm.model)).toEqual(['deepseek-chat', 'deepseek-chat']);
    const competitor = aacr?.arms.find((arm) => arm.arm === 'competitor');
    expect(competitor?.endpoint).toBe('https://api.deepseek.com/v1');
    expect(competitor?.tool).toBe('open-code-review');
    const page = readFileSync(html, 'utf8');
    expect(page.match(/<dt>model<\/dt><dd>deepseek-chat<\/dd>/gu)?.length).toBe(2);
  });

  it('says NOT_RECORDED for a row whose artifact did not record its model, rather than borrowing the judge name', () => {
    const { dir, json, html } = workspace({
      aacr: artifact({
        competitor: {
          tool: 'open-code-review',
          precision: 0.31,
          recall: 0.22,
          f1: 0.26,
          findings: 40,
          mode: 'replay',
          comparable: true,
        },
      }),
      martian: artifact({
        ourModel: 'deepseek-chat',
        competitor: { tool: 'open-code-review', mode: 'off', modeReason: 'not dispatched' },
      }),
    });
    expect(runBoard(dir).status).toBe(0);
    const board = JSON.parse(readFileSync(json, 'utf8')) as { boards: Board[] };
    const aacr = board.boards.find((b) => b.board === 'AACR-Bench');
    expect(aacr?.judge).toBe('deepseek-chat');
    expect(aacr?.arms.map((arm) => arm.model)).toEqual([null, null]);
    const page = readFileSync(html, 'utf8');
    expect(page).toContain('<dt>model</dt><dd><span class="nope">NOT_RECORDED</span></dd>');
    // **The judge's name is the judge's**, printed in the meta line and never in either arm's model cell.
    expect(page).toContain('judge <b>deepseek-chat</b>');
    // **Only the arm whose artifact recorded its model prints it** — the three cells above are two NOT_RECORDED and
    // one recorded, never four borrowed from the judge.
    expect(page.match(/<dt>model<\/dt><dd>deepseek-chat<\/dd>/gu)?.length).toBe(1);
    expect(
      page.match(/<dt>model<\/dt><dd><span class="nope">NOT_RECORDED<\/span><\/dd>/gu)?.length,
    ).toBe(2);
  });

  it('draws an arm with no row as NOT_MEASURED with its own reason and refuses a figure that moved', () => {
    const { dir, json, html } = workspace({
      aacr: artifact({
        ourModel: 'deepseek-chat',
        competitor: {
          tool: 'open-code-review',
          model: 'deepseek-chat',
          precision: 0.31,
          recall: 0.22,
          f1: 0.26,
          findings: 40,
          mode: 'replay',
          comparable: true,
        },
      }),
      martian: artifact({
        ourModel: 'deepseek-chat',
        competitor: {
          tool: 'open-code-review',
          mode: 'off',
          modeReason: 'the competitor arm was not dispatched in this run',
        },
      }),
    });
    expect(runBoard(dir).status).toBe(0);
    const board = JSON.parse(readFileSync(json, 'utf8')) as { boards: Board[] };
    const martian = board.boards.find((b) => b.board.startsWith('Martian'));
    expect(martian?.arms.map((arm) => arm.arm)).toEqual(['ours', 'competitor']);
    const competitor = martian?.arms.find((arm) => arm.arm === 'competitor');
    expect(competitor?.measured).toBe(false);
    expect(competitor?.model).toBeNull();
    expect(competitor?.reason).toBe('the competitor arm was not dispatched in this run');
    const page = readFileSync(html, 'utf8');
    expect(page).toContain('NOT_MEASURED');
    expect(page).toContain('the competitor arm was not dispatched in this run');

    // **A figure somebody edited by hand is not the recomputation**, and `--check` says so instead of passing.
    const tampered = JSON.parse(readFileSync(json, 'utf8')) as { boards: Board[] };
    tampered.boards[0]!.arms[0]!.f1 = 0.99;
    writeFileSync(json, `${JSON.stringify(tampered, null, 2)}\n`);
    const check = runBoard(dir, ['--check']);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('the committed figure is not this recomputation');
  });

  it('reproduces the committed board from the committed artifacts', () => {
    const run = runBoard(ROOT, ['--check']);
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('competitor-board --check ok · 2 boards');
  });
});
