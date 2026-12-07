// **One artifact in, every hypothesis out.**
//
// `aacr-recut.mjs` is the command §230.4 promised: a selection device is priced from an artifact plus a script, at ¥0,
// and only a device that survives the arithmetic is worth a run. It reads `scoring.verdictLedger` (the verdicts the run
// paid for) and `scoring.emission` (what each row was), applies a rule, and prints the corpus's own rates.
//
// **What it refuses and why that is the point.** A rule whose fact the artifact never recorded is refused by name. The
// alternative - keep every row and report a cut that changed nothing - produces a number a reader cannot distinguish
// from a real result, and that number would enter the plan as evidence.
//
// **Usage**
//
//     node .github/scripts/aacr-recut.mjs --artifact benchmarks/aacr-bench.json
//     node .github/scripts/aacr-recut.mjs --rule all-emission --rule cap:12
//     node .github/scripts/aacr-recut.mjs --json > benchmarks/aacr-recut.json

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RetableRefusal, priceEveryRule, recut } from './lib/recut.mjs';

/** The product's own classifier, loaded from the build so this script cannot own a second copy of it. */
async function productClassifier() {
  try {
    const module = await import('../../packages/intelligence/dist/review/emission-policy.js');
    return typeof module.reviewPathClass === 'function' ? module.reviewPathClass : null;
  } catch {
    return null;
  }
}

function argument(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}

function repeated(name) {
  const values = [];
  for (let at = 0; at < process.argv.length; at += 1) {
    if (process.argv[at] === `--${name}`) values.push(process.argv[at + 1]);
  }
  return values;
}

/** `cap:12` becomes `{id: 'cap', k: 12}`; every other rule id stands alone. */
function parseRule(text) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new RetableRefusal(
      'invalid-argument',
      `--rule needs a value, received ${JSON.stringify(text)}`,
    );
  }
  if (text.startsWith('cap:')) {
    return { id: 'cap', k: Number.parseInt(text.slice(4), 10) };
  }
  if (text.startsWith('drop-path-class:')) {
    return { id: 'drop-path-class', pathClass: text.slice('drop-path-class:'.length) };
  }
  return { id: text };
}

function percent(value) {
  return `${(value * 100).toFixed(2)}%`;
}

function printTable(rows) {
  const width = Math.max(...rows.map((row) => row.rule.length), 4);
  console.log(`${'rule'.padEnd(width)}  findings  covered  prec     recall   f1`);
  for (const row of rows) {
    console.log(
      `${row.rule.padEnd(width)}  ${String(row.findings).padStart(8)}  ${String(row.coveredGoldens).padStart(7)}  ` +
        `${percent(row.precision).padStart(7)}  ${percent(row.recall).padStart(7)}  ${percent(row.f1).padStart(7)}`,
    );
  }
}

async function main() {
  const artifactPath = resolve(process.cwd(), argument('artifact', 'benchmarks/aacr-bench.json'));
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  const pathClass = await productClassifier();
  const options = pathClass ? { pathClass } : {};

  const wanted = repeated('rule');
  if (wanted.length === 0) {
    const { scored, refused } = priceEveryRule(artifact, options);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ artifact: artifactPath, scored, refused }, null, 2));
      return;
    }
    console.log(`AACR-RECUT ${artifactPath}`);
    printTable(scored);
    for (const refusal of refused) {
      console.log(`AACR-RECUT refused ${refusal.rule} · ${refusal.code} · ${refusal.message}`);
    }
    if (!pathClass) {
      console.log(
        'AACR-RECUT drop-path-class not priced: the build of packages/intelligence is absent, and this script will ' +
          'not carry a second classifier',
      );
    }
    return;
  }

  const scored = [];
  const refused = [];
  for (const text of wanted) {
    const rule = parseRule(text);
    try {
      scored.push(recut(artifact, rule, options));
    } catch (error) {
      if (!(error instanceof RetableRefusal)) throw error;
      refused.push({ rule: String(text), code: error.code, message: error.message });
    }
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ artifact: artifactPath, scored, refused }, null, 2));
  } else {
    if (scored.length > 0) printTable(scored);
    for (const refusal of refused) {
      console.log(`AACR-RECUT refused ${refusal.rule} · ${refusal.code} · ${refusal.message}`);
    }
  }
  if (scored.length === 0) {
    // **A command that was asked a question and answered none is not a success**, and the exit code is the only part of
    // that a workflow can act on.
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('AACR-RECUT failed:', error && error.message);
  process.exit(1);
});
