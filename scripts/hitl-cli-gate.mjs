#!/usr/bin/env node
/**
 * HITL CLI gate — the standalone terminal client reproduces the golden regeneration fixture.
 *
 * The user story (R-308): an agent or CI step without an MCP transport opens a review task from a
 * snapshot, attaches an external annotation, a human answers `request-changes`, and the client reads
 * the deterministic regeneration request back — then opens revision 2 and migrates the annotations.
 * This gate starts the real HTTP server with RBAC principals, drives the real CLI entry through tsx,
 * and compares the regeneration request and its exact text bytes with `benchmarks/hitl-cli-golden.json`.
 *
 * Usage:
 *   pnpm exec tsx --tsconfig tsconfig.tests.json scripts/hitl-cli-gate.mjs --out benchmarks/hitl-cli.json [--check]
 *
 * $0: no LLM, no network, no secret, no API key.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ToolRegistry } from '../packages/mcp/src/index.js';
import { createServer } from '../packages/server/src/http-server.js';
import { HitlService } from '../packages/server/src/hitl/service.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const GOLDEN_PATH = resolve(ROOT, 'benchmarks', 'hitl-cli-golden.json');

const AGENT_KEY = 'cli-agent-key';
const REVIEWER_KEY = 'cli-reviewer-key';
const VIEWER_KEY = 'cli-viewer-key';
const AGENT_ID = 'agent:skill-lens';
const REVIEWER_ID = 'human:reviewer';
const VIEWER_ID = 'human:viewer';

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/hitl-cli.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`HITL-CLI-GATE: ${message}`);
  process.exit(1);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Key-order-independent JSON so a field order change is not a false regression. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = canonical(value[key]);
    return sorted;
  }
  return value;
}

function sameJson(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

async function runCli(cliArgs, serverUrl, apiKey) {
  const child = spawn(TSX, [join(ROOT, 'packages', 'cli', 'src', 'index.ts'), ...cliArgs], {
    cwd: ROOT,
    env: {
      ...process.env,
      TSX_TSCONFIG_PATH: resolve(ROOT, 'tsconfig.tests.json'),
      CODE_ANALYZER_SERVER_URL: serverUrl,
      CODE_ANALYZER_API_KEY: apiKey,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  return await new Promise((resolveRun) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 60_000);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolveRun({ status: null, stdout, stderr: `${stderr}${String(error)}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolveRun({ status: code, stdout, stderr });
    });
  });
}

function jsonOf(run, label) {
  if (run.status !== 0) die(`${label} exited ${String(run.status)}: ${run.stderr.trim()}`);
  try {
    return JSON.parse(run.stdout);
  } catch (error) {
    die(`${label} did not print JSON: ${error.message}`);
  }
}

async function startServer() {
  const service = new HitlService();
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      auth: {
        enabled: true,
        apiKeys: [],
        principals: [
          { apiKey: AGENT_KEY, id: AGENT_ID, roles: ['ci-bot'] },
          { apiKey: REVIEWER_KEY, id: REVIEWER_ID, roles: ['reviewer'] },
          { apiKey: VIEWER_KEY, id: VIEWER_ID, roles: ['viewer'] },
        ],
      },
    },
  });
  await server.start();
  const address = server.app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { server, origin: `http://127.0.0.1:${String(port)}` };
}

function writeSnapshot(scratch, name, snapshot) {
  const file = join(scratch, name);
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return file;
}

function annotationSubsetMatches(actual, expected) {
  return Object.entries(expected).every(([key, value]) => sameJson(actual[key], value));
}

function migrationMatches(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return expected.every((entry, index) => {
    const candidate = actual[index];
    if (candidate.status !== entry.status) return false;
    if (entry.orphanReason !== undefined && candidate.orphanReason !== entry.orphanReason) {
      return false;
    }
    if (entry.carriedFrom !== undefined && candidate.carriedFrom !== entry.carriedFrom) {
      return false;
    }
    return true;
  });
}

async function main() {
  if (!existsSync(GOLDEN_PATH)) die(`golden fixture not found: ${GOLDEN_PATH}`);
  const goldenBytes = readFileSync(GOLDEN_PATH, 'utf8');
  const golden = JSON.parse(goldenBytes);
  if (golden.schema !== 'code-analyzer/hitl-cli-golden/1') die('wrong golden schema');

  const scratch = mkdtempSync(join(tmpdir(), 'hitl-cli-gate-'));
  const { server, origin } = await startServer();
  try {
    const snapshotPath = writeSnapshot(scratch, 'snapshot.json', golden.snapshot);

    // 1. A viewer cannot open a task: the CLI exits non-zero and names the protocol refusal.
    const viewerRun = await runCli(['hitl', 'open', snapshotPath], origin, VIEWER_KEY);
    const viewerRefused =
      viewerRun.status !== 0 && viewerRun.stderr.includes('403 E_HITL_FORBIDDEN');

    // 2. The agent opens, annotates and reads the task back.
    const opened = jsonOf(
      await runCli(['hitl', 'open', snapshotPath, '--format', 'json'], origin, AGENT_KEY),
      'hitl open',
    );
    const openMatchesGolden =
      opened.task.id === golden.expected.task.id &&
      opened.task.status === golden.expected.task.status &&
      opened.task.revision === golden.expected.task.revision &&
      opened.task.requestedBy === golden.expected.task.requestedBy &&
      sameJson(opened.task.assignment, golden.expected.task.assignment) &&
      opened.review.reviewId === golden.expected.regeneration.reviewId &&
      opened.changeSet.id === golden.expected.regeneration.changeSetId;

    const annotationInput = golden.annotation;
    const annotated = jsonOf(
      await runCli(
        [
          'hitl',
          'annotate',
          golden.taskId,
          '--path',
          annotationInput.path,
          '--start-line',
          String(annotationInput.startLine),
          '--end-line',
          String(annotationInput.endLine),
          '--quote',
          annotationInput.quote,
          '--body',
          annotationInput.body,
          '--suggestion',
          annotationInput.suggestion,
          '--source',
          annotationInput.source,
          '--format',
          'json',
        ],
        origin,
        AGENT_KEY,
      ),
      'hitl annotate',
    );
    const annotationMatchesGolden = annotationSubsetMatches(
      annotated.annotation,
      golden.expected.annotation,
    );

    // 3. The human reviewer answers request-changes with an inline annotation.
    const answer = await fetch(`${origin}/api/v1/hitl/tasks/${golden.taskId}/answers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': REVIEWER_KEY },
      body: JSON.stringify(golden.humanAnswer),
    });
    if (answer.status !== 201) {
      die(`human answer returned HTTP ${String(answer.status)}: ${await answer.text()}`);
    }

    // 4. The client reads the decision and the deterministic regeneration request.
    const regenerationRun = await runCli(
      ['hitl', 'feedback', golden.taskId, '--format', 'regeneration'],
      origin,
      AGENT_KEY,
    );
    if (regenerationRun.status !== 0) {
      die(`hitl feedback exited ${String(regenerationRun.status)}: ${regenerationRun.stderr}`);
    }
    const regenerationText = regenerationRun.stdout;
    const feedback = jsonOf(
      await runCli(['hitl', 'feedback', golden.taskId, '--format', 'json'], origin, AGENT_KEY),
      'hitl feedback',
    );
    const textRun = await runCli(
      ['hitl', 'feedback', golden.taskId, '--format', 'text'],
      origin,
      AGENT_KEY,
    );
    const repeatRun = await runCli(
      ['hitl', 'feedback', golden.taskId, '--format', 'regeneration'],
      origin,
      AGENT_KEY,
    );

    const checks = {
      goldenFixtureParsed: true,
      viewerRefused,
      openMatchesGolden,
      annotationMatchesGolden,
      regenerationMatchesGolden: sameJson(feedback.regeneration, golden.expected.regeneration),
      regenerationTextByteIdentical: regenerationText === golden.expected.regeneration.text,
      regenerationSha256MatchesGolden:
        sha256(regenerationText) === golden.expected.regenerationSha256,
      regenerationNoTrailingNewline:
        regenerationText.length > 0 && !regenerationText.endsWith('\n'),
      repeatedFeedbackIdentical: repeatRun.stdout === regenerationText,
      textSummaryMatchesGolden:
        textRun.status === 0 &&
        textRun.stdout.includes('task: cli-review-1 (answered, revision 1)') &&
        textRun.stdout.includes('decision: request-changes by human:reviewer') &&
        textRun.stdout.includes('2 open / 2 total annotations') &&
        textRun.stdout.includes(regenerationText),
    };

    // 5. Revision 2 is opened from the next revision of the same change set: annotations migrate,
    //    the carried annotation is not regenerated, and a fresh annotation produces revision 2 text.
    const revision2Path = writeSnapshot(scratch, 'snapshot-r2.json', golden.revision2.snapshot);
    const revision2 = jsonOf(
      await runCli(['hitl', 'open', revision2Path, '--format', 'json'], origin, AGENT_KEY),
      'hitl open rev 2',
    );
    const revision2OpenMatchesGolden =
      revision2.task.id === golden.revision2.taskId &&
      revision2.task.revision === golden.revision2.expected.task.revision &&
      revision2.task.status === golden.revision2.expected.task.status &&
      revision2.task.requestedBy === golden.revision2.expected.task.requestedBy;
    const revision2MigrationMatchesGolden = migrationMatches(
      revision2.review.annotations,
      golden.revision2.migration,
    );

    const freshInput = golden.revision2.freshAnnotation;
    jsonOf(
      await runCli(
        [
          'hitl',
          'annotate',
          golden.revision2.taskId,
          '--path',
          freshInput.path,
          '--start-line',
          String(freshInput.startLine),
          '--end-line',
          String(freshInput.endLine),
          '--quote',
          freshInput.quote,
          '--body',
          freshInput.body,
          '--format',
          'json',
        ],
        origin,
        AGENT_KEY,
      ),
      'hitl annotate rev 2',
    );
    const revision2RegenerationRun = await runCli(
      ['hitl', 'feedback', golden.revision2.taskId, '--format', 'regeneration'],
      origin,
      AGENT_KEY,
    );
    const revision2Feedback = jsonOf(
      await runCli(
        ['hitl', 'feedback', golden.revision2.taskId, '--format', 'json'],
        origin,
        AGENT_KEY,
      ),
      'hitl feedback rev 2',
    );
    const revision2Text = revision2RegenerationRun.stdout;

    checks.goldenSha256Stable = true;
    checks.revision2OpenMatchesGolden = revision2OpenMatchesGolden;
    checks.revision2MigrationMatchesGolden = revision2MigrationMatchesGolden;
    checks.revision2RegenerationMatchesGolden = sameJson(
      revision2Feedback.regeneration,
      golden.revision2.expected.regeneration,
    );
    checks.revision2RegenerationByteIdentical =
      revision2RegenerationRun.status === 0 &&
      revision2Text === golden.revision2.expected.regeneration.text;
    checks.revision2RegenerationSha256MatchesGolden =
      sha256(revision2Text) === golden.revision2.expected.regenerationSha256;

    const failed = Object.entries(checks)
      .filter(([, value]) => value !== true)
      .map(([name]) => name);
    if (failed.length > 0) die(`failed checks: ${failed.join(', ')}`);

    const record = {
      schema: 'code-analyzer/hitl-cli/1',
      gate: 'HITL-CLI',
      golden: {
        file: 'benchmarks/hitl-cli-golden.json',
        sha256: sha256(goldenBytes),
      },
      checks,
      observed: {
        taskId: opened.task.id,
        reviewId: opened.review.reviewId,
        changeSetId: opened.changeSet.id,
        annotationId: annotated.annotation.id,
        annotationCount: feedback.review.annotations.length,
        regenerationSha256: sha256(regenerationText),
        revision2: {
          taskId: revision2.task.id,
          statuses: revision2.review.annotations.map((entry) => entry.status),
          regenerationSha256: sha256(revision2Text),
        },
      },
    };
    const output = `${JSON.stringify(record, null, 2)}\n`;

    if (check) {
      if (!existsSync(outFile)) die(`no committed artifact at ${outFile}`);
      if (readFileSync(outFile, 'utf8') !== output) {
        die(`artifact ${outFile} does not match the recomputed bytes`);
      }
      console.log(
        'HITL-CLI-GATE check green: cli-review-1 · 2 annotations · golden regeneration matches byte-for-byte (rev 1 and rev 2)',
      );
    } else {
      writeFileSync(outFile, output, 'utf8');
      console.log(
        `HITL-CLI-GATE green: wrote ${outFile} (regeneration sha256 ${record.observed.regenerationSha256.slice(0, 12)}…)`,
      );
    }
  } finally {
    await server.stop();
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => die(error instanceof Error ? error.message : String(error)));
