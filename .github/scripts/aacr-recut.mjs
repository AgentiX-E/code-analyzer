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
// **Three readings, one command.** `--check` audits the artifact against itself - the keep bitmap the run wrote, the
// emission steps the artifact says it ran, and the figure it published - and exits non-zero when they disagree, because a
// record that can only be re-read cannot be audited. `--profile` prints the population each recorded fact carries, which
// is the table a precision hypothesis is read from. Neither takes a rule; both are about the artifact.
//
// **Usage**
//
//     node .github/scripts/aacr-recut.mjs --artifact benchmarks/aacr-bench.json
//     node .github/scripts/aacr-recut.mjs --rule all-emission --rule cap:12 --rule chain
//     node .github/scripts/aacr-recut.mjs --steps '[{"kind":"drop","categories":["test","architecture"]}]'
//     node .github/scripts/aacr-recut.mjs --check
//     node .github/scripts/aacr-recut.mjs --profile
//     node .github/scripts/aacr-recut.mjs --json > benchmarks/aacr-recut.json

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  RetableRefusal,
  priceEveryRule,
  recut,
  recordAgrees,
  recordAuditClean,
  rowProfile,
} from './lib/recut.mjs';

/**
 * **The product's own policy, loaded from the build so this script cannot own a second copy of it.**
 *
 * Both halves are the shipped ones: `reviewPathClass` decides the classes a path rule tests, and `applyEmissionPolicy`
 * applies the steps a chain replays. **A re-cut carrying its own copy of either would price a rule nobody runs.**
 */
async function productPolicy() {
  try {
    const module = await import('../../packages/intelligence/dist/review/emission-policy.js');
    return {
      pathClass: typeof module.reviewPathClass === 'function' ? module.reviewPathClass : null,
      applyPolicy:
        typeof module.applyEmissionPolicy === 'function' ? module.applyEmissionPolicy : null,
    };
  } catch {
    return { pathClass: null, applyPolicy: null };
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

/** The audit: three statements about one set of rows, and the differences between them. */
function printCheck(report) {
  const line = (label, score) =>
    score === null
      ? `${label.padEnd(18)}  (not computable)`
      : `${label.padEnd(18)}  ${String(score.findings).padStart(5)} findings  ` +
        `${String(score.coveredGoldens).padStart(4)} goldens  f1 ${percent(score.f1)}`;
  console.log('AACR-RECUT check');
  console.log(line('the run kept', report.bitmap));
  console.log(line('its rule keeps', report.replay));
  console.log(
    `the artifact publishes  ${report.published === null ? '(no figure)' : `f1 ${percent(report.published.f1)}`}`,
  );
  for (const refusal of report.refused) {
    console.log(`AACR-RECUT refused ${refusal.rule} · ${refusal.code} · ${refusal.message}`);
  }
  for (const agreement of report.agreements) console.log(`AACR-RECUT agrees ${agreement}`);
  for (const entry of report.drift) {
    console.log(
      `AACR-RECUT DRIFT ${entry.against} · ${entry.field} · recorded ${String(entry.recorded)} · ` +
        `computed ${String(entry.computed)}`,
    );
  }
}

/** Where the matches are, by the facts the record carries. */
function printProfile(profile) {
  console.log(
    `AACR-RECUT profile · ${profile.rows} rows · ${profile.reaching} reach a reference comment`,
  );
  for (const field of ['category', 'pathClass', 'inDiff']) {
    const groups = profile.groups[field];
    if (groups.length === 0) {
      console.log(`  ${field}: not recorded`);
      continue;
    }
    console.log(`  ${field}`);
    for (const group of groups) {
      console.log(
        `    ${group.value.padEnd(14)} ${String(group.rows).padStart(4)} rows  ` +
          `${String(group.reaching).padStart(4)} reach  ${String(group.goldens).padStart(4)} goldens  ` +
          `upper bound ${percent(group.hitRate)}`,
      );
    }
  }
  if (profile.missing.length > 0) console.log(`  not recorded: ${profile.missing.join(', ')}`);
}

async function main() {
  const artifactPath = resolve(process.cwd(), argument('artifact', 'benchmarks/aacr-bench.json'));
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  const { pathClass, applyPolicy } = await productPolicy();
  const options = {
    ...(pathClass === null ? {} : { pathClass }),
    ...(applyPolicy === null ? {} : { applyPolicy }),
  };

  if (process.argv.includes('--check')) {
    const report = recordAgrees(artifact, options);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ artifact: artifactPath, check: report }, null, 2));
    } else printCheck(report);
    // **A drift is a failure a workflow can act on.** The exit code is the only part of a report a job reads.
    // `--allow-missing-golden-paths` accepts only the single refusal a v2 record cannot avoid (its published figure is
    // computed over located goldens it never recorded); a drift, a missing replay or any other refusal still exits 1.
    const clean = recordAuditClean(report, {
      allowUnlocatedPublished: process.argv.includes('--allow-missing-golden-paths'),
    });
    if (!clean) process.exitCode = 1;
    return;
  }

  if (process.argv.includes('--profile')) {
    const profile = rowProfile(artifact, options);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ artifact: artifactPath, profile }, null, 2));
    } else printProfile(profile);
    return;
  }

  /**
   * **A hypothesis, stated as the product's own steps.**
   *
   * `--steps` is what turns the profile's diagnostic into a price: the same rows, the same verdicts, one step changed,
   * and the answer at ¥0. The JSON is the `emissionRules.shipped.steps` vocabulary - `drop`, `keep-category`,
   * `drop-path-class`, `budget` - because a hypothesis in another vocabulary would price a rule the command cannot run.
   */
  const stepsJson = argument('steps', null);
  if (stepsJson !== null) {
    let steps;
    try {
      steps = JSON.parse(stepsJson);
    } catch (error) {
      console.error(`AACR-RECUT failed: --steps is not JSON: ${String(error)}`);
      process.exit(1);
    }
    let score;
    try {
      score = recut(artifact, { id: 'chain', steps }, options);
    } catch (error) {
      if (!(error instanceof RetableRefusal)) throw error;
      console.error(`AACR-RECUT refused chain · ${error.code} · ${error.message}`);
      process.exit(1);
    }
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ artifact: artifactPath, steps, scored: [score] }, null, 2));
    } else {
      // **The steps are printed above the figure**, because a number without the rule that produced it is a number a
      // reader has to take on trust.
      console.log(`AACR-RECUT hypothesis · ${JSON.stringify(steps)}`);
      printTable([score]);
    }
    return;
  }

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
    if (!applyPolicy) {
      console.log(
        'AACR-RECUT chain not priced: the build of packages/intelligence is absent, and this script will not carry a ' +
          'second implementation of the emission policy',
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
