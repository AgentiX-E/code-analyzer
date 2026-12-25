/**
 * **As a researcher, I read the reading-agent arm and its repository route from the committed Martian artifacts.**
 * (capability #164)
 *
 * A dispatch with `agent: on` records the arm it built and where its files came from: `agentArm` carries the
 * `martian-agent` tag, the option set and the counters (checkouts, checkout failures, pull requests with no
 * repository), and the field record built from the run carries `configuration.agent` into the board it publishes.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const FIELD_CLI = join(ROOT, 'scripts', 'martian-field.mjs');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-agent.json');
const FIELD = join(ROOT, 'benchmarks', 'martian-field-agent.json');

interface HarnessRecord {
  configuration: { agent: string; emission: string; scope: string; laneSet: string };
  agentArm: {
    options: { tag: string; maxFindingsPerFile: number; limits: { maxRounds: number } };
    counters: {
      pulls: number;
      toolCalls: number;
      draftsFiled: number;
      filtered: number;
      checkouts: number;
      checkoutFailures: number;
      noRepository: number;
    };
  };
}

interface FieldRecord {
  configuration: { agent: string };
  route: { ours: string };
  corpus: { pullRequests: number; goldens: number };
  rows: Array<{ tool: string; f1: number; candidates: number; isOurs: boolean }>;
}

function runCheck(path: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [FIELD_CLI, '--check', path], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failed.status ?? 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

describe('the reading agent arm is recorded with its repository route', () => {
  it('records the arm, its tag and the checkout route on the committed harness artifact', () => {
    const harness = JSON.parse(readFileSync(HARNESS, 'utf8')) as HarnessRecord;
    expect(harness.configuration).toMatchObject({
      agent: 'on',
      emission: 'shipped',
      scope: 'pull-request',
      laneSet: 'shipped',
    });
    expect(harness.agentArm.options.tag).toBe('martian-agent');
    expect(harness.agentArm.options.maxFindingsPerFile).toBe(3);
    expect(harness.agentArm.options.limits.maxRounds).toBe(4);
    expect(harness.agentArm.counters).toMatchObject({
      pulls: 50,
      draftsFiled: 279,
      filtered: 2,
      checkouts: 49,
      checkoutFailures: 0,
      noRepository: 0,
    });
    expect(harness.agentArm.counters.toolCalls).toBeGreaterThan(0);
  });

  it('carries the arm into the field record and passes the record check', () => {
    const result = runCheck(FIELD);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('MARTIAN-FIELD ok: 1 rows, 173 goldens');
    const field = JSON.parse(readFileSync(FIELD, 'utf8')) as FieldRecord;
    expect(field.configuration.agent).toBe('on');
    expect(field.corpus).toMatchObject({ pullRequests: 50, goldens: 173 });
    expect(field.route.ours).toBe('our engine reading the diff');
    const ours = field.rows.find((row) => row.isOurs)!;
    expect(ours.tool).toBe('agentix-e');
    expect(ours.f1).toBeCloseTo(0.381, 3);
    expect(ours.candidates).toBe(247);
  });

  it('refuses a field record whose row disagrees with its own counts', () => {
    const field = JSON.parse(readFileSync(FIELD, 'utf8')) as FieldRecord;
    field.rows[0]!.f1 = 0.9;
    const dir = mkdtempSync(join(tmpdir(), 'field-agent-tamper-'));
    const path = join(dir, 'field.json');
    writeFileSync(path, JSON.stringify(field));
    const result = runCheck(path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('agentix-e: recorded f1 0.9 disagrees with its own counts');
  });
});
