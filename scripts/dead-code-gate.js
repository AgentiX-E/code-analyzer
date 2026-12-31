#!/usr/bin/env node
/**
 * Dead-code gate — story 10's floor, and its ratchet.
 *
 * **A dead-code tool can always raise its recall by claiming more**, so this gate holds two things at once: a floor under
 * the recall measured against an independent reader, and a **ceiling over the number of claims**. The figures in
 * `benchmarks/dead-code.json` may improve and may not drift upward by adding noise.
 *
 * **Every row is checked, not the total.** A corpus that lost its call graph, or a run where the competitor failed to
 * install, would otherwise be averaged away by a healthy corpus beside it — the failure mode the call-graph gate was
 * written against after a checkout with 174 files produced zero edges and the summary still looked fine.
 *
 * **Every language is checked, too.** `vulture` covers Python's two questions; nothing covers TypeScript's, so the
 * TypeScript half is scored against `scripts/deadcode-oracle-ts.mjs`. A gate that only held the Python half would pass on
 * a product whose TypeScript report said a library has no API.
 *
 * Three rules are specific to this feature:
 *
 *   1. **Hand-verified findings must still be there.** `VERIFIED` lists symbols a human read the source for. The oracle
 *      is mechanical and cannot see a shadowed duplicate (`_make_timedelta` is defined twice in flask, and only the copy
 *      in `sansio/app.py` is called), so the ground truth for those is the source and the gate asserts it survives.
 *   2. **A pristine library must produce nothing.** `zod` re-exports every name it declares; a report that finds dead code
 *      in it is reporting its own resolution.
 *   3. **The assertion load must be smaller than the competitor's, by an order of magnitude.** That is the whole claim:
 *      same recall, a fraction of the noise.
 *
 * Usage:  node scripts/dead-code-gate.js [benchmarks/dead-code.json] [--json]
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ARTIFACT = 'benchmarks/dead-code.json';

/**
 * Floors per corpus. `findings` is a **ceiling**: the corpus may report fewer, never more.
 *
 * The numbers are the measured figures of the run that gave every declaration an identity of its own, so a change that
 * makes the analysis noisier fails here rather than in a reader's trust.
 */
const FLOORS = {
  'pallets/flask': { findings: 3, recall: 1, confirmed: 2 },
  // **Four became two in iteration 49**, and both of the two are claims the oracle also makes. `_clean_status` was
  // reported because the setter that calls it shared its name with a *parameter* of `__init__`, so the edge left from a
  // declaration that cannot call anything; `_DictAccessorProperty` was reported because a generic base
  // (`class environ_property(_DictAccessorProperty[T])`) recorded no base at all.
  'pallets/werkzeug': { findings: 2, recall: 1, confirmed: 2 },
  // **Nothing.** `zod` publishes every name it declares through `src/index.ts`, so a finding here is a finding about
  // this product's resolution rather than about zod.
  'colinhacks/zod': { findings: 0, recall: null, confirmed: 0 },
  // **JavaScript measured on Preact's ESM source (`src/`, 14 files, a decidable universe of 33 declarations).** Zero
  // findings is the correct answer here: the oracle's universe holds no dead declaration and the exported
  // `Component`'s `setState` / `forceUpdate` are public prototype members of an exported constructor. `ts-prune`
  // reported 43 lines on the same checkout, all outside the universe (33 entry re-exports or `.d.ts` declarations,
  // 10 not considered live by either surface).
  'preactjs/preact': { findings: 0, recall: null, confirmed: 0 },
  // **Two became zero.** Both were `get` and `set`, the accessors of an object literal passed to
  // `Object.defineProperty` — a member of a value nobody can name, which is not a declaration.
  //
  // **The recall debt recorded here was false, and is discharged in R-191.** It read "the oracle's one dead symbol is
  // `genDebugFunction`; the product misses it; make recall rise to 1." Source check: `genDebugFunction` is the default
  // export of `lib/utils/debug.ts`, imported as `Debug` by `lib/utils/index.ts` and called eleven times across the
  // shipped `lib/` (`Debug("redis")`, `Debug("dataHandler")`, ...). The product was right to keep it alive. The oracle
  // called it dead only because it counted the declaration's own spelling and never followed the import alias — a
  // violation of its "generous about liveness" contract. `scripts/lib/deadcode-alias.mjs` now resolves default imports,
  // named imports and re-export chains, so the oracle's decidable dead set here is empty and recall is `null` (no
  // positive to measure), exactly as on `colinhacks/zod`. Reporting the symbol dead to satisfy the old debt would have
  // been a false positive; the instrument, not the product, was wrong.
  //
  // The floor stays `0` rather than being removed: a future oracle regression that reintroduces a decidable dead
  // symbol is still held to a zero floor, and the artifact's `recall: null` is checked against `oracleDead: 0` below.
  'redis/ioredis': { findings: 0, recall: 0, confirmed: 0 },
  // **Java measured with PMD 7.7.0's `UnusedPrivateMethod` on `JodaOrg/joda-time@v2.13.0` (`src/main/java`, 166 files,
  // 187 private methods in the oracle's universe, 8 published surfaces).** Zero findings is the measured figure: the
  // oracle's decidable dead set is empty and the two PMD claims are overloads `assemble` calls. `competitorMinimum` is
  // `2` rather than the default ten because this rule is narrower than vulture — it asks only about private methods,
  // and a run that failed to install PMD prints zero, which the floor still refuses.
  'JodaOrg/joda-time': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 2 },
  // **The second and third Java corpora, both measured with PMD 7.7.0's `UnusedPrivateMethod` and `javac`'s tree
  // API.** `google/gson@gson-parent-2.15.0` (`gson/src/main/java`, 86 files, 140 private methods in the oracle's
  // universe) and `apache/commons-lang@rel/commons-lang-3.17.0` (`src/main/java`, 249 files, 227 private methods).
  // PMD, the oracle and the product all report zero dead code on both. Between them the checkouts exposed one product
  // defect: the per-file name index filed a class and its own constructor as two declarations of one name and refused
  // every mention of the type, which reported six private rule classes of commons-lang dead (the public formatter
  // selects them through `TwoDigitMonthField.INSTANCE`) and Gson's anonymously extended `BoundField` and
  // `LinkedTreeMapIterator` dead (the type reference of `new BoundField(...) { ... }` resolved to nothing). The type
  // now owns the name and the constructor yields to it. `competitorMinimum: 0` is the observed count;
  // `assertCompetitorRan` still refuses a PMD run that crashed.
  'google/gson': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 0 },
  'apache/commons-lang': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 0 },
  // **Kotlin measured with detekt 1.23.8 `UnusedPrivateMember` on `JetBrains/Exposed@0.50.1`
  // (`exposed-core/src/main/kotlin`, 77 files, 68 private functions in the oracle's universe).** Both the oracle and
  // detekt report zero dead private functions on a detekt-linted library, and the product reports zero too: the 48
  // findings this corpus once carried were the delegate body lambda swallowing `Transaction`'s members, local
  // functions, `override` members whose base is the JDK, package-level wildcards and companion `invoke` - each fixed
  // in R-359. `competitorMinimum: 0` is the observed count; `assertCompetitorRan` in the quality script still refuses
  // a detekt run that crashed.
  'JetBrains/Exposed': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 0 },
  // **Kotlin Multiplatform's shared source set, `square/okio@3.19.0` (`okio/src/commonMain/kotlin`, 41 files, 13
  // private functions in the oracle's universe).** detekt reports zero and so does the product after R-359: extension
  // calls (`String.toSlash`, `Byte.toSlash`), `expect` class members (`ByteString.internalGet`, `write`), and
  // module-internal helpers consumed by `jvmMain`/`nonJvmMain`/`appleMain` (`commonInternalGet`,
  // `commonEqualsConstantTime`, `decodeHexIgnoreWhitespace`, `reverseBytes`) are no longer reported dead.
  'square/okio': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 0 },
  // **Groovy measured with CodeNarc 3.6.0 `UnusedPrivateMethod` on `apache/groovy@GROOVY_4_0_26`'s
  // `groovy-ginq` module (`subprojects/groovy-ginq/src/main/groovy`, 9 files, 70 private methods in the oracle's
  // universe).** The compiler oracle and CodeNarc both say two methods are dead: `GinqAstWalker.groovy`'s
  // `putMetaDataMethodCall` (line 1129) and `isVisitingSelect` (line 1495); the product reports the same two
  // after R-360. The other six methods that looked dead before the round are live: four are Groovy property
  // accessors reached as properties (`metaDataMapName`, `supplyAsyncLambdaParamName`, `visitingWindowFunction`,
  // `rowNumberUsed`) and two are the runtime's `$static_methodMissing` / `$static_propertyMissing` hooks.
  'apache/groovy': { findings: 2, recall: 1, confirmed: 0, competitorMinimum: 2 },
  // **The second Groovy corpus, spockframework/spock@spock-2.5 (`spock-core/src/main/groovy`, 8 files, 23 private
  // methods in the oracle's universe).** CodeNarc 3.6.0 reports zero and the oracle reports zero; the product
  // reports zero after R-365 fixed three defects the checkout exposed: a JavaResolver crash on a field named `_`
  // (underscore_pattern, not identifier), two synthetic closure literals reported as dead functions, and a Groovy
  // text reader that read `//Override class file version` as a `class` declaration named `file`.
  // `competitorMinimum: 0` is the observed count; `assertCompetitorRan` still refuses a CodeNarc run that crashed.
  'spockframework/spock': { findings: 0, recall: null, confirmed: 0, competitorMinimum: 0 },
  // **Swift measured with SwiftLint 0.65.1's `unused_declaration` on `apple/swift-log@1.6.3` (`Sources/Logging`, 4
  // files, 6 private and fileprivate functions in the oracle's universe).** The compiler-parser oracle and the
  // product both report zero dead private declarations. After R-368 the product also reports the two uncalled
  // internal helpers, `withReaderLockVoid` and `withWriterLockVoid` (SwiftLint agrees); SwiftLint's remaining three
  // claims are `bootstrapInternal` (two overloads) and `withLockVoid`, which the package's own test target calls, so
  // the product's executed surface (tests are roots) keeps them alive while SwiftLint, which lints `Sources/` alone,
  // does not see those calls.
  'apple/swift-log': { findings: 2, recall: null, confirmed: 0, competitorMinimum: 5 },
  // **The second Swift corpus, `krzyzanowskim/CryptoSwift@1.8.4` (`Sources/CryptoSwift`, 113 files, 54 private
  // functions in the oracle's universe).** After R-368 the product reports **19 findings** (11 shared with SwiftLint's
  // 29 and four extra declarations outside the private-function universe; the oracle's one decidable dead function
  // `Blowfish.reset` is found), **345 published declarations rescued**, and SwiftLint's 16 extra findings are explained
  // by the rules that keep them alive (14 of 16). Assertion load is 19/29 for this corpus and 27/408 across the record
  // (6.6 %), under the 10 % ceiling.
  'krzyzanowskim/CryptoSwift': { findings: 19, recall: 1, confirmed: 0, competitorMinimum: 29 },
};

/**
 * Symbols a human read the source for, and which the gate requires the product to keep reporting.
 *
 * `_path_is_ancestor` is also what the oracle finds, so it is the intersection both readers agree on.
 * `_make_timedelta` is the one **no competitor reports and no oracle can see**: it is defined twice in flask, and the
 * corpus only calls the copy in `sansio/app.py`, so a reader that keys on the *name* — vulture does, and so does the
 * oracle — has to conclude that the name is used. It is the case for a report that resolves per declaration.
 */
const VERIFIED = {
  'pallets/flask': ['src/flask/cli.py::_path_is_ancestor', 'src/flask/app.py::_make_timedelta'],
  'pallets/werkzeug': [
    'src/werkzeug/routing/rules.py::_find',
    'src/werkzeug/routing/rules.py::_encode_query_vars',
  ],
  'colinhacks/zod': [],
  'redis/ioredis': [],
  'JodaOrg/joda-time': [],
  'google/gson': [],
  'apache/commons-lang': [],
  'JetBrains/Exposed': [],
  'square/okio': [],
  'apache/groovy': [],
  'spockframework/spock': [],
  'apple/swift-log': [],
  'krzyzanowskim/CryptoSwift': [],
};

/** The competitor must have run at all: a crashed tool is not a tool that found nothing. */
const MINIMUM_COMPETITOR_FINDINGS = 10;

/** Our total claims, across every corpus, must be no more than this fraction of the competitors'. */
const MAXIMUM_ASSERTION_RATIO = 0.1;

function check(artifact) {
  const messages = [];
  const rows = Array.isArray(artifact.rows) ? artifact.rows : [];
  if (rows.length === 0) {
    messages.push(
      'the artifact holds no rows: a run that measured nothing is not a run that passed',
    );
    return messages;
  }
  const languages = new Set(rows.map((row) => String(row.language)));
  for (const language of [
    'python',
    'typescript',
    'javascript',
    'java',
    'kotlin',
    'groovy',
    'swift',
  ]) {
    if (!languages.has(language)) {
      messages.push(`no corpus was measured for ${language}: that language is unmeasured`);
    }
  }

  let ours = 0;
  let theirs = 0;

  for (const row of rows) {
    const name = String(row.repo ?? '(unnamed)');
    const floor = FLOORS[name];
    if (floor === undefined) {
      messages.push(`${name}: no floor is declared for this corpus, so nothing holds it`);
      continue;
    }
    if (!Number.isFinite(row.callEdges) || row.callEdges <= 0) {
      messages.push(
        `${name}: ${String(row.callEdges)} call edges — every finding below it is an artefact of the graph`,
      );
    }
    if (!Number.isFinite(row.considered) || row.considered <= 0) {
      messages.push(`${name}: nothing was considered`);
    }
    // **The floor on findings is per corpus when the competitor's rule is narrower than the language.** Ten is the
    // default for tools that answer a library-sized question; PMD's single private-method rule found two on joda-time,
    // and a corpus may pin a `competitorMinimum` that is its own observed count rather than everyone else's.
    const competitorMinimum = floor.competitorMinimum ?? MINIMUM_COMPETITOR_FINDINGS;
    if (!Number.isFinite(row.competitorTotal) || row.competitorTotal < competitorMinimum) {
      messages.push(
        `${name}: the competitor reported ${String(row.competitorTotal)} findings — it did not run, and a comparison against a run that did not happen is not a comparison`,
      );
    }

    const findings = Number(row.oursDead);
    ours += Number.isFinite(findings) ? findings : 0;
    theirs += Number(row.competitorTotal ?? 0);
    if (!Number.isFinite(findings)) {
      messages.push(`${name}: the finding count is not a number`);
    } else if (findings > floor.findings) {
      messages.push(
        `${name}: ${String(findings)} findings, ceiling ${floor.findings} — the figure may fall and may not rise, because a tool that reports more is not a tool that found more`,
      );
    }

    // **Recall is measured against the oracle over the oracle's decidable universe**, and only where that universe holds
    // a positive. A corpus with nothing dead in it cannot demonstrate recall, and reporting `null` as zero would make
    // silence look like a miss.
    const decidable = row.decidable ?? {};
    const oracleDead = Number(decidable.oracleDead ?? 0);
    const recall = typeof decidable.ours?.recall === 'number' ? decidable.ours.recall : null;
    if (floor.recall !== null && oracleDead > 0) {
      if (recall === null || recall < floor.recall) {
        messages.push(
          `${name}: recall ${String(recall)} against ${String(oracleDead)} oracle-dead symbols, floor ${String(floor.recall)}`,
        );
      }
    } else if (oracleDead === 0 && findings > 0) {
      // **A finding where the oracle has no positive is a claim nobody else can confirm.** Allowed — the oracle is a
      // lower bound — but it has to be a small number, or it means the universe and the product disagree about the world.
      if (findings > 2) {
        messages.push(
          `${name}: ${String(findings)} findings against an oracle universe with no dead symbols`,
        );
      }
    }

    // **The hand-verified findings**, which is where a mechanical reader runs out.
    const reported = new Set(
      ['agree', 'oursOnly'].flatMap((bucket) =>
        (row.rows?.[bucket] ?? []).map(
          (finding) => `${String(finding.file)}::${String(finding.name)}`,
        ),
      ),
    );
    // **A hand-verified finding cannot also be a decidable oracle error.** `VERIFIED` asserts a human read the source
    // and confirmed the symbol is dead; `oracleSays: 'referenced'` asserts the oracle decisively denies it. Both may
    // appear under `oursOnly` at once — which would make the gate affirm the finding while the precision denominator
    // counted it as `wrong`. A name defined more than once is recorded as `ambiguous` instead (the oracle cannot
    // arbitrate lexical binding), and that is consistent with VERIFIED. Only the decidable denial is a contradiction.
    const decidableDenials = new Set(
      (row.rows?.oursOnly ?? [])
        .filter((finding) => finding.oracleSays === 'referenced')
        .map((finding) => `${String(finding.file)}::${String(finding.name)}`),
    );
    for (const expected of VERIFIED[name] ?? []) {
      if (!reported.has(expected)) {
        messages.push(`${name}: ${expected} was verified by hand and is no longer reported`);
      } else if (decidableDenials.has(expected)) {
        messages.push(
          `${name}: ${expected} is verified by hand but recorded as referenced — a hand-verified finding cannot be a decidable oracle error`,
        );
      }
    }
    const confirmed = verifiedPresent(row, VERIFIED[name] ?? []);
    if (confirmed < floor.confirmed) {
      messages.push(
        `${name}: ${String(confirmed)} verified findings present, floor ${String(floor.confirmed)}`,
      );
    }

    // **And the claim the whole feature rests on**: the competitor's non-agreeing findings must be ones this product can
    // account for. A row where the competitor reported something neither tool places is evidence the oracle or the
    // universe changed, not that the product improved.
    const theirsOnly = Number(row.comparison?.competitorOnly);
    const placed = (row.rows?.competitorOnly ?? []).filter(
      (finding) =>
        typeof finding.ourVerdict === 'string' &&
        finding.ourVerdict !== 'not considered live by either surface',
    ).length;
    if (Number.isFinite(theirsOnly) && theirsOnly > 0 && placed / theirsOnly < 0.5) {
      messages.push(
        `${name}: only ${String(placed)} of ${String(theirsOnly)} competitor findings carry a rule that explains them — the comparison is not showing what it claims`,
      );
    }

    console.log(
      `${name} (${String(row.language)}): ${String(findings)} findings (ceiling ${floor.findings}), ` +
        `oracle-dead ${String(oracleDead)}, recall ${String(recall)}; ` +
        `${String(row.competitor)} ${String(row.competitorTotal)} findings, ${String(placed)}/${String(theirsOnly)} explained`,
    );
  }

  // **The order-of-magnitude claim, stated as a ratio rather than as prose.** If this ever fails, the product has become
  // as noisy as the tools it replaces, whatever its recall says.
  if (theirs > 0) {
    const ratio = ours / theirs;
    if (ratio > MAXIMUM_ASSERTION_RATIO) {
      messages.push(
        `${String(ours)} claims against ${String(theirs)} — ${(ratio * 100).toFixed(1)} % of the competitors', over the ${String(MAXIMUM_ASSERTION_RATIO * 100)} % the claim allows`,
      );
    }
    console.log(
      `assertion load: ${String(ours)} claims against ${String(theirs)} (${(ratio * 100).toFixed(1)} %)`,
    );
  }

  return messages;
}

function verifiedPresent(row, expected) {
  const reported = new Set(
    ['agree', 'oursOnly'].flatMap((bucket) =>
      (row.rows?.[bucket] ?? []).map(
        (finding) => `${String(finding.file)}::${String(finding.name)}`,
      ),
    ),
  );
  return expected.filter((item) => reported.has(item)).length;
}

function main() {
  const target = path.resolve(process.argv[2] ?? DEFAULT_ARTIFACT);
  const artifact = JSON.parse(fs.readFileSync(target, 'utf8'));
  const messages = check(artifact);
  if (process.argv.includes('--json')) {
    process.stdout.write(
      `${JSON.stringify({ passed: messages.length === 0, messages }, null, 2)}\n`,
    );
  }
  if (messages.length > 0) {
    for (const message of messages) console.error(`dead-code-gate: ${message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`dead-code-gate: ${String(artifact.rows.length)} corpora held to their floors`);
}

if (require.main === module) main();

module.exports = { check, FLOORS, VERIFIED };
