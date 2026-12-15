#!/usr/bin/env node
/**
 * **The defect-shape sweep, scored by the table §296 registered before it ran.**
 *
 * ```
 * node scripts/martian-defect-shape-verdict.mjs \
 *   --baseline benchmarks/martian-field-shipped-pool.json \
 *   --sweep benchmarks/martian-field-defect-shapes.json \
 *   --baseline-gap benchmarks/martian-generation-gap.json \
 *   --sweep-gap benchmarks/martian-defect-shape-generation-gap.json \
 *   --json benchmarks/martian-defect-shape-verdict.json
 * ```
 *
 * The two board records come from the shipped confirmation run (`49340307370`) and the swept run; the two gap records
 * are read from each run's own pre-cap pool over the same golden corpus. The verdict subtracts and applies the
 * registered bands; `--check` re-derives the record and refuses a committed file that differs byte for byte.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { defectShapeVerdictOf } from './lib/defect-shape-verdict.mjs';

function parseArgs(argv) {
  const options = {
    baseline: 'benchmarks/martian-field-shipped-pool.json',
    sweep: 'benchmarks/martian-field-defect-shapes.json',
    baselineGap: 'benchmarks/martian-generation-gap.json',
    sweepGap: 'benchmarks/martian-defect-shape-generation-gap.json',
    json: 'benchmarks/martian-defect-shape-verdict.json',
    check: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--baseline') options.baseline = argv[(at += 1)];
    else if (arg === '--sweep') options.sweep = argv[(at += 1)];
    else if (arg === '--baseline-gap') options.baselineGap = argv[(at += 1)];
    else if (arg === '--sweep-gap') options.sweepGap = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
for (const [label, path] of [
  ['baseline record', options.baseline],
  ['sweep record', options.sweep],
  ['baseline gap', options.baselineGap],
  ['sweep gap', options.sweepGap],
]) {
  if (!existsSync(path)) {
    process.stderr.write(`${path} does not exist; the verdict reads the ${label}\n`);
    process.exit(2);
  }
}

let record;
try {
  record = defectShapeVerdictOf({
    baselineRecord: JSON.parse(readFileSync(options.baseline, 'utf8')),
    sweepRecord: JSON.parse(readFileSync(options.sweep, 'utf8')),
    baselineGap: JSON.parse(readFileSync(options.baselineGap, 'utf8')),
    sweepGap: JSON.parse(readFileSync(options.sweepGap, 'utf8')),
  });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

const rendered = `${JSON.stringify(record, null, 2)}\n`;
if (options.check) {
  if (!existsSync(options.json)) {
    process.stderr.write(`${options.json} does not exist; write it with --json ${options.json}\n`);
    process.exit(1);
  }
  const committed = readFileSync(options.json, 'utf8');
  if (committed !== rendered) {
    process.stderr.write(
      `${options.json} is not what the paired records derive; re-run without --check\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `MARTIAN-DEFECT-SHAPE-VERDICT ok: ${record.decision.verdict} at F1 ${record.arms.sweep.f1.toFixed(4)} ` +
      `against ${record.arms.shipped.f1.toFixed(4)}, pool reach ${String(record.coverage.sweep.poolReachable)} ` +
      `against ${String(record.coverage.shipped.poolReachable)}\n`,
  );
  process.exit(0);
}

mkdirSync(dirname(resolve(options.json)), { recursive: true });
writeFileSync(resolve(options.json), rendered);
process.stdout.write(
  `wrote ${options.json}: verdict ${record.decision.verdict} · sweep F1 ${record.arms.sweep.f1.toFixed(4)} · ` +
    `pool reach ${String(record.coverage.sweep.poolReachable)} vs ${String(record.coverage.shipped.poolReachable)}\n`,
);
