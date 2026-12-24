// @code-analyzer — our Spring/JVM recovery arm is scored by the EMSE reading on analyzed applications
//
// The user story: a maintainer runs the published EMSE 2025 reading with our recovery arm and gets the same
// components/connections/endpoints P/R/F1 scored against the package's textual ground truth. This suite drives the
// CLI under tsx over a synthetic package whose `tool_comparison/analyzed_applications` holds one Spring Boot checkout:
// `--out` writes the recovery block, `--check` recomputes it byte for byte, `--assert` holds its arithmetic and bar
// verdict, a changed source file changes the reading, and a tampered recovery row is refused.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/emse-architecture-reading.mjs';
const scratch = mkdtempSync(join(tmpdir(), 'emse-recovery-e2e-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function write(root: string, relative: string, contents: string): void {
  const parts = relative.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    mkdirSync(directory, { recursive: true });
  }
  writeFileSync(join(directory, parts[parts.length - 1] as string), contents, 'utf8');
}

/** **A one-application package with one analyzed Spring Boot checkout.** */
function recoveryPackage(): { root: string; checkout: string } {
  const root = mkdtempSync(join(scratch, 'package-'));
  write(
    root,
    'tool_comparison/groundtruth_textual/demo.txt',
    [
      'Components:',
      'demo',
      'api',
      '',
      'Connections:',
      'demo -> api',
      '',
      'Endpoints:',
      'demo: "/hello"',
      '',
    ].join('\n'),
  );
  const processed = 'tool_comparison/results/recovery_correctness/processed_results';
  for (const tool of [
    'code2DFD',
    'Prophet',
    'RAD-source',
    'RAD',
    'MicroDepGraph',
    'attack-graph-generator',
    'microMiner',
  ]) {
    write(
      root,
      `${processed}/${tool}/demo-${tool}-processed.txt`,
      [
        'Components:',
        '/ demo',
        '/ api',
        'Connections:',
        '/ demo -> api',
        'Endpoints:',
        'FN(1) demo: "/hello"',
        '',
      ].join('\n'),
    );
  }
  const checkout = join(root, 'tool_comparison', 'analyzed_applications', 'Demo');
  write(checkout, 'demo/pom.xml', '<project><artifactId>demo</artifactId></project>\n');
  write(
    checkout,
    'demo/src/main/resources/application.properties',
    'spring.application.name=demo\n',
  );
  write(
    checkout,
    'demo/src/main/java/demo/DemoController.java',
    [
      'package demo;',
      '',
      '@RestController',
      'class DemoController {',
      '  private final RestTemplate restTemplate = new RestTemplate();',
      '  @GetMapping("/hello")',
      '  String hello() {',
      '    return restTemplate.getForObject("http://api:8080/status", String.class);',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  write(checkout, 'api/pom.xml', '<project><artifactId>api</artifactId></project>\n');
  write(checkout, 'api/src/main/resources/application.properties', 'spring.application.name=api\n');
  return { root, checkout };
}

function run(args: string[]) {
  const result = spawnSync('pnpm', ['exec', 'tsx', SCRIPT, ...args], {
    encoding: 'utf8',
    cwd: join(import.meta.dirname, '..', '..'),
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the EMSE 2025 reading scores our Spring recovery arm on analyzed applications', () => {
  it('writes, recomputes, asserts and invalidates a recovery reading', () => {
    const { root, checkout } = recoveryPackage();
    const out = join(scratch, 'reading.json');
    const written = run(['--corpus', root, '--out', out]);
    expect(written.status).toBe(0);
    expect(written.stdout).toContain('recovery P 100.00 % R 100.00 % F1 1.0000 vs bar 0.0000');
    const reading = JSON.parse(readFileSync(out, 'utf8'));
    expect(reading.recovery).toMatchObject({
      version: 'spring-service-recovery-v1',
      applications: 1,
      meetsBar: true,
    });
    expect(reading.recovery.components).toMatchObject({
      truePositives: 2,
      falseNegatives: 0,
      falsePositives: 0,
      f1: 1,
    });
    expect(reading.recovery.connections.f1).toBe(1);
    expect(reading.recovery.endpoints.f1).toBe(1);
    expect(reading.recovery.perApplication.map((row: { name: string }) => row.name)).toEqual([
      'demo',
    ]);
    expect(reading.recovery.delta).toMatchObject({
      componentsF1: 1,
      connectionsF1: 1,
      endpointsF1: 1,
      combinedF1: 1,
    });

    const checked = run(['--corpus', root, '--check', out]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');
    const asserted = run(['--corpus', root, '--assert', out]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('recovery P 100.00 % R 100.00 % F1 1.0000');
    expect(asserted.stdout).toContain('vs bar 0.0000 (+1.0000)');

    const tampered = join(scratch, 'tampered.json');
    const copy = JSON.parse(readFileSync(out, 'utf8'));
    copy.recovery.meetsBar = false;
    writeFileSync(tampered, JSON.stringify(copy));
    const refused = run(['--corpus', root, '--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('failed its own arithmetic');
    expect(refused.stderr).toContain('recovery bar verdict');

    write(
      checkout,
      'demo/src/main/java/demo/ExtraController.java',
      '@RestController\nclass ExtraController {\n  @GetMapping("/extra")\n  String extra() { return ""; }\n}\n',
    );
    const stale = run(['--corpus', root, '--check', out]);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain('is not the recomputation');
  });
});
