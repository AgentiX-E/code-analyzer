#!/usr/bin/env node
/**
 * Generic evidence gate — validates a versioned probe set, evaluates measured metrics against an
 * explicit threshold table and writes a deterministic evidence report (issue #102). No model, no
 * network and no host concept: the report has no timestamps, paths, pids or iteration-order fields.
 *
 *   pnpm exec tsx scripts/evidence-report.mjs \
 *     --probes probes.json --metrics metrics.json --thresholds thresholds.json \
 *     [--groups groups.json] --out report.json [--check]
 *
 * Exit codes: 0 accepted and (with --check) byte-identical; 1 a threshold or fixture failed, or the
 * committed report drifted; 2 the invocation itself is malformed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildEvidenceReport, parseProbeSet } from '../packages/verify/src/index.ts';

const args = process.argv.slice(2);

function die(message, code = 1) {
  console.error(`EVIDENCE-GATE: ${message}`);
  process.exit(code);
}

function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function readJson(path, name) {
  if (path === undefined) die(`missing ${name} argument`, 2);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    die(`${name} is not readable JSON at ${path}: ${error.message}`, 2);
  }
}

const probesPath = option('--probes');
const metricsPath = option('--metrics');
const thresholdsPath = option('--thresholds');
const groupsPath = option('--groups');
const out = option('--out');
const check = args.includes('--check');

if (out === undefined) die('missing --out argument', 2);
if (args.length > 0 && probesPath === undefined) die('missing --probes argument', 2);

let probeSet;
try {
  probeSet = parseProbeSet(readJson(probesPath, '--probes'));
} catch (error) {
  die(error.message, 2);
}

const metrics = readJson(metricsPath, '--metrics');
if (typeof metrics !== 'object' || metrics === null || Array.isArray(metrics)) {
  die('--metrics must be a JSON object', 2);
}
for (const [name, value] of Object.entries(metrics)) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    die(`metric "${name}" must be a finite number`, 2);
  }
}

const thresholds = readJson(thresholdsPath, '--thresholds');
if (typeof thresholds !== 'object' || thresholds === null || Array.isArray(thresholds)) {
  die('--thresholds must be a JSON object', 2);
}

const groups = groupsPath === undefined ? undefined : readJson(groupsPath, '--groups');

const report = buildEvidenceReport({ probeSet, metrics, thresholds, groups });
const text = `${JSON.stringify(report, null, 2)}\n`;

if (check) {
  if (!existsSync(out)) die(`report not found for --check: ${out}`, 2);
  if (readFileSync(out, 'utf8') !== text) die('committed report drifted from recomputation', 1);
}

writeFileSync(resolve(out), text, 'utf8');

if (!report.thresholds.accepted) {
  const refused = report.thresholds.decisions
    .filter((decision) => !decision.accepted)
    .map((decision) => `${decision.metric}=${decision.value ?? 'missing'}:${decision.code}`)
    .join(', ');
  die(`refused — ${refused} (report written to ${out})`, 1);
}

console.log(
  `EVIDENCE-GATE: accepted ${report.thresholds.decisions.length} thresholds, ${probeSet.cases.length} probes, digest=${report.digest}${check ? ' (check green)' : ''}`,
);
