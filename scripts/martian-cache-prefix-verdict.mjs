#!/usr/bin/env node
/**
 * **The cache-aligned-contract arm, scored by the table §302 registered before it ran.**
 *
 * ```
 * node scripts/martian-cache-prefix-verdict.mjs \
 *   --baseline benchmarks/martian-field-defect-shapes.json \
 *   --arm benchmarks/martian-field-cache-prefix.json \
 *   --harness benchmarks/martian-harness-cache-prefix.json \
 *   --json benchmarks/martian-cache-prefix-verdict.json
 * ```
 *
 * The baseline is the §297 shipped emitted point (defect-shape sweep on, F1 `0.3103`); the arm is the same
 * configuration with `cache_prefix: on`; the harness record carries the ledger's own generation-spend totals. `--check`
 * re-derives the verdict and refuses a committed record that differs byte for byte.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { cachePrefixVerdictOf } from './lib/cache-prefix-verdict.mjs';

function parseArgs(argv) {
  const options = {
    baseline: 'benchmarks/martian-field-defect-shapes.json',
    arm: 'benchmarks/martian-field-cache-prefix.json',
    harness: 'benchmarks/martian-harness-cache-prefix.json',
    json: 'benchmarks/martian-cache-prefix-verdict.json',
    check: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--baseline') options.baseline = argv[(at += 1)];
    else if (arg === '--arm') options.arm = argv[(at += 1)];
    else if (arg === '--harness') options.harness = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
for (const [label, path] of [
  ['baseline record', options.baseline],
  ['arm record', options.arm],
  ['harness record', options.harness],
]) {
  if (!existsSync(path)) {
    process.stderr.write(`${path} does not exist; the verdict reads the ${label}\n`);
    process.exit(2);
  }
}

let record;
try {
  record = cachePrefixVerdictOf({
    baselineRecord: JSON.parse(readFileSync(options.baseline, 'utf8')),
    armRecord: JSON.parse(readFileSync(options.arm, 'utf8')),
    harnessRecord: JSON.parse(readFileSync(options.harness, 'utf8')),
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
    `MARTIAN-CACHE-PREFIX-VERDICT ok: ${record.decision.verdict} at F1 ${record.arms.aligned.f1.toFixed(4)} ` +
      `against ${record.arms.shipped.f1.toFixed(4)}, cached ${String(record.cache.arm.cacheHitTokens)} prompt tokens ` +
      `against ${String(record.cache.baseline.cachedTokens)}\n`,
  );
  process.exit(0);
}

mkdirSync(dirname(resolve(options.json)), { recursive: true });
writeFileSync(resolve(options.json), rendered);
process.stdout.write(
  `wrote ${options.json}: verdict ${record.decision.verdict} · aligned F1 ${record.arms.aligned.f1.toFixed(4)} · ` +
    `cached ${String(record.cache.arm.cacheHitTokens)} prompt tokens (${String(record.cache.cachedTokensMultiple)}×)\n`,
);
