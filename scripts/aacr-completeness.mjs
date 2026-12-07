#!/usr/bin/env node
// **The command a workflow runs so that an incomplete run cannot be quoted as a figure.**
//
//     node scripts/aacr-completeness.mjs --bench benchmarks/aacr-bench.json
//
// Exits 0 when every row behind the published triple was reachable, and 1 - with the reason and the three facts that
// decide it - when it was not. **It runs after the upload rather than before it**, because an audit that destroys its
// evidence is the failure §155 repaired: the artifact lands first, the verdict is pronounced on it, and a red job still
// means the claim is not quotable.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { COMPLETENESS_REFUSALS, completenessOf } from './lib/completeness.mjs';

function argv(tokens) {
  const options = { bench: 'benchmarks/aacr-bench.json', json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--json') options.json = true;
    else if (token === '--bench') options.bench = tokens[(at += 1)] ?? options.bench;
  }
  return options;
}

const options = argv(process.argv.slice(2));
const path = resolve(process.cwd(), options.bench);

if (!existsSync(path)) {
  console.error(`AACR-COMPLETENESS: no artifact at ${path}`);
  process.exit(1);
}

const artifact = JSON.parse(readFileSync(path, 'utf8'));
const verdict = completenessOf(artifact);

if (options.json) {
  process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
} else {
  const f = verdict.facts;
  console.log(
    `AACR-COMPLETENESS ${verdict.complete ? 'reachable' : 'INCOMPLETE'} · pull requests ${String(f.prsReviewed)}` +
      ` · reading arm ${String(f.agentPulls)} · silent rows ${String(f.silentPullRequests)}` +
      ` · credit ${String(f.creditBefore)} → ${String(f.creditAfter)}` +
      ` · calls ${String(f.calls)} (${String(f.failures)} failed)`,
  );
  for (const reason of verdict.reasons) console.log(`  ${reason.code}: ${reason.detail}`);
  if (!verdict.complete) {
    console.log(
      `\nThe figure in this artifact may not be quoted. ${Object.values(COMPLETENESS_REFUSALS).join(' / ')} — ` +
        'each names a row of the denominator the model never saw.',
    );
  }
}

process.exit(verdict.complete ? 0 : 1);
