#!/usr/bin/env node
// The gate over `benchmarks/owasp-benchmark.json`.
//
// **A benchmark score with no floor drifts.** Every number below can fall while the build stays green: a vocabulary
// entry that stops matching, a capture that stops recording an assignment, a sanitizer that starts swallowing real
// flows. This script states the floor each figure has to hold and fails when one does not, printing the measured
// value beside the floor it missed.
//
// The floors are the measured baseline, not an aspiration. They exist to catch regression, and they are raised in the
// same commit that raises the measurement.
//
// **Two trees, one gate (R-199).** The released v1.2 tree and the v1.2beta tag are different checkouts with different
// answer files and different testcode. Each is held to its own measured floor: the released tree's every figure is
// exact (TPR 1, FPR 0); the beta tree also has TPR 1 in every category, but flags 76 `crypto` cases its answer file
// calls safe — the beta testcode hardcodes `DESEDE/ECB` there, a real weak cipher, and reporting the code is correct.
// The beta precision gap is held at its measured value, not hidden by borrowing the released tree's zero. The gate
// reads the tree identity from the artifact and checks it against the shared registry, so a score cannot be floored
// under a tree it was not measured on.
//
// Usage: node scripts/owasp-benchmark-gate.js [--file benchmarks/owasp-benchmark[-beta].json]

const { readFileSync } = require('node:fs');
const { treeFromArtifact } = require('./lib/owasp-trees.mjs');

const FILE = process.argv.includes('--file')
  ? process.argv[process.argv.indexOf('--file') + 1]
  : 'benchmarks/owasp-benchmark.json';

/**
 * Each entry names the figure, where it lives, and its floor.
 *
 * `overall` is scored over all 2 740 cases including the four categories a flow analysis cannot answer, so its TPR is
 * necessarily low; the per-category floors are what actually detect a regression, because they are the categories
 * this engine claims.
 *
 * **Both directions are stated for the categories the propagator answers.** A taint engine can buy recall by reporting
 * more, so a floor on TPR alone lets precision fall silently: `taintSubset.fpr` is the figure that says whether the
 * recall is real, and the constants below assume it.
 *
 * **Two models produced the precision measured here, and both directions are held to the better one:**
 *
 *   - constant-condition folding — `(7 * 18) + num > 200 ? "constant" : param` to its reachable arm — closed 230 of the
 *     corpus's 403 false positives without losing a single true one;
 *   - the cross-function return summary closed a further 20, all of them `xss`, by asking the callee whether its
 *     returns read the argument at all. **No true positive was lost**: the 104 that the same change put at risk were
 *     values that vanish into a collection, and they are protected by the `lost` rule rather than by luck.
 *   - the escaping vocabulary gained Spring's `HtmlUtils.htmlEscape` and lost a suffix test that had made every name
 *     ending in `escape` a neutraliser, which closed 11 more — all of them `xss`, none of them a true positive.
 *   - **a container model** — `map.put("keyB", param)` then `bar = map.get("keyB")`, `list.add` with the `remove` and
 *     `get` that shuffle a position, `StringBuilder.append` and `toString` — turned the writers of the slot a read
 *     names into *uses* of the statement that read it. That closed 102 of the remaining false positives, recovered 51
 *     true positives that had been silent, and put every category at a lower FPR than it has ever held (`overall`
 *     0.7098 → 0.8228, `taintSubset` 0.5345 → 0.7192, `trustbound` 0.2326 → 0.0000).
 *   - **a name is not a variable** — the scope a declaration sits in — closed the last two, and it is the model that
 *     made the corpus's precision exact. `String value` in one loop and `Element value` in another are two variables
 *     that share a spelling, and one binding for the spelling carried the first one's taint to the second one's sink.
 *     A declaration now begins a variable, a write inside a variable's own scope joins it (a write is not a
 *     declaration, and the capture vocabulary spells both `variable.def`), and a write in a scope the first one does
 *     not contain begins a new one. Measured: false positives 2 → 0, **no true positive lost** (1207 before and
 *     after), `overall` 0.8515 → 0.8530, and every one of the eleven categories at FPR 0.0000.
 *   - **a statement's shape** — whether it keeps the value it computes — closed 38 of the last 40, and is the reason
 *     the ceilings below are what they are. A bare call statement (`map.put("k", param);`) throws its result away, so a
 *     value that reaches it may come back through a side effect and a callee cannot be answered for; a statement that
 *     writes a name (`bar = new String(decode(encode(param)))`) keeps the value, and the read on its third line did not
 *     vanish. Until the two were told apart, every nested call in a chain was a "cannot say", and the corpus's long
 *     copy-wrap-cut chains were all reported. Measured: `overall` 0.8228 → 0.8515, false positives 40 → 2, **no true
 *     positive lost** (1207 before and after), and ten of the eleven categories at FPR 0.0000.
 *   - **a sink's name** — the vocabulary that decides whether a call is a sink at all — is the model behind the largest
 *     single move in this file, and it restored recall without touching a single false positive. Two families were
 *     missing: `PrintWriter.printf(format, args)`, which the corpus writes hundreds of responses through and which the
 *     Java vocabulary did not list, and Spring's `JdbcTemplate` family (`query`, `queryForList`, `queryForMap`,
 *     `queryForObject`, `queryForLong`, `queryForRowSet`, `batchUpdate`), which is how the corpus reaches a database.
 *     A missing sink is not a conservative answer: the sources were already extracted, the path through the helper was
 *     already modelled, and the flow died at the last name because the vocabulary that names sinks did not contain it.
 *     Measured: `overall` 0.8530 → 0.9258, `xss` 0.6869 → 0.8943, `sqli` 0.7463 → 0.9375, true positives 1 207 → 1 310,
 *     **and false positives 0 → 0**. The two families are independent — `printf` recovered 51 and `JdbcTemplate` 52 —
 *     so a regression in either shows up as its own category's floor rather than as a rounded overall figure.
 * *   - **a receiver that is configured and then executed** — `argList.add("echo " + param)`, `pb.command(argList)`,
 *     `pb.start()` — is a container written and then read, and the sink at the end has no argument of its own. The
 *     `start` sink had been in the table the whole time: the engine knew where the danger landed and not how the value
 *     got there. `command` is now `append` and `start` is `read-all` on the same container model, which recovered 11
 *     `cmdi` cases; **both entries are inert on a receiver nothing wrote into**, so `timer.start()` stays quiet.
 *   - **a container handed to a call is read by that call**, which is the second half of the escape rule the container
 *     model already stated: `new ProcessBuilder(argList)` and `Runtime.exec(list)` receive the whole container, so the
 *     statement that hands it out reads what it held. **10 more `cmdi` cases**, and no false positive anywhere.
 *   - **a wrapper is a source when its body is one.** `SeparateClassRequest.getTheParameter(p)` returns
 *     `request.getParameter(p)`, and a matcher that compares the last dotted segment of the callee never saw it: **84
 *     of the corpus's silent vulnerable cases across seven categories** read their input through this helper and
 *     nothing else. **The same class spells `getTheValue` as `return "bar";`**, and injecting that one line measures
 *     `false positives 0 → 85` — which is why the entry is absent and a test asserts its absence.
 *
 * **Every floor is now 1 except `flows.tpr`**, and that is the measurement rather than a rounding: every vulnerable
 * case in the corpus is found and no safe case is reported, so a floor below 1 would let a case be lost while the build
 * stayed green. The four rule categories were already at 1 for the same reason - a rule names a construct, so a case
 * that has it is found. `flows.tpr` is not 1 and cannot be: it is measured over all 2 740 cases with all 1 415
 * vulnerable ones in the denominator, and 513 of those are the four categories only a rule can answer - so its ceiling
 * is 902/1 415, which is what it measures.

 * The container model is what justifies the ceiling this file now holds `overall.fpr` to. Its claim is not "the value
 * probably does not come back" but "it cannot": a container whose every access this function made is a call on a
 * binding, with literal keys throughout, holds exactly the values written under those keys — so a read under `keyA`
 * cannot return what was written under `keyB`. Everything outside that condition degrades to the whole container or to
 * `lost`, which is why the figure can be held at 0.031 rather than at a share of the corpus.
 *
 * So `overall.fpr` and `xss.fpr` are stated at what a model-aware engine measures, not at what a conservative one
 * measured: a regression to any of the five shows up as a figure above the ceiling rather than as a lower score.
 * **`xss.fpr` has fallen from 0.2105 to 0.0000 across those changes**, which is why it is a ceiling of its own rather
 * than a share of `overall`: the corpus's `xss` safe cases surfaced one commit at a time and the only figure that would
 * have shown one of them being undone is this one.
 *
 * **A ceiling at zero would be a gate that fails on a real finding**, so every figure's ceiling is stated as one case
 * of its own safe set — the noise a single genuine answer would add — and no more. Every category now measures zero
 * false positives, so every ceiling here is one case and none of them is zero: `overall` 0.0008 is one of its 1 325
 * safe cases, `xpathi` 0.05 is one of its 20, `trustbound` 0.0233 is one of its 43. The engine is exact on this
 * corpus, and "exact" as a bound would fail the build the first time it answered a case the corpus labels safe and the
 * code does not.
 */
const RULES = [
  ['overall.tpr', (r) => r.overall?.tpr, 1],
  ['overall.fpr', (r) => r.overall?.fpr, null, 0.0008],
  ['overall.score', (r) => r.overall?.score, 1],
  ['taintSubset.tpr', (r) => r.taintSubset?.tpr, 1],
  // **The category-weighted figure, and the one this engine is actually scored on.** Its TPR is lower than `overall`
  // because the four rule categories are not in it.
  ['taintSubset.fpr', (r) => r.taintSubset?.fpr, null, 0.0013],
  ['taintSubset.score', (r) => r.taintSubset?.score, 1],
  // The four categories a flow cannot answer, which now have a rule family of their own. **One is set to 1.0**: a
  // rule names a construct, so a case in these categories that has the construct is found and one that does not is not,
  // and a floor below 1 would let the family lose a case without failing.
  ['crypto.tpr', (r) => category(r, 'crypto')?.tpr, 1],
  // **`crypto` is the category the destination filter moved.** Its 85 false positives were all `fw.write(...)`, so its
  // FPR is now a figure that only a genuine response-body flow can raise; the ceiling is stated at 0.05 rather than 0
  // because a flow finding on a real response write would be a true positive of a different category and this file
  // should report it instead of failing the build.
  ['crypto.fpr', (r) => category(r, 'crypto')?.fpr, null, 0.05],
  ['hash.tpr', (r) => category(r, 'hash')?.tpr, 1],
  ['securecookie.tpr', (r) => category(r, 'securecookie')?.tpr, 1],
  ['weakrand.tpr', (r) => category(r, 'weakrand')?.tpr, 1],
  // The rules are also held to producing no noise at all on their own, which is the figure that says whether they are
  // worth their recall: `byEngine.rules` is the corpus scored by the rule family alone.
  ['rules.fpr', (r) => r.byEngine?.rules?.fpr, null, 0.001],
  // **The flow half is measured on its own too**, because the overall figure is carried by the rule families and a
  // propagator that stopped working would hide behind them. Every false positive in the corpus is a flow finding and
  // the rule families contribute none, so `flows.fpr` and `overall.fpr` are the same number reached by two routes;
  // stating both keeps a rule family that starts reporting from hiding behind a flow engine that stopped.
  ['flows.tpr', (r) => r.byEngine?.flows?.tpr, 0.6374],
  ['flows.fpr', (r) => r.byEngine?.flows?.fpr, null, 0.0008],
  ['cmdi.tpr', (r) => category(r, 'cmdi')?.tpr, 1],
  ['cmdi.fpr', (r) => category(r, 'cmdi')?.fpr, null, 0.008],
  // **`ldapi` had no floor at all**, which is how a category can reach 0.85 TPR in one commit and quietly halve in the
  // next: the only figure that would have moved is `overall`, and it moves by 1/2740 per case.
  ['ldapi.tpr', (r) => category(r, 'ldapi')?.tpr, 1],
  ['ldapi.fpr', (r) => category(r, 'ldapi')?.fpr, null, 0.032],
  ['pathtraver.tpr', (r) => category(r, 'pathtraver')?.tpr, 1],
  ['pathtraver.fpr', (r) => category(r, 'pathtraver')?.fpr, null, 0.0074],
  ['sqli.tpr', (r) => category(r, 'sqli')?.tpr, 1],
  ['sqli.fpr', (r) => category(r, 'sqli')?.fpr, null, 0.0043],
  ['trustbound.tpr', (r) => category(r, 'trustbound')?.tpr, 1],
  // **Zero false positives, and the ceiling is still not 0.** `trustbound` is 83 vulnerable cases and 43 safe ones, so
  // a genuine finding on one of the 43 would be a real answer this corpus happened not to label — and a gate that fails
  // on a real finding teaches the next person to widen the gate. One case of slack, and no more.
  ['trustbound.fpr', (r) => category(r, 'trustbound')?.fpr, null, 0.0233],
  ['xpathi.tpr', (r) => category(r, 'xpathi')?.tpr, 1],
  ['xpathi.fpr', (r) => category(r, 'xpathi')?.fpr, null, 0.05],
  ['xss.tpr', (r) => category(r, 'xss')?.tpr, 1],
  ['xss.fpr', (r) => category(r, 'xss')?.fpr, null, 0.0048],
];

/**
 * The beta tree's floors. **TPR is held exactly where the released tree is:** every one of its 1 415 vulnerable cases
 * is found, every category at 1. The difference is precision, and it is real: the beta answer file calls 76 `crypto`
 * cases safe while the beta testcode encrypts with `DESEDE/ECB`, which this rule reports. Those are true findings about
 * the code, so the ceiling is stated at the measured count plus one case of slack — not at zero, and not borrowed from
 * the released tree. Every non-crypto category still measures FPR 0 and is held there.
 */
const BETA_RULES = [
  ['overall.tpr', (r) => r.overall?.tpr, 1],
  ['overall.fpr', (r) => r.overall?.fpr, null, 0.058],
  ['overall.score', (r) => r.overall?.score, 0.9426],
  ['taintSubset.tpr', (r) => r.taintSubset?.tpr, 1],
  ['taintSubset.fpr', (r) => r.taintSubset?.fpr, null, 0.0013],
  ['taintSubset.score', (r) => r.taintSubset?.score, 1],
  ['crypto.tpr', (r) => category(r, 'crypto')?.tpr, 1],
  // 76 of 116 safe crypto cases carry DESEDE/ECB; 77/116 = 0.664 is one case of slack above the measurement.
  ['crypto.fpr', (r) => category(r, 'crypto')?.fpr, null, 0.664],
  ['hash.tpr', (r) => category(r, 'hash')?.tpr, 1],
  ['securecookie.tpr', (r) => category(r, 'securecookie')?.tpr, 1],
  ['weakrand.tpr', (r) => category(r, 'weakrand')?.tpr, 1],
  ['rules.fpr', (r) => r.byEngine?.rules?.fpr, null, 0.058],
  ['flows.tpr', (r) => r.byEngine?.flows?.tpr, 0.6374],
  ['flows.fpr', (r) => r.byEngine?.flows?.fpr, null, 0.0008],
  ['cmdi.tpr', (r) => category(r, 'cmdi')?.tpr, 1],
  ['cmdi.fpr', (r) => category(r, 'cmdi')?.fpr, null, 0.008],
  ['ldapi.tpr', (r) => category(r, 'ldapi')?.tpr, 1],
  ['ldapi.fpr', (r) => category(r, 'ldapi')?.fpr, null, 0.032],
  ['pathtraver.tpr', (r) => category(r, 'pathtraver')?.tpr, 1],
  ['pathtraver.fpr', (r) => category(r, 'pathtraver')?.fpr, null, 0.0074],
  ['sqli.tpr', (r) => category(r, 'sqli')?.tpr, 1],
  ['sqli.fpr', (r) => category(r, 'sqli')?.fpr, null, 0.0043],
  ['trustbound.tpr', (r) => category(r, 'trustbound')?.tpr, 1],
  ['trustbound.fpr', (r) => category(r, 'trustbound')?.fpr, null, 0.0233],
  ['xpathi.tpr', (r) => category(r, 'xpathi')?.tpr, 1],
  ['xpathi.fpr', (r) => category(r, 'xpathi')?.fpr, null, 0.05],
  ['xss.tpr', (r) => category(r, 'xss')?.tpr, 1],
  ['xss.fpr', (r) => category(r, 'xss')?.fpr, null, 0.0048],
];

/** The floors belong to the tree the artifact says it was scored on — never to whichever tree the gate defaults to. */
function floorsFor(treeName) {
  if (treeName === 'beta') return BETA_RULES;
  if (treeName === 'released') return RULES;
  throw new Error(`no floors for OWASP tree '${String(treeName)}'`);
}

function category(record, name) {
  return (record.categories ?? []).find((entry) => entry.category === name);
}

/** `ceiling` marks a figure that must stay *below* its bound, which is how FPR is stated. */
function row(name, value, floor, ceiling) {
  if (typeof value !== 'number' || Number.isNaN(value))
    return { row: `| ${name} | absent | — | ✗ |`, failure: `${name}: absent` };
  const bound = ceiling ?? floor;
  const ok = ceiling === null || ceiling === undefined ? value >= bound : value <= bound;
  const label = ceiling === null || ceiling === undefined ? `≥ ${floor}` : `≤ ${ceiling}`;
  return {
    row: `| ${name} | ${value.toFixed(4)} | ${label} | ${ok ? '✓' : '✗'} |`,
    failure: ok ? null : `${name}: ${value} against ${label}`,
  };
}

function main() {
  let record;
  try {
    record = JSON.parse(readFileSync(FILE, 'utf-8'));
  } catch (error) {
    console.error(`owasp gate: cannot read ${FILE}: ${error.message}`);
    process.exit(1);
  }

  // **Which tree was scored is a fact the artifact carries, checked against the registry before any figure is read.**
  // A forged SHA (or one copied from the other tree) is refused here, so a score cannot be floored under a tree it was
  // not measured on.
  let tree;
  try {
    tree = treeFromArtifact(record);
  } catch (error) {
    console.error(`owasp gate: ${error.message}`);
    process.exit(1);
  }

  // **A record that has lost its corpus is not a passing record.** The score means nothing without the case count it
  // was computed over, so both are required before any figure is read. Both pinned trees have the same shape.
  const cases = record.corpus?.cases;
  const vulnerable = record.corpus?.vulnerable;
  if (cases !== tree.cases || vulnerable !== tree.vulnerable) {
    console.error(
      `owasp gate: ${tree.name} corpus is ${cases} cases / ${vulnerable} vulnerable, expected ${tree.cases} / ${tree.vulnerable} — ` +
        'the labels and the testcode directory disagree, or the corpus is not this pinned tree',
    );
    process.exit(1);
  }

  const rows = [];
  const failures = [];
  for (const [name, read, floor, ceiling] of floorsFor(tree.name)) {
    const { row: line, failure } = row(name, read(record), floor, ceiling);
    rows.push(line);
    if (failure) failures.push(failure);
  }

  const summary = [
    '| figure | measured | bound | |',
    '|---|---|---|---|',
    ...rows,
    '',
    `tree: ${tree.name} · ref ${tree.ref} · ${record.corpus.repository} · ${cases} cases · ${vulnerable} vulnerable · ` +
      `answer file ${tree.expectedFile} sha256 ${record.corpus.expectedResultsSha256.slice(0, 16)}…`,
    `engine: ${record.engine.sources} sources, ${record.engine.sinks} sinks extracted`,
    `measured: ${record.measuredAt}`,
  ].join('\n');

  if (process.env.GITHUB_STEP_SUMMARY) {
    require('node:fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  }
  console.log(summary);

  if (failures.length > 0) {
    console.error(
      `\nowasp gate: ${failures.length} figure(s) below the floor\n  ${failures.join('\n  ')}`,
    );
    process.exit(1);
  }
  console.log('\nowasp gate: all figures hold');
}

main();
