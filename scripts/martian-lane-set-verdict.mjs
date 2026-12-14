#!/usr/bin/env node
/**
 * **The wide lane set, scored by the table §294 registered before it ran.**
 *
 * ```
 * node scripts/martian-lane-set-verdict.mjs \
 *   --baseline benchmarks/martian-field-shipped-pool.json \
 *   --wide benchmarks/martian-field-wide-lanes.json \
 *   --baseline-gap benchmarks/martian-generation-gap.json \
 *   --wide-gap benchmarks/martian-wide-generation-gap.json \
 *   --json benchmarks/martian-wide-lane-verdict.json
 * ```
 *
 * The two board records come from the shipped confirmation run (`49340307370`) and the wide run (`49411263334`); the two
 * gap records are read from each run's own pre-cap pool over the same golden corpus. The verdict subtracts and applies
 * the registered bands; `--check` re-derives the record and refuses a committed file that differs byte for byte.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { laneSetVerdictOf } from './lib/lane-set-verdict.mjs';

function parseArgs(argv) {
  const options = {
    baseline: 'benchmarks/martian-field-shipped-pool.json',
    wide: 'benchmarks/martian-field-wide-lanes.json',
    baselineGap: 'benchmarks/martian-generation-gap.json',
    wideGap: 'benchmarks/martian-wide-generation-gap.json',
    json: 'benchmarks/martian-wide-lane-verdict.json',
    check: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--baseline') options.baseline = argv[(at += 1)];
    else if (arg === '--wide') options.wide = argv[(at += 1)];
    else if (arg === '--baseline-gap') options.baselineGap = argv[(at += 1)];
    else if (arg === '--wide-gap') options.wideGap = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
for (const [label, path] of [
  ['baseline record', options.baseline],
  ['wide record', options.wide],
  ['baseline gap', options.baselineGap],
  ['wide gap', options.wideGap],
]) {
  if (!existsSync(path)) {
    process.stderr.write(`${path} does not exist; the verdict reads the ${label}\n`);
    process.exit(2);
  }
}

let record;
try {
  record = laneSetVerdictOf({
    baselineRecord: JSON.parse(readFileSync(options.baseline, 'utf8')),
    wideRecord: JSON.parse(readFileSync(options.wide, 'utf8')),
    baselineGap: JSON.parse(readFileSync(options.baselineGap, 'utf8')),
    wideGap: JSON.parse(readFileSync(options.wideGap, 'utf8')),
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
    `MARTIAN-LANE-SET-VERDICT ok: ${record.decision.verdict} at F1 ${record.arms.wide.f1.toFixed(4)} ` +
      `against ${record.arms.shipped.f1.toFixed(4)}, pool reach ${String(record.coverage.wide.poolReachable)} ` +
      `against ${String(record.coverage.shipped.poolReachable)}\n`,
  );
  process.exit(0);
}

mkdirSync(dirname(resolve(options.json)), { recursive: true });
writeFileSync(resolve(options.json), rendered);
process.stdout.write(
  `wrote ${options.json}: verdict ${record.decision.verdict} · wide F1 ${record.arms.wide.f1.toFixed(4)} · ` +
    `pool reach ${String(record.coverage.wide.poolReachable)} vs ${String(record.coverage.shipped.poolReachable)}\n`,
);
