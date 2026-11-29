// **The classification is not an invention of the test — it survives the real oracle, on a real checkout.**
//
// The unit tests hand `classifySymbols` a universe. This case drives the actual `deadcode-oracle.py` binary over a
// self-contained fixture where a private name is defined in two files and referenced in one of them, the exact shape
// of flask's `_make_timedelta`. The oracle, staying conservative, clears **both** definitions because the name occurs
// elsewhere; the ambiguity layer must then recover that neither row is decidable, so a product reporting the
// unreferenced copy is `ambiguous`, not `wrong`. No mock: the Python process runs, its JSON is parsed, and both the
// oracle's conservative dead set and the ambiguity verdict are read from that output.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ambiguousNamesFromUniverse,
  classifySymbols,
  symbolId,
  type OracleSymbol,
} from '../../../scripts/lib/deadcode-ambiguity.mjs';

const ROOT = resolve(process.cwd());
const ORACLE = resolve(ROOT, 'scripts/deadcode-oracle.py');
const FIXTURE = resolve(ROOT, 'tests/fixtures/ambiguous-deadcode/pkg');

interface OracleReport {
  oracleDead: { file: string; line: number; name: string }[];
  universe: { file: string; line: number; name: string }[];
}

function runOracle(): OracleReport {
  const raw = execFileSync('python3', [ORACLE, '--root', FIXTURE], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return JSON.parse(raw.slice(raw.indexOf('{'))) as OracleReport;
}

describe('a referenced duplicate is ambiguous through the real oracle', () => {
  const report = runOracle();
  const universe = report.universe as OracleSymbol[];
  const oracleDead = new Set(report.oracleDead.map(symbolId));
  const ambiguous = ambiguousNamesFromUniverse(universe);

  it('the oracle conservatively clears both duplicate definitions', () => {
    // The name `_duplicate` is referenced in b.py, so the per-name oracle calls neither copy dead — even though a.py's
    // copy is never invoked. This is the conservative stance the fix deliberately leaves untouched.
    expect(report.oracleDead.filter((item) => item.name === '_duplicate')).toEqual([]);
    expect(report.oracleDead.some((item) => item.name === '_solo_dead')).toBe(true);
  });

  it('recovers the duplicate as ambiguous from the oracle universe', () => {
    expect([...ambiguous]).toEqual(['_duplicate']);
  });

  it('scores a report on the unreferenced copy as ambiguous, not wrong', () => {
    const unreferenced = universe.find(
      (item) => item.file === 'a.py' && item.name === '_duplicate',
    ) as OracleSymbol;
    // The product correctly reports a.py's copy as dead; the oracle cleared it only because the name is referenced.
    const result = classifySymbols({
      universe,
      oracleDead,
      reported: new Set([symbolId(unreferenced)]),
    });
    expect(result.byId.get(symbolId(unreferenced))).toBe('ambiguous');
    expect(result.counts.wrong).toBe(0);
    expect(result.counts.ambiguous).toBe(2);
  });

  it('keeps a genuinely dead singly-defined symbol correct', () => {
    const solo = universe.find((item) => item.name === '_solo_dead') as OracleSymbol;
    const result = classifySymbols({ universe, oracleDead, reported: new Set([symbolId(solo)]) });
    expect(result.byId.get(symbolId(solo))).toBe('correct');
    expect(result.decidable.precision).toBe(1);
  });
});
