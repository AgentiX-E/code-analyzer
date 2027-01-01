// The user story: my system is polyglot across the eleven priority languages (Java, JavaScript, TypeScript,
// Python, Groovy, XML, YAML, JSON, Kotlin, Swift, ArkTS). I want one architecture map whose evidence every file can
// be reopened from, and a tampered byte in any of those languages refused. This walks the delivered CLI against the
// controlled six-repository workspace fixture in a scratch copy.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'architecture-multilingual');
const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

const scratch = mkdtempSync(join(tmpdir(), 'architecture-polyglot-e2e-'));
cpSync(join(FIXTURE, 'repos'), join(scratch, 'repos'), { recursive: true });

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface RunOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(args: readonly string[]): RunOutcome {
  const result = spawnSync(TSX, ['packages/cli/src/index.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const REPOS = ['web', 'orders', 'contracts', 'mobile', 'harmony', 'analytics'] as const;

function sourceArgs(): string[] {
  return REPOS.flatMap((repo) => ['--source', `atlas/${repo}=${join(scratch, 'repos', repo)}`]);
}

interface ExplorerDocument {
  readonly commit: string | null;
  readonly relations: readonly {
    readonly kind: string;
    readonly evidence: readonly {
      readonly repo: string;
      readonly path: string;
      readonly line?: number | null;
      readonly commit?: string;
      readonly contentSha256?: string;
    }[];
  }[];
}

describe('a polyglot workspace is mapped and every language is pinned and reopenable', () => {
  const htmlFile = join(scratch, 'atlas.html');
  const jsonFile = join(scratch, 'atlas.json');

  it('pins evidence across all eleven priority languages from the delivered CLI', () => {
    const outcome = runCli([
      'architecture',
      'explore',
      '--topology',
      join(FIXTURE, 'topology.json'),
      '-o',
      htmlFile,
      '--json',
      jsonFile,
      '--system-name',
      'atlas',
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    expect(outcome.stdout).toContain(`evidence 77/77 located at ${COMMIT}`);
    const explorer = JSON.parse(readFileSync(jsonFile, 'utf8')) as ExplorerDocument;
    expect(explorer.commit).toBe(COMMIT);
    const evidence = explorer.relations.flatMap((relation) => relation.evidence);
    expect(evidence.length).toBe(30);
    const paths = new Set(evidence.map((entry) => `${entry.repo}|${entry.path}`));
    for (const expected of [
      'atlas/web|src/checkout.ts',
      'atlas/web|src/cart-legacy.js',
      'atlas/web|package.json',
      'atlas/web|deploy/web.yaml',
      'atlas/orders|src/main/java/com/atlas/orders/OrderService.java',
      'atlas/orders|src/main/kotlin/com/atlas/orders/BillingClient.kt',
      'atlas/orders|build.gradle',
      'atlas/orders|src/main/resources/application.yaml',
      'atlas/contracts|schemas/order.json',
      'atlas/contracts|service.xml',
      'atlas/contracts|api/order-api.yaml',
      'atlas/mobile|Sources/Checkout/CheckoutClient.swift',
      'atlas/mobile|Sources/Checkout/OrderModels.swift',
      'atlas/harmony|entry/src/main/ets/pages/CheckoutPage.ets',
      'atlas/harmony|entry/src/main/ets/model/OrderModel.ets',
      'atlas/analytics|analytics/report.py',
      'atlas/analytics|analytics/ledger.py',
    ]) {
      expect(paths.has(expected), `missing evidence for ${expected}`).toBe(true);
    }
    const kinds = new Set(explorer.relations.map((relation) => relation.kind));
    for (const kind of ['http', 'event', 'schema', 'call', 'import']) {
      expect(kinds.has(kind), `missing relation kind ${kind}`).toBe(true);
    }
    for (const entry of evidence) {
      expect(entry.commit).toBe(COMMIT);
      expect(entry.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    const html = readFileSync(htmlFile, 'utf8');
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(html).toContain('CheckoutPage.ets');
    expect(html).toContain('OrderService.java');
  });

  it('reopens all polyglot evidence and refuses a tampered ArkTS byte', () => {
    const verified = runCli([
      'architecture',
      'verify',
      '--explorer',
      jsonFile,
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(verified.status, verified.stderr).toBe(0);
    expect(verified.stdout).toBe(`Architecture evidence: 77 entries reopenable at ${COMMIT}\n`);

    const target = join(
      scratch,
      'repos',
      'harmony',
      'entry',
      'src',
      'main',
      'ets',
      'pages',
      'CheckoutPage.ets',
    );
    const original = readFileSync(target, 'utf8');
    writeFileSync(target, `${original}\n`, 'utf8');
    const tampered = runCli([
      'architecture',
      'verify',
      '--explorer',
      jsonFile,
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(tampered.status).toBe(2);
    expect(tampered.stderr).toContain('content-sha256-mismatch');
    writeFileSync(target, original, 'utf8');
  });
});

describe('the checkouts supply a repository file inventory for lifecycle-aware drift', () => {
  it('writes every regular checkout file and refuses to invent one without checkouts', () => {
    const inventoryFile = join(scratch, 'atlas-inventory.json');
    const outcome = runCli([
      'architecture',
      'explore',
      '--topology',
      join(FIXTURE, 'topology.json'),
      '-o',
      join(scratch, 'atlas-inventory.html'),
      '--inventory',
      inventoryFile,
      '--system-name',
      'atlas',
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    const inventory = JSON.parse(readFileSync(inventoryFile, 'utf8')) as {
      readonly version: string;
      readonly files: readonly string[];
    };
    expect(inventory).toEqual({
      version: '1.0',
      files: [
        'atlas/analytics|analytics/ledger.py',
        'atlas/analytics|analytics/report.py',
        'atlas/contracts|api/order-api.yaml',
        'atlas/contracts|schemas/order.json',
        'atlas/contracts|service.xml',
        'atlas/harmony|entry/src/main/ets/model/OrderModel.ets',
        'atlas/harmony|entry/src/main/ets/pages/CheckoutPage.ets',
        'atlas/mobile|Sources/Checkout/CheckoutClient.swift',
        'atlas/mobile|Sources/Checkout/OrderModels.swift',
        'atlas/orders|build.gradle',
        'atlas/orders|src/main/java/com/atlas/orders/OrderService.java',
        'atlas/orders|src/main/kotlin/com/atlas/orders/BillingClient.kt',
        'atlas/orders|src/main/resources/application.yaml',
        'atlas/web|deploy/web.yaml',
        'atlas/web|package.json',
        'atlas/web|src/cart-legacy.js',
        'atlas/web|src/checkout.ts',
        'atlas/web|src/types/order.ts',
      ],
    });

    const refused = runCli([
      'architecture',
      'explore',
      '--topology',
      join(FIXTURE, 'topology.json'),
      '-o',
      join(scratch, 'atlas-no-inventory.html'),
      '--inventory',
      join(scratch, 'never-written.json'),
    ]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('--inventory requires --workspace or --source checkouts');
  });
});
