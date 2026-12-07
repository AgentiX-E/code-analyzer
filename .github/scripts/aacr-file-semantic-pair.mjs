#!/usr/bin/env node
// **The command that reads a two-arm dispatch on the figure it was registered against.**
//
// §242.4 registered the code window with a claim, a design and a refusal condition. The design is a single dispatch that
// builds both arms; the comparison job prints the pair on the legacy arithmetic, because that is what its registrations
// are stated on. **This command prints the same pair on `scoring.fileSemantic.our`**, which is the figure the claim is
// about, and it exits non-zero on a refusal so a workflow cannot mistake one for a reading.
//
// **It works from the two artifacts and from nothing else.** No model, no network, no credential: the verdict is
// arithmetic over what the run already bought, which is why it can run in the `compare` job that deliberately has none.
//
// Usage:
//   aacr-file-semantic-pair.mjs --with <artifact.json> --without <artifact.json> [--varied-field codeContext]
//                               [--json <out.json>] [--markdown <out.md>]
//   aacr-file-semantic-pair.mjs --self-test

import { readFileSync, writeFileSync } from 'node:fs';

import {
  PAIR_REFUSALS,
  PairRefusal,
  readPair,
  renderPair,
  resolutionAt,
} from './lib/file-semantic-pair.mjs';
import { exactMcNemar } from './lib/paired-test.mjs';

function fixture({ covered, f1, findings, codeContext, slice = { skip: 0, requested: 50 } }) {
  return {
    corpus: 'fixture',
    corpusSlice: slice,
    prsReviewed: 1,
    configuration: { codeContext, budget: 12 },
    coverage: {
      protocol: 'fixture',
      byPullRequest: [
        { pr: 'https://github.com/example/repo/pull/1', goldens: 40, covered, emitted: findings },
      ],
    },
    scoring: {
      fileSemantic: {
        our: {
          precision: 0.4,
          recall: covered.length / 40,
          f1,
          findings,
          goldens: 40,
          coveredGoldens: covered.length,
        },
      },
    },
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(`self-test failed: ${message}`);
}

function selfTest() {
  // **Two splits whose exact p can be computed by hand.** Six with-only against one without-only is
  // 2 * (C(7,0) + C(7,1)) / 2^7 = 16 / 128 = 0.125; seven against none is 2 / 128. A test that reported the first as
  // significant would be reading the wrong tail, and seven discordant pairs where only the 7-0 split clears alpha is
  // exactly the resolution the refusal condition is written against.
  assert(exactMcNemar(6, 1) === 0.125, `expected p = 0.125 at 6/1, got ${exactMcNemar(6, 1)}`);
  assert(
    exactMcNemar(7, 0) === 0.015625,
    `expected p = 0.015625 at 7/0, got ${exactMcNemar(7, 0)}`,
  );
  const thin = resolutionAt(7, 100);
  assert(
    thin.difference === 7 && Math.abs(thin.resolution - 0.07) < 1e-12,
    'at 7 discordant pairs only a 7-0 split resolves, which is 0.07 of 100 goldens',
  );

  // **And one that is large enough to resolve a narrower difference**: at 23 discordant pairs the smallest significant
  // split is 11, so the resolution over 452 goldens is 11/452.
  const wide = resolutionAt(23, 452);
  assert(
    wide.pValue <= 0.05,
    `expected a significant split at 23 discordant pairs, got p = ${wide.pValue}`,
  );
  assert(
    wide.difference === 11,
    `expected the smallest significant split to be 11, got ${wide.difference}`,
  );
  assert(
    Math.abs(wide.resolution - 11 / 452) < 1e-12,
    'the resolution is the split divided by the goldens',
  );

  // **A resolution that cannot reach alpha is `Infinity`, not a large number.**
  assert(
    resolutionAt(2, 100).resolution === Infinity,
    'two discordant pairs cannot resolve anything',
  );

  // **Ten goldens the window reaches and the diff alone does not**, against zero it loses, out of forty scored: at ten
  // discordant pairs the smallest split that clears alpha is 8, so the resolution is 0.20 and the observed 0.25 clears it.
  const baseCovered = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const onCovered = [...baseCovered, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];

  const without = fixture({ covered: baseCovered, f1: 0.3, findings: 30, codeContext: false });
  const withWindow = fixture({ covered: onCovered, f1: 0.34, findings: 30, codeContext: true });

  const reading = readPair(withWindow, without);
  assert(reading.paired.both === 12, 'the pairing counts the goldens both arms reached');
  assert(reading.paired.withOnly === 10, 'the device side is the window arm');
  assert(
    reading.paired.withoutOnly === 0,
    'no golden is reached by the arm without the window alone',
  );
  assert(reading.delta.f1 > 0, 'the registered metric moved in the registered direction');
  assert(reading.verdict === 'confirmed', `expected confirmed, got ${reading.verdict}`);
  assert(reading.resolution.goldens === 40, 'the resolution is computed over the scored goldens');

  // **A pair whose arms differ in a second key is refused**, which is the failure §44 hit on a paid run.
  const secondKey = fixture({ covered: onCovered, f1: 0.34, findings: 30, codeContext: true });
  secondKey.configuration.budget = 8;
  let refused = null;
  try {
    readPair(secondKey, without);
  } catch (error) {
    refused = error;
  }
  assert(
    refused instanceof PairRefusal && refused.code === PAIR_REFUSALS.EXTRA_VARIED_FIELD,
    'a second varied key must be refused',
  );

  // **And a pair with no configuration difference names neither side as the device.**
  const sameAsOff = fixture({ covered: baseCovered, f1: 0.3, findings: 30, codeContext: false });
  refused = null;
  try {
    readPair(sameAsOff, without);
  } catch (error) {
    refused = error;
  }
  assert(
    refused instanceof PairRefusal && refused.code === PAIR_REFUSALS.NOT_VARIED,
    'an identical pair must be refused',
  );

  // **A missing coverage table is a refusal rather than a zero**, because "no coverage recorded" is not "nothing reached".
  const noCoverage = fixture({ covered: onCovered, f1: 0.34, findings: 30, codeContext: true });
  delete noCoverage.coverage;
  refused = null;
  try {
    readPair(noCoverage, without);
  } catch (error) {
    refused = error;
  }
  assert(
    refused instanceof PairRefusal && refused.code === PAIR_REFUSALS.NO_COVERAGE,
    'a missing coverage table must be refused',
  );

  // **A missing file-semantic reading is a refusal too**, because the legacy headline is a different metric.
  const noScore = fixture({ covered: onCovered, f1: 0.34, findings: 30, codeContext: true });
  delete noScore.scoring;
  refused = null;
  try {
    readPair(noScore, without);
  } catch (error) {
    refused = error;
  }
  assert(
    refused instanceof PairRefusal && refused.code === PAIR_REFUSALS.NO_SCORE,
    'a missing file-semantic reading must be refused',
  );

  // **A different slice is not a pair**, the defect §241 priced at 1.62 points of cross-dispatch spread.
  const otherSlice = fixture({
    covered: onCovered,
    f1: 0.34,
    findings: 30,
    codeContext: true,
    slice: { skip: 50, requested: 50 },
  });
  refused = null;
  try {
    readPair(otherSlice, without);
  } catch (error) {
    refused = error;
  }
  assert(
    refused instanceof PairRefusal && refused.code === PAIR_REFUSALS.DIFFERENT_SLICE,
    'a different slice must be refused',
  );

  // **The rendered table carries the verdict and the resolution**, so a report cannot quote the number without them.
  const rendered = renderPair(reading);
  assert(rendered.includes('Verdict: confirmed'), 'the rendered reading names the verdict');
  assert(
    rendered.includes('smallest difference this test resolves'),
    'the rendered reading names its own resolution',
  );

  process.stdout.write('SELF-CHECK OK\n');
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--self-test') args.selfTest = true;
    else if (flag === '--with') args.with = argv[++index];
    else if (flag === '--without') args.without = argv[++index];
    else if (flag === '--varied-field') {
      // **Repeatable, because a device may entail a second key.** `agent: on` carries `codeContext: true`, so the pair
      // that prices the reading agent differs in both and is still one device; the declared set is the experiment.
      (args.variedFields ??= []).push(argv[++index]);
    } else if (flag === '--json') args.json = argv[++index];
    else if (flag === '--markdown') args.markdown = argv[++index];
    else throw new Error(`unknown argument ${flag}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.selfTest) {
    selfTest();
    return;
  }
  if (!args.with || !args.without) {
    throw new Error('both --with and --without are required (or --self-test)');
  }
  const reading = readPair(
    JSON.parse(readFileSync(args.with, 'utf8')),
    JSON.parse(readFileSync(args.without, 'utf8')),
    { variedField: args.variedFields?.length ? args.variedFields : 'codeContext' },
  );
  const markdown = renderPair(reading);
  if (args.json) writeFileSync(args.json, `${JSON.stringify(reading, null, 2)}\n`);
  if (args.markdown) writeFileSync(args.markdown, `${markdown}\n`);
  process.stdout.write(`${markdown}\n`);
}

try {
  main();
} catch (error) {
  if (error instanceof PairRefusal) {
    process.stderr.write(`refused (${error.code}): ${error.message}\n`);
    process.exit(2);
  }
  throw error;
}
