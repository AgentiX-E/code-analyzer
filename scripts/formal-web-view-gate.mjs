#!/usr/bin/env node
/**
 * **The fifth surface of the single gated delivery, rendered as one self-contained page a reviewer can open
 * from disk.** R-215 turns the R-203 bundle (SARIF/report/chart/replay) into a clickable Web view without a
 * server, a CDN, a network or a second analysis. The verdicts come from the SHA-pinned R-203 delivery corpus;
 * every page is a pure function of an already-gated `FormalDelivery`, so a downgraded verdict can never be
 * painted as a finding.
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx scripts/formal-web-view-gate.mjs --out docs/formal-verdict.html [--check]
 *
 * `--out` writes a deterministic, self-contained HTML file (inline style, no script src, no link href, no
 * fetch, no clock). `--check` recomputes the file from the pinned corpus and refuses a hand-edited page, a
 * drifted fixture or a defect rendered for a suppressed verdict.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { deliverFormalVerdict } from '../packages/intelligence/src/formal/deliver.ts';
import { toFormalWebView } from '../packages/intelligence/src/formal/web-view.ts';

const CORPUS_PATH = resolve(process.cwd(), 'benchmarks/fsm-deliver-corpus.json');

function die(message) {
  console.error(`FORMAL-WEB-VIEW-GATE: ${message}`);
  process.exit(1);
}

if (!existsSync(CORPUS_PATH)) die(`corpus not found: ${CORPUS_PATH}`);
const corpusText = readFileSync(CORPUS_PATH, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
let corpus;
try {
  corpus = JSON.parse(corpusText);
} catch {
  die('corpus is not valid JSON');
}
if (corpus.schema !== 'fsm-deliver-corpus/v1') die('corpus has wrong schema');

/** Recompute every page from the pinned fixtures and the single gate. Deterministic. */
function recompute() {
  const pages = [];
  for (const entry of corpus.cases) {
    const fixture = corpus.fixtures[entry.fixture];
    if (fixture === undefined) die(`case ${entry.id}: unknown fixture ${entry.fixture}`);
    const fixturePath = resolve(process.cwd(), fixture.path);
    if (!existsSync(fixturePath)) die(`case ${entry.id}: fixture not found ${fixture.path}`);
    const source = readFileSync(fixturePath, 'utf8');
    const sourceSha = createHash('sha256').update(source).digest('hex');
    if (sourceSha !== fixture.sha256) die(`case ${entry.id}: fixture sha256 drifted`);

    const input = entry.input;
    // Same construction as the R-203 delivery gate: a drifted replay source and an over-tight cap
    // are the two registered downgrade controls, never separate analyses.
    const replaySource =
      entry.replayEdit === undefined
        ? undefined
        : source.replace(entry.replayEdit.from, entry.replayEdit.to);
    if (entry.replayEdit !== undefined && replaySource === source) {
      die(`case ${entry.id}: replayEdit did not change the fixture`);
    }
    const delivery = deliverFormalVerdict({
      machine: input.machine,
      file: input.file,
      source,
      ...(replaySource === undefined ? {} : { replaySource }),
      ...(entry.cap === undefined ? {} : { cap: entry.cap }),
      initial: input.initial,
      invariants: input.invariants,
      toolName: corpus.toolName,
      toolVersion: corpus.toolVersion,
      informationUri: corpus.informationUri,
      invariantSentences: input.invariantSentences,
    });
    if (delivery.hasDefect !== entry.hand.hasDefect) {
      die(
        `case ${entry.id}: hasDefect ${delivery.hasDefect} differs from hand ${entry.hand.hasDefect}`,
      );
    }

    const meta = {
      machine: input.machine,
      file: input.file,
      toolName: corpus.toolName,
      toolVersion: corpus.toolVersion,
      language: entry.language ?? 'typescript',
      invariantSentences: input.invariantSentences,
    };
    const html = toFormalWebView(delivery, meta);
    if (/<script\b/i.test(html) || /\bsrc\s*=/i.test(html) || /fetch\s*\(/.test(html)) {
      die(`case ${entry.id}: rendered page is not self-contained`);
    }
    pages.push({
      id: entry.id,
      kind: delivery.verdict.kind,
      hasDefect: delivery.hasDefect,
      sourceSha: delivery.sourceSha,
      html,
    });
  }

  const tabs = pages.map((p, i) => `<a href="#case-${i}">${p.id}</a>`).join('\n');
  const sections = pages
    .map(
      (p, i) =>
        `<section id="case-${i}">${p.html.replace(/^<!DOCTYPE html>\s*/, '').replace(/<html[^>]*>|<\/html>|<!DOCTYPE html>/g, '')}</section>`,
    )
    .join('\n');
  const page = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Formal verdicts — grounded Web views</title>',
    `<style>nav{display:flex;gap:8px;padding:16px;flex-wrap:wrap}nav a{padding:6px 12px;border:1px solid #30363d;border-radius:6px;color:#58a6ff;text-decoration:none}section{display:none;padding:16px}section:target{display:block}section#case-0{display:block}section:target~#case-0{display:none}iframe{width:100%;border:0}</style>`,
    '</head><body>',
    `<nav>${tabs}</nav>`,
    sections,
    `<!-- corpus sha ${corpusSha} — ${pages.length} cases — $0 cost, single gated delivery -->`,
    '</body></html>',
    '',
  ].join('\n');
  return { schema: 'formal-web-view/v1', corpusSha, cases: pages.map(({ html, ...p }) => p), page };
}

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const check = args.includes('--check');
const outPath = outIndex >= 0 ? args[outIndex + 1] : 'docs/formal-verdict.html';
const result = recompute();

if (check) {
  const target = resolve(process.cwd(), outPath);
  if (!existsSync(target)) die(`page not found for --check: ${outPath}`);
  const onDisk = readFileSync(target, 'utf8');
  if (onDisk !== result.page) die('page drifted: recomputed HTML differs from the file on disk');
  console.log(
    `FORMAL-WEB-VIEW-GATE: --check OK (${result.cases.length} cases, ${corpusSha.slice(0, 12)})`,
  );
} else {
  const target = resolve(process.cwd(), outPath);
  const dir = dirname(target);
  if (!existsSync(dir)) die(`output directory not found: ${relative(process.cwd(), dir)}`);
  writeFileSync(target, result.page, 'utf8');
  console.log(
    `FORMAL-WEB-VIEW-GATE: wrote ${outPath} (${result.cases.length} cases, ${corpusSha.slice(0, 12)})`,
  );
}
