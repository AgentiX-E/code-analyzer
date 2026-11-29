// Which symbols a per-name dead-code oracle can actually pass judgement on.
//
// `deadcode-oracle.py` answers "does this name occur anywhere other than where it is defined" by counting names
// across the whole package. That is decidable when a name has one definition. It is not decidable when it has two:
// flask defines `_make_timedelta` in both `app.py:72` and `sansio/app.py:53`, and the only reference
// (`sansio/app.py:225`) binds to the sansio copy by lexical scope. A name-count clears both definitions, so a product
// that reports the `app.py` copy as dead is scored `wrong` here — while `dead-code-gate.js`'s VERIFIED list requires
// exactly that report. The same finding cannot be both a required truth and a counted error.
//
// This module does not make the oracle claim more. The oracle keeps its conservative stance: a referenced name is
// never called dead. What this module does is say where that stance carries no information. A name with more than one
// definition is **ambiguous** — the oracle's name-count cannot tell which definition a reference binds to — and its
// definitions are removed from the decidable denominator, reported as `ambiguous` rather than folded into `wrong`.
// A name with one definition keeps its exact verdict, so genuine disagreements (a real `super()` call, for instance)
// stay in the `wrong` column and precision is not inflated.
//
// The oracle already emits every definition as `{ file, line, name }` in its `universe`, so no change to its counting
// logic is needed — only to how its output is read.

/** One definition as the Python and TypeScript oracles emit it. */
// (JSDoc type so this .mjs stays consumable from both plain Node and TypeScript without a build step.)
/** @typedef {{ file: string, line: number, name: string }} OracleSymbol */

/**
 * A stable identity for a definition. File and line are part of it so two same-named definitions in different files
 * (or the same file) never collapse into one id — collapsing them is exactly the defect being fixed.
 * @param {OracleSymbol} symbol
 * @returns {string}
 */
export function symbolId(symbol) {
  return `${symbol.file}::${symbol.line ?? 0}::${symbol.name}`;
}

/**
 * Group every definition by its bare name. A name is ambiguous when this group has more than one member.
 * @param {readonly OracleSymbol[]} universe
 * @returns {Map<string, OracleSymbol[]>}
 */
export function definitionsByName(universe) {
  const byName = new Map();
  for (const symbol of universe) {
    const list = byName.get(symbol.name);
    if (list === undefined) byName.set(symbol.name, [symbol]);
    else list.push(symbol);
  }
  return byName;
}

/**
 * The set of names defined more than once in an oracle universe, keyed by bare name.
 *
 * The committed dead-code artifact stores symbols as `file::name` (no line number), so a scorer reading that artifact
 * cannot use `symbolId`. It can still ask the decisive question — is this name defined more than once — from the
 * universe entries it already has. Definitions are deduplicated by (file, line, name) first, so a symbol repeated by a
 * reader does not manufacture an ambiguity.
 * @param {readonly OracleSymbol[]} universe
 * @returns {Set<string>}
 */
export function ambiguousNamesFromUniverse(universe) {
  const seen = new Set();
  const byName = new Map();
  for (const symbol of universe) {
    const id = symbolId(symbol);
    if (seen.has(id)) continue;
    seen.add(id);
    byName.set(symbol.name, (byName.get(symbol.name) ?? 0) + 1);
  }
  const ambiguous = new Set();
  for (const [name, count] of byName) if (count > 1) ambiguous.add(name);
  return ambiguous;
}

/**
 * Whether the oracle's per-name count can arbitrate a name. One definition — or none — is decidable; two or more
 * definitions mean a reference may bind to any of them, which a name-count cannot resolve.
 * @param {string} name
 * @param {Map<string, OracleSymbol[]>} byName
 * @returns {boolean}
 */
export function isAmbiguousName(name, byName) {
  const definitions = byName.get(name);
  return definitions !== undefined && definitions.length > 1;
}

/**
 * Classify every symbol in the oracle's universe against an oracle-dead set and a set of reported findings.
 *
 * Verdicts:
 *   - `correct`   — singly-defined, oracle-dead, and reported.
 *   - `wrong`     — singly-defined, not oracle-dead, and reported (a genuine, decidable disagreement).
 *   - `ambiguous` — the name has more than one definition; the oracle cannot arbitrate this row.
 *   - `live`      — singly-defined, not oracle-dead, not reported.
 *
 * `oracleDead` and `reported` are keyed by `symbolId`. Callers holding `file::name` keys (the older artifact format)
 * should map them onto universe entries by file and name before calling; the line is required, because two definitions
 * of the same name are the whole point.
 *
 * @param {{ universe: readonly OracleSymbol[], oracleDead?: ReadonlySet<string>, reported?: ReadonlySet<string> }} input
 */
export function classifySymbols({ universe, oracleDead = new Set(), reported = new Set() }) {
  const byName = definitionsByName(universe);
  const byId = new Map();
  const counts = { correct: 0, wrong: 0, ambiguous: 0, live: 0 };

  for (const symbol of universe) {
    const id = symbolId(symbol);
    let verdict;
    if (isAmbiguousName(symbol.name, byName)) {
      verdict = 'ambiguous';
    } else if (oracleDead.has(id)) {
      verdict = reported.has(id) ? 'correct' : 'live';
    } else {
      verdict = reported.has(id) ? 'wrong' : 'live';
    }
    byId.set(id, verdict);
    counts[verdict]++;
  }

  // Precision is measured only over rows the oracle can decide. Ambiguous rows are reported, not silently dropped,
  // and never enter the denominator.
  const denominator = counts.correct + counts.wrong;
  return {
    byId,
    counts,
    byName,
    decidable: {
      denominator,
      precision: denominator === 0 ? null : counts.correct / denominator,
    },
  };
}
