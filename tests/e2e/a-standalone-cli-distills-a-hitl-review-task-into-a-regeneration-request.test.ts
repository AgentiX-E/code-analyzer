// The user story (R-308): a terminal-only agent or CI step drives the HITL review loop without an
// MCP transport. It opens a review task from a `code-analyzer/hitl-snapshot/1` file through the
// shipped CLI, attaches an external annotation, a human answers `request-changes`, and the client
// reads the deterministic regeneration request back — byte-identical on every read and to the
// committed golden fixture — then opens revision 2 and sees the annotations migrate.
//
// This test spawns the real CLI entry (`packages/cli/src/index.ts` through tsx) against a real HTTP
// server with RBAC principals on TCP. Nothing is mocked.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createToolRegistry } from '@code-analyzer/mcp';
import { HitlService, createServer } from '@code-analyzer/server';
import type { ServerInstance } from '@code-analyzer/server';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const GOLDEN = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks', 'hitl-cli-golden.json'), 'utf8'),
) as Record<string, any>;

const servers: ServerInstance[] = [];
const scratchDirectories: string[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    try {
      await server.stop();
    } catch {
      // already closed by a failed assertion
    }
  }
  while (scratchDirectories.length > 0) {
    rmSync(scratchDirectories.pop()!, { recursive: true, force: true });
  }
});

async function startServer(): Promise<{ origin: string; server: ServerInstance }> {
  const service = new HitlService();
  const server = await createServer({
    registry: createToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      auth: {
        enabled: true,
        apiKeys: [],
        principals: [
          { apiKey: 'agent-key', id: 'agent:skill-lens', roles: ['ci-bot'] },
          { apiKey: 'reviewer-key', id: 'human:reviewer', roles: ['reviewer'] },
          { apiKey: 'viewer-key', id: 'human:viewer', roles: ['viewer'] },
        ],
      },
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as { server: { address(): { port: number } | null } };
  const address = app.server.address();
  const port = address ? address.port : server.config.port;
  return { origin: `http://127.0.0.1:${String(port)}`, server };
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: { serverUrl?: string; apiKey?: string }): Promise<CliResult> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv['CODE_ANALYZER_SERVER_URL'];
  delete childEnv['CODE_ANALYZER_API_KEY'];
  delete childEnv['CODE_ANALYZER_API_PREFIX'];
  if (env.serverUrl !== undefined) childEnv['CODE_ANALYZER_SERVER_URL'] = env.serverUrl;
  if (env.apiKey !== undefined) childEnv['CODE_ANALYZER_API_KEY'] = env.apiKey;
  const child = spawn(TSX, [join(ROOT, 'packages', 'cli', 'src', 'index.ts'), ...args], {
    cwd: ROOT,
    env: { ...childEnv, TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.tests.json') },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  return new Promise<CliResult>((resolve) => {
    child.on('error', (error) => {
      resolve({ status: null, stdout, stderr: `${stderr}${String(error)}` });
    });
    child.on('close', (code) => {
      resolve({ status: code, stdout, stderr });
    });
  });
}

function writeSnapshot(snapshot: unknown): string {
  const directory = mkdtempSync(join(tmpdir(), 'hitl-cli-e2e-'));
  scratchDirectories.push(directory);
  const file = join(directory, 'snapshot.json');
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return file;
}

function parseJson(result: CliResult, label: string): Record<string, any> {
  expect(result.status, `${label} stderr: ${result.stderr}`).toBe(0);
  return JSON.parse(result.stdout) as Record<string, any>;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function annotateArgs(taskId: string, input: Record<string, any>, extra: string[] = []): string[] {
  return [
    'hitl',
    'annotate',
    taskId,
    '--path',
    input['path'],
    '--start-line',
    String(input['startLine']),
    '--end-line',
    String(input['endLine']),
    '--quote',
    input['quote'],
    '--body',
    input['body'],
    ...extra,
  ];
}

describe('standalone CLI client for the HITL review task model', () => {
  it('opens, annotates and returns the golden regeneration request byte-identically', async () => {
    const { origin } = await startServer();
    const agent = { serverUrl: origin, apiKey: 'agent-key' };
    const snapshotPath = writeSnapshot(GOLDEN['snapshot']);
    const taskId = GOLDEN['taskId'] as string;

    const opened = parseJson(
      await runCli(['hitl', 'open', snapshotPath, '--format', 'json'], agent),
      'hitl open',
    );
    expect(opened['task']).toMatchObject(GOLDEN['expected']['task']);
    expect(opened['review']['reviewId']).toBe(taskId);
    expect(opened['changeSet']['id']).toBe(GOLDEN['expected']['regeneration']['changeSetId']);

    const annotation = GOLDEN['annotation'] as Record<string, any>;
    const annotated = parseJson(
      await runCli(
        annotateArgs(taskId, annotation, [
          '--suggestion',
          annotation['suggestion'],
          '--source',
          annotation['source'],
          '--format',
          'json',
        ]),
        agent,
      ),
      'hitl annotate',
    );
    for (const [key, value] of Object.entries(GOLDEN['expected']['annotation'])) {
      expect(annotated['annotation'][key]).toEqual(value);
    }

    const answer = await fetch(`${origin}/api/v1/hitl/tasks/${taskId}/answers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'reviewer-key' },
      body: JSON.stringify(GOLDEN['humanAnswer']),
    });
    expect(answer.status).toBe(201);

    const regeneration = await runCli(
      ['hitl', 'feedback', taskId, '--format', 'regeneration'],
      agent,
    );
    expect(regeneration.status, regeneration.stderr).toBe(0);
    const expectedText = GOLDEN['expected']['regeneration']['text'] as string;
    expect(regeneration.stdout).toBe(expectedText);
    expect(regeneration.stdout.endsWith('\n')).toBe(false);
    expect(sha256(regeneration.stdout)).toBe(GOLDEN['expected']['regenerationSha256']);

    const repeated = await runCli(['hitl', 'feedback', taskId, '--format', 'regeneration'], agent);
    expect(repeated.stdout).toBe(regeneration.stdout);

    const feedback = parseJson(
      await runCli(['hitl', 'feedback', taskId, '--format', 'json'], agent),
      'hitl feedback json',
    );
    expect(feedback['regeneration']).toEqual(GOLDEN['expected']['regeneration']);
    expect(feedback['task']['status']).toBe('answered');
    expect(feedback['task']['answer']['by']).toBe('human:reviewer');
    expect(feedback['task']['answer']['verdict']).toBe('request-changes');

    const summary = await runCli(['hitl', 'feedback', taskId], agent);
    expect(summary.status).toBe(0);
    expect(summary.stdout).toContain('task: cli-review-1 (answered, revision 1)');
    expect(summary.stdout).toContain('2 open / 2 total annotations');
    expect(summary.stdout).toContain('decision: request-changes by human:reviewer');
    expect(summary.stdout).toContain(expectedText);
  });

  it('migrates annotations into revision 2 and regenerates only from open annotations', async () => {
    const { origin } = await startServer();
    const agent = { serverUrl: origin, apiKey: 'agent-key' };
    await runCli(['hitl', 'open', writeSnapshot(GOLDEN['snapshot'])], agent);
    const annotation = GOLDEN['annotation'] as Record<string, any>;
    await runCli(annotateArgs('cli-review-1', annotation), agent);
    const answer = await fetch(`${origin}/api/v1/hitl/tasks/cli-review-1/answers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'reviewer-key' },
      body: JSON.stringify(GOLDEN['humanAnswer']),
    });
    expect(answer.status).toBe(201);

    const secondSnapshot = writeSnapshot(GOLDEN['revision2']['snapshot']);
    const revised = parseJson(
      await runCli(['hitl', 'open', secondSnapshot, '--format', 'json'], agent),
      'hitl open rev 2',
    );
    expect(revised['task']).toMatchObject(GOLDEN['revision2']['expected']['task']);
    const migrated = revised['review']['annotations'] as Array<Record<string, unknown>>;
    expect(migrated.map((entry) => entry['status'])).toEqual(['orphaned', 'carried']);
    expect(migrated[0]?.['orphanReason']).toBe('quote-missing');
    expect(migrated[1]?.['carriedFrom']).toBe('ann_2');

    const beforeFresh = parseJson(
      await runCli(['hitl', 'feedback', 'cli-review-2', '--format', 'json'], agent),
      'hitl feedback rev 2 before fresh',
    );
    expect(beforeFresh['regeneration']['annotations']).toEqual([]);
    expect(beforeFresh['regeneration']['revision']).toBe(2);

    const fresh = GOLDEN['revision2']['freshAnnotation'] as Record<string, any>;
    await runCli(annotateArgs('cli-review-2', fresh), agent);
    const regeneration = await runCli(
      ['hitl', 'feedback', 'cli-review-2', '--format', 'regeneration'],
      agent,
    );
    expect(regeneration.status, regeneration.stderr).toBe(0);
    expect(regeneration.stdout).toBe(GOLDEN['revision2']['expected']['regeneration']['text']);
    expect(sha256(regeneration.stdout)).toBe(GOLDEN['revision2']['expected']['regenerationSha256']);
    const feedback = parseJson(
      await runCli(['hitl', 'feedback', 'cli-review-2', '--format', 'json'], agent),
      'hitl feedback rev 2',
    );
    expect(feedback['regeneration']).toEqual(GOLDEN['revision2']['expected']['regeneration']);
  });

  it('refuses an unconfigured server, a viewer, a malformed snapshot and an unsupported format', async () => {
    const { origin, server } = await startServer();
    const snapshotPath = writeSnapshot(GOLDEN['snapshot']);

    const unconfigured = await runCli(['hitl', 'open', snapshotPath], {});
    expect(unconfigured.status).toBe(2);
    expect(unconfigured.stderr).toContain('HITL server is not configured');

    const viewer = await runCli(['hitl', 'open', snapshotPath], {
      serverUrl: origin,
      apiKey: 'viewer-key',
    });
    expect(viewer.status).toBe(1);
    expect(viewer.stderr).toContain('403 E_HITL_FORBIDDEN');

    const malformed = await runCli(['hitl', 'open', writeSnapshot({ title: 'x', files: [] })], {
      serverUrl: origin,
      apiKey: 'agent-key',
    });
    expect(malformed.status).toBe(2);
    expect(malformed.stderr).toContain('unsupported snapshot schema');

    const badFormat = await runCli(['hitl', 'feedback', 'any', '--format', 'yaml'], {
      serverUrl: origin,
      apiKey: 'agent-key',
    });
    expect(badFormat.status).toBe(2);
    expect(badFormat.stderr).toContain("unsupported format 'yaml'");
    expect(server.hitl.hub.list()).toHaveLength(0);
  });
});
