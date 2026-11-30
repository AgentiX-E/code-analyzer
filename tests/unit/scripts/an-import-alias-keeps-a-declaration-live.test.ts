// **The TypeScript oracle counts a name's textual occurrences to decide liveness. That is correct only while a
// declaration is referred to by its own name. TypeScript's commonest rename — `import label from "./util"` — makes the
// declaration's own name occur exactly once, at its definition, while every caller writes the alias.**
//
// On `redis/ioredis@5.4.2` this is not hypothetical: `genDebugFunction` is the default export of `lib/utils/debug.ts`,
// imported as `Debug` in `lib/utils/index.ts` and called eleven times across the shipped `lib/`. The oracle called it
// dead; `dead-code-gate.js` recorded that as a debt to be closed by reporting the symbol dead. Reporting a function
// with eleven call sites as dead is a false positive, so the debt is false: the instrument, not the product, is wrong.
//
// This case drives the real `deadcode-oracle-ts.mjs` over a self-contained fixture with exactly that shape: a default
// export whose own name occurs once, a barrel that renames it, and two callers of the alias. It asserts the alias is
// followed before the symbol is called dead, and — as a control — that a genuinely unused export is still dead. No
// mock: the node process runs, its JSON is parsed, and both verdicts are read from the oracle's own output.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(process.cwd());
const ORACLE = resolve(ROOT, 'scripts/deadcode-oracle-ts.mjs');
const FIXTURE = resolve(ROOT, 'tests/fixtures/alias-deadcode/pkg');

interface OracleReport {
  oracleDead: { file: string; line: number; name: string; exported: boolean }[];
}

function runOracle(): OracleReport {
  const raw = execFileSync('node', [ORACLE, '--root', FIXTURE, '--package', 'pkg'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return JSON.parse(raw.slice(raw.indexOf('{'))) as OracleReport;
}

describe('an import alias keeps a declaration live through the real TypeScript oracle', () => {
  const report = runOracle();
  const deadNames = report.oracleDead.map((item) => item.name);

  it('does not call the default export dead when only its alias is used', () => {
    // Before the fix: `buildLabel` occurs once (its definition) and the oracle calls it dead even though `label(7)`
    // and the barrel's `export { label }` keep it live. This assertion is the red case.
    expect(deadNames).not.toContain('buildLabel');
  });

  it('still calls a genuinely unused export dead', () => {
    // The control proves the fix is not a blanket "clear everything renamed": `render` is exported by its own name,
    // is not re-exported from the entry, and is called nowhere. It must remain a decidable dead verdict.
    expect(deadNames).toContain('render');
  });
});
