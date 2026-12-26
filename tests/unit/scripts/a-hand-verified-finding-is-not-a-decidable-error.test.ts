// **A symbol a human read the source for cannot be both a required finding and a counted error.**
//
// `dead-code-gate.js` requires every VERIFIED symbol to still be reported — `_make_timedelta` is on that list because
// a human confirmed the `app.py` copy is dead (flask defines it twice; only the sansio copy is called). But the same
// artifact could record that symbol as `oracleSays: 'referenced'`, i.e. a decidable false positive, while still
// listing it under `oursOnly`. The gate's first rule would pass and the precision denominator would count the same
// finding as `wrong`. **The instrument would affirm and deny the same fact in one run.**
//
// After the ambiguity fix that symbol is recorded as `oracleSays: 'ambiguous'`, which is consistent with the gate
// requiring it. This test locks the invariant: a VERIFIED symbol may be `dead` or `ambiguous`, never the decidable
// `referenced`. It is red first, against the unfixed gate, and is the contract that keeps the fix from regressing.

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const gate = require('../../../scripts/dead-code-gate.js') as {
  check: (artifact: unknown) => string[];
  VERIFIED: Record<string, string[]>;
};

const verifiedFlask = gate.VERIFIED['pallets/flask'] as string[];
const verifiedSymbol = verifiedFlask.find((item) => item.endsWith('::_make_timedelta')) as string;
const [verifiedFile, verifiedName] = verifiedSymbol.split('::');
const otherVerifiedFlask = verifiedFlask.find((item) => item !== verifiedSymbol) as string;
const [otherFile, otherName] = otherVerifiedFlask.split('::');

function pythonRow(oracleSays: string): unknown {
  return {
    repo: 'pallets/flask',
    language: 'python',
    callEdges: 100,
    considered: 50,
    competitorTotal: 64,
    competitor: 'vulture',
    oursDead: 3,
    decidable: { oracleDead: 1, ours: { recall: 1 } },
    comparison: { competitorOnly: 0 },
    rows: {
      agree: [{ file: otherFile, name: otherName }],
      oursOnly: [{ file: verifiedFile, name: verifiedName, oracleSays }],
      competitorOnly: [],
    },
  };
}

function typescriptRow(): unknown {
  return {
    repo: 'colinhacks/zod',
    language: 'typescript',
    callEdges: 100,
    considered: 50,
    competitorTotal: 40,
    competitor: 'ts-prune',
    oursDead: 0,
    decidable: { oracleDead: 0, ours: { recall: null } },
    comparison: { competitorOnly: 0 },
    rows: { agree: [], oursOnly: [], competitorOnly: [] },
  };
}

function javascriptRow(): unknown {
  return {
    repo: 'preactjs/preact',
    language: 'javascript',
    callEdges: 100,
    considered: 50,
    competitorTotal: 43,
    competitor: 'ts-prune',
    oursDead: 0,
    decidable: { oracleDead: 0, ours: { recall: null } },
    comparison: { competitorOnly: 0 },
    rows: { agree: [], oursOnly: [], competitorOnly: [] },
  };
}

function artifactWith(oracleSays: string): unknown {
  return { rows: [pythonRow(oracleSays), typescriptRow(), javascriptRow()] };
}

describe('a hand-verified finding is never a decidable oracle error', () => {
  it('accepts a VERIFIED finding recorded as ambiguous', () => {
    expect(gate.check(artifactWith('ambiguous'))).toEqual([]);
  });

  it('accepts a VERIFIED finding recorded as oracle-dead', () => {
    expect(gate.check(artifactWith('dead'))).toEqual([]);
  });

  it('rejects a VERIFIED finding recorded as a decidable referenced error', () => {
    const messages = gate.check(artifactWith('referenced'));
    expect(messages.some((message) => /verified/.test(message) && /referenced/.test(message))).toBe(
      true,
    );
  });

  it('rejects a record with no JavaScript corpus at all', () => {
    const messages = gate.check({
      rows: [pythonRow('ambiguous'), typescriptRow()],
    });
    expect(messages.some((message) => /no corpus was measured for javascript/.test(message))).toBe(
      true,
    );
  });
});
