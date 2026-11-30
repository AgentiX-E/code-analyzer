#!/usr/bin/env node
/**
 * **What the misses say, on the artifact that produced the figure — now as a reproducible gate.**
 *
 * `scripts/lib/miss-anatomy.mjs` does the arithmetic; this is the command a person runs after a benchmark completes,
 * instead of opening 452 records by hand. It reads only what the artifact carries, buys nothing, and is safe to run on
 * an artifact from another commit - which is the point: **the diagnosis of a run should cost nothing and be repeatable by
 * a reader who does not trust the paragraph**.
 *
 * R-188 turns the reading into a committed artifact a GitHub Runner recomputes. `--out <path>` writes
 * `aacr-miss-anatomy/v1` carrying the exact input (path + SHA-256) and the full decomposition matrix; `--check` recomputes
 * from the input and refuses a committed artifact whose input bytes or derived numbers drifted. The headline
 * `neighbourIsAccepted` is checked, but so is the matrix it is derived from - a reader must reconstruct the number from
 * the artifact, not trust a paragraph. This is the diagnostic that decides which device gets a paid arm next; if it
 * could drift between a local read and a CI read, the arm would be chosen from a stale table.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decomposeMisses, describeMisses } from './lib/miss-anatomy.mjs';

const args = process.argv.slice(2);
const path = args.find((arg) => !arg.startsWith('-'));
if (path === undefined) {
  console.error(
    'usage: aacr-miss-anatomy.mjs <aacr-bench.json> [--json] [--out <artifact.json>] [--check]',
  );
  process.exit(2);
}

const resolvedInput = resolve(process.cwd(), path);
if (!existsSync(resolvedInput)) {
  console.error(`input artifact not found: ${resolvedInput}`);
  process.exit(2);
}

const inputText = readFileSync(resolvedInput, 'utf8');
const bench = JSON.parse(inputText);
const anatomy = decomposeMisses(bench);
const outAt = args.indexOf('--out');
const outPath = outAt === -1 ? undefined : args[outAt + 1];
const checking = args.includes('--check');

/**
 * A single refusal path so the console reader and the --check gate say the same thing: the artifact records a matrix
 * that does not add up, so the diagnosis lost a row and must not be trusted or published.
 */
function die(message) {
  console.error(`AACR-MISS-GATE drift: ${message}`);
  process.exit(1);
}

if (outPath !== undefined) {
  const resolvedOut = resolve(process.cwd(), outPath);
  const artifact = {
    schema: 'aacr-miss-anatomy/v1',
    input: { artifact: path, sha256: createHash('sha256').update(inputText).digest('hex') },
    anatomy,
    command: `node scripts/aacr-miss-anatomy.mjs ${path} --out ${outPath} --check`,
  };

  if (checking) {
    if (!existsSync(resolvedOut)) die(`committed artifact not found: ${resolvedOut}`);
    const committed = JSON.parse(readFileSync(resolvedOut, 'utf8'));
    if (committed.schema !== artifact.schema)
      die(`schema ${committed.schema} != ${artifact.schema}`);
    if (committed.input?.sha256 !== artifact.input.sha256) {
      die(`input sha ${committed.input?.sha256} != ${artifact.input.sha256}`);
    }
    if (committed.input?.artifact !== artifact.input.artifact) {
      die(`input path ${committed.input?.artifact} != ${artifact.input.artifact}`);
    }
    // The matrix is the evidence; the headline number alone would let a hand-edited figure pass.
    if (JSON.stringify(committed.anatomy?.matrix) !== JSON.stringify(artifact.anatomy.matrix)) {
      die('decomposition matrix drift');
    }
    if (committed.anatomy?.neighbourIsAccepted !== artifact.anatomy.neighbourIsAccepted) {
      die(
        `neighbourIsAccepted ${committed.anatomy?.neighbourIsAccepted} != ${artifact.anatomy.neighbourIsAccepted}`,
      );
    }
    if (committed.anatomy?.rejected !== artifact.anatomy.rejected) die('rejected count drift');
    if (committed.anatomy?.reconciled !== true || artifact.anatomy.reconciled !== true) {
      die('artifact does not reconcile — a row was lost');
    }
    console.log(`AACR-MISS-GATE OK neighbourIsAccepted=${artifact.anatomy.neighbourIsAccepted}`);
    process.exit(0);
  }

  if (anatomy.reconciled !== true) {
    console.error('AACR-MISS-GATE: diagnosis does not reconcile — refusing to write');
    process.exit(1);
  }
  writeFileSync(resolvedOut, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(`wrote ${outPath}: neighbourIsAccepted=${artifact.anatomy.neighbourIsAccepted}`);
  process.exit(0);
}

if (args.includes('--json')) {
  console.log(JSON.stringify(anatomy, null, 2));
} else {
  const { matrix } = anatomy;
  console.log(`AACR-MISS ${describeMisses(anatomy)}`);
  console.log('');
  console.log('  band      beside an accepted comment   beside a rejected one');
  for (const name of ['sameLine', 'near', 'beyond']) {
    const row = matrix[name];
    console.log(
      `  ${name.padEnd(9)} ${String(row['true-positive']).padStart(6)}                     ${String(row['false-positive']).padStart(6)}`,
    );
  }
  console.log('');
  // **A table whose rows do not add up is a table that lost a row**, so it says so rather than printing a total that
  // disagrees with the artifact's own bucket count.
  console.log(
    anatomy.reconciled
      ? `  ${String(anatomy.rejected)} rejects, all accounted for${anatomy.unlinked > 0 ? ` (${String(anatomy.unlinked)} unlinked to a ranked finding)` : ''}`
      : `  NOT RECONCILED: ${String(anatomy.rejected)} rejects against ${String(anatomy.rejected - anatomy.unlinked)} placed`,
  );
}
