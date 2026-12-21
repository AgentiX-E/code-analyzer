#!/usr/bin/env node
/**
 * Verification view gate — the projection layer is held to one invariant: a view may add labels and
 * numbered bug paths, but it may never add an edge or change the verdict. It also checks the theme,
 * the ProjectedGraph round trip, from-chart -> real crossCheck, --against, --fixed and the
 * self-contained dashboard.
 *
 *   pnpm exec tsx scripts/verify-view-gate.mjs --out benchmarks/verify-view.json --page docs/verify-console.html [--check]
 *
 * $0: no LLM, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { crossCheck } from '../packages/intelligence/src/formal/cross-check.ts';
import { deliverFormalVerdict } from '../packages/intelligence/src/formal/deliver.ts';
import {
  against,
  applyTheme,
  applyView,
  buildCapabilityCards,
  fixed,
  fromChart,
  fromProjectedGraph,
  parseStateChart,
  renderVerifyDashboard,
} from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-view/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const pageIndex = args.indexOf('--page');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-view.json',
);
const pagePath = resolve(
  process.cwd(),
  pageIndex >= 0 ? args[pageIndex + 1] : 'docs/verify-console.html',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-VIEW-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-view-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-view-corpus/v1') die('wrong corpus schema');

function readPinned(entry) {
  const path = resolve(process.cwd(), entry.path);
  if (!existsSync(path)) die(`fixture not found: ${entry.path}`);
  const bytes = readFileSync(path, 'utf8');
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    die(`fixture SHA-256 drifted: ${entry.path}`);
  }
  return bytes;
}

function deliveryOf(source, invariants = corpus.invariants) {
  return deliverFormalVerdict({
    machine: corpus.machine,
    file: 'payment-double-charge.ts',
    source,
    initial: corpus.initial,
    invariants,
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    invariantSentences: { NoDoubleCharge: 'a payment must never be charged twice' },
  });
}

function recompute() {
  const source = readPinned(corpus.fixture);
  const cleanSource = readPinned(corpus.cleanFixture);
  const finding = deliveryOf(source);
  const clean = deliveryOf(cleanSource, [{ id: 'NoChargeback', forbidden: ['chargeback'] }]);
  if (finding.verdict.kind !== corpus.expect.verdictKind) {
    die(`verdict kind ${finding.verdict.kind}, expected ${corpus.expect.verdictKind}`);
  }

  const view = applyView(finding.chart, {
    verdict: finding.verdict,
    labels: corpus.labels,
    bugPathClass: true,
  });
  if (!view.unchanged) die('view changed the edge count');
  if (view.verdictKind !== finding.verdict.kind) die('view changed the verdict kind');
  if (!view.chart.includes(`%% BUG-1: ${corpus.expect.bugPath}`))
    die('view lost the numbered bug path');
  if (view.labelsApplied !== Object.keys(corpus.labels).length) die('view dropped a label');

  const themed = applyTheme(view.chart, corpus.theme);
  const themedParsed = parseStateChart(themed);
  if (themedParsed.states.length !== corpus.expect.states) die('themed chart lost states');
  if (themedParsed.transitions.length < corpus.expect.edges) die('themed chart lost edges');

  const projected = fromProjectedGraph({
    initial: themedParsed.initial,
    states: themedParsed.states,
    edges: themedParsed.transitions
      .filter((t) => t.from !== '[*]')
      .map((t) =>
        t.label === '' ? { from: t.from, to: t.to } : { from: t.from, to: t.to, label: t.label },
      ),
    trust: 'checked',
  });
  const projectedParsed = parseStateChart(projected);
  if (projectedParsed.states.join(',') !== themedParsed.states.join(','))
    die('projected round trip lost states');

  const ir = fromChart(projected, corpus.machine);
  const checkResult = crossCheck({ ...ir, invariants: corpus.invariants });
  if (checkResult.kind !== 'agree') die(`from-chart machine did not verify: ${checkResult.kind}`);
  if (checkResult.violations[0]?.counterexample.join(' -> ') !== corpus.expect.bugPath) {
    die('from-chart checker disagreed on the counterexample');
  }

  const audit = against(
    {
      initial: themedParsed.initial,
      states: themedParsed.states,
      transitions: themedParsed.transitions.filter((t) => t.from !== '[*]'),
      invariantIds: corpus.invariants.map((inv) => inv.id),
    },
    themed,
    finding.sarif,
  );
  if (!audit.ok) die(`against reported issues: ${audit.issues.join('; ')}`);

  const repaired = fixed(finding, clean);
  if (repaired.resolved !== corpus.expect.resolved) die('fixed did not report the resolved defect');

  const dashboard = renderVerifyDashboard({
    cards: buildCapabilityCards(),
    chart: finding.chart,
    viewChart: themed,
    receipt: {
      schema: 'code-analyzer/verify-receipt/1',
      obligationId: 'payment-safety',
      verdict: finding.verdict.kind,
      sourceSha: finding.sourceSha,
      backendId: 'in-repo-formal-fsm',
      backendDigest: createHash('sha256')
        .update('in-repo-formal-fsm/v1:deliverFormalVerdict')
        .digest('hex'),
      evidenceDigest: createHash('sha256')
        .update(JSON.stringify(finding.fingerprints))
        .digest('hex'),
      tcbSigner: 'in-repo',
      receiptDigest: createHash('sha256')
        .update(['payment-safety', finding.verdict.kind, finding.sourceSha].join('|'))
        .digest('hex'),
    },
    title: 'code-analyzer verification console',
  });
  if (
    /<script\b/i.test(dashboard) ||
    /<link\b/i.test(dashboard) ||
    /\bsrc\s*=/i.test(dashboard) ||
    /fetch\s*\(/.test(dashboard) ||
    /href\s*=\s*["'](?:https?:)?\/\//i.test(dashboard)
  ) {
    die('dashboard is not self-contained');
  }
  const interactive =
    dashboard.includes('id="trust-checked"') &&
    dashboard.includes('data-trust="checked"') &&
    dashboard.includes('id="panel-path"') &&
    dashboard.includes('class="panel panel-path"') &&
    dashboard.includes('<details open>');
  if (!interactive) die('dashboard lost its CSS-only interaction controls');

  const headers = dashboard.match(/<th\b[^>]*>/g) ?? [];
  const accessible =
    dashboard.includes('<a class="skip-link" href="#main">Skip to main content</a>') &&
    dashboard.includes('<main id="main">') &&
    dashboard.includes(
      '<caption class="sr-only">Capability cards by language and trust class</caption>',
    ) &&
    headers.length === 5 &&
    headers.every((header) => header.includes('scope="col"')) &&
    dashboard.includes('.skip-link:focus{') &&
    dashboard.includes(':focus-visible') &&
    dashboard.includes('@media (prefers-reduced-motion: reduce)') &&
    dashboard.includes('aria-label="Sections"') &&
    dashboard.includes('aria-label="Filter capability cards by trust class"') &&
    dashboard.includes('aria-label="Projection panel"');
  if (!accessible) {
    die('dashboard lost an accessibility landmark, table caption, scoped header or focus style');
  }

  const artifact = {
    schema: SCHEMA,
    corpusSha,
    fixture: { path: corpus.fixture.path, sha256: corpus.fixture.sha256 },
    checks: {
      viewEdgeCountUnchanged: view.unchanged,
      viewVerdictKindUnchanged: view.verdictKind === finding.verdict.kind,
      numberedBugPath: true,
      labelsApplied: view.labelsApplied,
      themeParsedStates: themedParsed.states.length,
      projectedRoundTripStates: projectedParsed.states.length,
      fromChartCheckerAgree: true,
      againstOk: audit.ok,
      beforeDefects: repaired.beforeDefects,
      afterDefects: repaired.afterDefects,
      fixedResolved: repaired.resolved,
      selfContainedDashboard: true,
      interactiveDashboard: true,
      accessibleDashboard: true,
    },
    dashboardSha256: createHash('sha256').update(dashboard).digest('hex'),
    sourceSha: finding.sourceSha,
  };
  return { artifact, page: dashboard };
}

const result = recompute();
const artifactText = `${JSON.stringify(result.artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (existsSync(outPath) && readFileSync(outPath, 'utf8') !== artifactText) {
    die('committed artifact drifted from recomputation');
  }
  if (!existsSync(pagePath)) die(`page not found for --check: ${pagePath}`);
  if (readFileSync(pagePath, 'utf8') !== result.page) die('dashboard drifted from recomputation');
  console.log(
    `VERIFY-VIEW-GATE check green: view unchanged, ${result.artifact.checks.themeParsedStates} states, from-chart agrees, against ok, fixed resolved, console interactive and accessible`,
  );
} else {
  writeFileSync(outPath, artifactText, 'utf8');
  writeFileSync(pagePath, result.page, 'utf8');
  console.log(`VERIFY-VIEW-GATE wrote ${outPath} and ${pagePath}`);
}
