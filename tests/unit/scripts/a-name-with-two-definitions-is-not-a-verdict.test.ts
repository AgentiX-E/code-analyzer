// **A private name defined twice is not a verdict any per-name reader can give.**
//
// `deadcode-oracle.py` asks one mechanical question — does the name occur anywhere other than where it is defined —
// and counts occurrences across the whole package. That question is decidable for a name with one definition. It is
// **not** decidable when the name has two: flask defines `_make_timedelta` in both `app.py:72` and
// `sansio/app.py:53`, and the only reference (`sansio/app.py:225`) binds to the latter by lexical scope. A per-name
// count sees "the name is referenced" and clears **both** definitions, so a product that (correctly) reports the
// `app.py` copy as dead is scored `wrong` — while `dead-code-gate.js`'s VERIFIED list requires exactly that report.
// One part of the project calls a finding correct; another calls it an error. That is a measurement defect, not a
// product defect, and it has to be classified as what it is: **ambiguous**, neither right nor wrong, and removed
// from the decidable denominator rather than silently counted as a false positive.
//
// The fix is a pure function over the oracle's own `universe` (which already carries every definition's file, line
// and name). The oracle keeps its conservative lower-bound stance — it still never claims a referenced name is dead.
// What changes is only how a report is *scored* against it: where the oracle cannot arbitrate, the score says so.

import { describe, expect, it } from 'vitest';

import {
  ambiguousNamesFromUniverse,
  classifySymbols,
  definitionsByName,
  isAmbiguousName,
  symbolId,
  type OracleSymbol,
} from '../../../scripts/lib/deadcode-ambiguity.mjs';

const sym = (file: string, line: number, name: string): OracleSymbol => ({ file, line, name });

describe('symbolId is stable even when a reader omits the line', () => {
  it('uses zero for a missing line instead of stringifying undefined', () => {
    expect(symbolId({ file: 'a.py', name: '_x', line: undefined } as unknown as OracleSymbol)).toBe(
      'a.py::0::_x',
    );
    expect(symbolId(sym('a.py', 7, '_x'))).toBe('a.py::7::_x');
  });
});

describe('definitionsByName counts definitions, not occurrences', () => {
  it('groups every definition of a name across files', () => {
    const universe = [sym('a.py', 1, '_dup'), sym('b.py', 1, '_dup'), sym('c.py', 5, '_solo')];
    const byName = definitionsByName(universe);
    expect(byName.get('_dup')).toEqual([sym('a.py', 1, '_dup'), sym('b.py', 1, '_dup')]);
    expect(byName.get('_solo')).toEqual([sym('c.py', 5, '_solo')]);
  });

  it('is empty for an empty universe', () => {
    expect(definitionsByName([]).size).toBe(0);
  });
});

describe('ambiguousNamesFromUniverse works on the file::name keys the artifact carries', () => {
  it('returns only names defined more than once', () => {
    const universe = [
      sym('src/flask/app.py', 72, '_make_timedelta'),
      sym('src/flask/sansio/app.py', 52, '_make_timedelta'),
      sym('src/flask/cli.py', 680, '_path_is_ancestor'),
      sym('src/flask/wrappers.py', 197, '_load_form_data'),
    ];
    const ambiguous = ambiguousNamesFromUniverse(universe);
    expect([...ambiguous].sort()).toEqual(['_make_timedelta']);
  });

  it('does not flag a name whose two definitions are the same file and line', () => {
    const universe = [sym('a.py', 1, '_x'), sym('a.py', 1, '_x')];
    expect(ambiguousNamesFromUniverse(universe).size).toBe(0);
  });
});

describe('isAmbiguousName is true only for names defined more than once', () => {
  it('flags a name with two definitions in different files', () => {
    const byName = definitionsByName([
      sym('app.py', 72, '_make_timedelta'),
      sym('sansio/app.py', 53, '_make_timedelta'),
    ]);
    expect(isAmbiguousName('_make_timedelta', byName)).toBe(true);
  });

  it('does not flag a name with exactly one definition', () => {
    const byName = definitionsByName([sym('wrappers.py', 197, '_load_form_data')]);
    expect(isAmbiguousName('_load_form_data', byName)).toBe(false);
  });

  it('does not flag a name the universe never defined', () => {
    expect(isAmbiguousName('_absent', definitionsByName([]))).toBe(false);
  });
});

describe('classifySymbols separates what the oracle cannot arbitrate', () => {
  const universe = [
    sym('a.py', 1, '_duplicate'),
    sym('a.py', 5, '_solo_dead'),
    sym('b.py', 1, '_duplicate'),
    sym('b.py', 5, '_live'),
  ];
  // The oracle's conservative answer: only the singly-defined, never-named symbol is dead.
  const oracleDead = new Set(['a.py::5::_solo_dead']);

  it('marks both definitions of a referenced duplicate ambiguous, not wrong', () => {
    const result = classifySymbols({ universe, oracleDead });
    expect(result.byId.get('a.py::1::_duplicate')).toBe('ambiguous');
    expect(result.byId.get('b.py::1::_duplicate')).toBe('ambiguous');
    expect(result.counts.ambiguous).toBe(2);
    expect(result.counts.wrong).toBe(0);
  });

  it('keeps the singly-defined dead symbol correct when it is reported', () => {
    const result = classifySymbols({
      universe,
      oracleDead,
      reported: new Set(['a.py::5::_solo_dead']),
    });
    expect(result.byId.get('a.py::5::_solo_dead')).toBe('correct');
    expect(result.counts.correct).toBe(1);
  });

  it('leaves an unreported oracle-dead symbol live, not correct', () => {
    const result = classifySymbols({ universe, oracleDead });
    expect(result.byId.get('a.py::5::_solo_dead')).toBe('live');
    expect(result.counts.correct).toBe(0);
  });

  it('keeps a referenced singly-defined symbol wrong when a report makes it', () => {
    // `_load_form_data` has one definition and a real super() reference: a report on it is a genuine disagreement,
    // not an ambiguity, so it must stay in the wrong column. We model that with a fixture-only symbol.
    const singleUniverse = [sym('wrappers.py', 197, '_load_form_data')];
    const result = classifySymbols({
      universe: singleUniverse,
      oracleDead: new Set<string>(),
      reported: new Set(['wrappers.py::197::_load_form_data']),
    });
    expect(result.byId.get('wrappers.py::197::_load_form_data')).toBe('wrong');
    expect(result.counts.wrong).toBe(1);
    expect(result.counts.ambiguous).toBe(0);
  });

  it('computes precision over the decidable denominator only', () => {
    // One correct (solo), two ambiguous duplicates. The two ambiguous rows are neither right nor wrong, so they do
    // not enter the denominator: precision is 1/1, not 1/3. This is not a product gain — it is an honest denominator.
    const result = classifySymbols({
      universe,
      oracleDead,
      reported: new Set(['a.py::1::_duplicate', 'a.py::5::_solo_dead']),
    });
    expect(result.decidable.precision).toBe(1);
    expect(result.decidable.denominator).toBe(1);
  });

  it('returns null precision when nothing decidable was judged', () => {
    const result = classifySymbols({
      universe,
      oracleDead: new Set<string>(),
      reported: new Set(['a.py::1::_duplicate']),
    });
    expect(result.decidable.denominator).toBe(0);
    expect(result.decidable.precision).toBeNull();
  });

  it('uses a stable id that includes file and line, so two definitions never collide', () => {
    const result = classifySymbols({ universe, oracleDead });
    expect(result.byId.has('a.py::1::_duplicate')).toBe(true);
    expect(result.byId.has('b.py::1::_duplicate')).toBe(true);
    expect(result.byId.size).toBe(4);
  });
});
