/**
 * **The board measured a product nobody ships, and this file is the guard against it happening a third time.**
 *
 * The Martian harness called `engine.reviewDiff(createDiff('PR.diff', 'added', diff), diff)` — **a multi-file pull
 * request handed to the single-file entry point as one file named after the document type.** Two consequences, both
 * invisible in a table of precision and recall:
 *
 * 1. **The diff was clipped at the single-file budget.** `reviewDiff` truncates at `maxDiffLength` (8 000 characters) and
 *    the engine's own comment beside `maxDiffLengthPerPullRequest` says what that does to a pull request: *"the truncation
 *    kept the first four thousand characters and the last four thousand… two files out of a hundred, shown perfectly, and
 *    ninety-eight not shown at all."* **Measured on the corpus: 41 of 50 rows are longer than 8 000 characters and 76% of
 *    its diff text never reached the model.**
 * 2. **The `breadth` switch could not engage at all**, because `breadthContract` is read by `pullRequestRules` and
 *    `reviewDiff` never sets `scope: 'pull-request'`. Run `49132348361` was dispatched as the ablation of that switch and
 *    differed from `49057210921` only by the model's own sampling: **`163` comments against `177`, `0.2381` F1 against
 *    `0.2343`** — a difference inside the noise, published as a device.
 *
 * **Both defects have one source, and the repository had already fixed it once.** The AACR harness carries the same two
 * lines in a comment (`aacr-bench.mjs`, "Two defects in two lines"), with the same diagnosis, after the same symptom: an
 * engine reading one file's story and emitting one file's findings. **The fix was made in one harness and not in the
 * other** — which is why the cut now lives in one module (`scripts/lib/diff-sections.mjs`) and is tested here rather than
 * in the file that happens to import it.
 *
 * **Static assertions on the script, behavioural assertions on the cut.** A test that ran the harness would cost fifty
 * pull requests to discover a missing key; a test that ran the cut would say nothing about the wiring. Both are here, and
 * neither costs a call.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';
import { pathsOf, sectionsOf, splitDiffByFile } from '../../../scripts/lib/diff-sections.mjs';

import { configurationBlock } from './configuration-block.js';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

/**
 * **The script's code, without its prose.**
 *
 * Three assertions below are about a call that must not exist any more, and the comment that explains the defect quotes
 * the defect - so a `not.toContain` on the whole file would fail on the sentence describing what was removed. The
 * distinction is worth keeping rather than working around: **a test that cannot quote the code it forbids will end up
 * forbidding the documentation of it.**
 */
function code(source: string): string {
  return source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line))
    .join('\n');
}

const TWO_FILES = [
  'diff --git a/src/load.ts b/src/load.ts',
  '--- a/src/load.ts',
  '+++ b/src/load.ts',
  '@@ -1 +1 @@',
  '-const a = 1;',
  '+const a = 2;',
  'diff --git a/src/store.ts b/src/store.ts',
  '--- a/src/store.ts',
  '+++ b/src/store.ts',
  '@@ -1 +1 @@',
  '-store.close();',
  '+await store.close();',
].join('\n');

describe('a multi-file diff is cut into the sections the engine reads', () => {
  it('cuts on `diff --git` and keeps every line of each section', () => {
    const sections = splitDiffByFile(TWO_FILES);
    expect(sections.map((section) => section.path)).toEqual(['src/load.ts', 'src/store.ts']);
    // **The header stays inside the section**, because the concatenation of the sections has to remain a valid unified
    // diff - the engine's own block-finder reads the `@@` hunks, and a section that dropped its header would be a patch
    // without a file name.
    expect(sections[1]?.lines[0]).toBe('diff --git a/src/store.ts b/src/store.ts');
    expect(sections[1]?.lines).toContain('+await store.close();');
  });

  it('names a renamed file by the side the change is about', () => {
    // A rename's findings belong on the name that exists after the change: a reader following the comment has to find a
    // file, and the `a/` side is the one that no longer does.
    const rename = [
      'diff --git a/old/theme.ts b/new/theme.ts',
      'similarity index 90%',
      'rename from old/theme.ts',
      'rename to new/theme.ts',
      '--- a/old/theme.ts',
      '+++ b/new/theme.ts',
      '@@ -1 +1 @@',
      '-export const dark = 1;',
      '+export const dark = 2;',
    ].join('\n');
    expect(pathsOf(rename)).toEqual(['new/theme.ts']);
  });

  it('drops a header with no body rather than paying a call for it', () => {
    // `git diff` emits a header alone for an empty new file. A section whose only line is the header is a file with
    // nothing to review, and keeping it spends a lane call on an empty patch.
    const empty = [...TWO_FILES.split('\n'), 'diff --git a/empty.ts b/empty.ts'].join('\n');
    expect(pathsOf(empty)).toEqual(['src/load.ts', 'src/store.ts']);
  });

  it('hands the pull-request scope sections and not one synthetic file', () => {
    const sections = sectionsOf(TWO_FILES);
    expect(sections).toHaveLength(2);
    // **`fileText` is omitted rather than empty**, because the engine distinguishes "no window" from "a window of
    // nothing" and an empty string would tell a lane the file exists and is empty.
    expect(Object.keys(sections[0] ?? {})).toEqual(['path', 'diffText']);
    expect(sections.every((section) => section.diffText.startsWith('diff --git '))).toBe(true);
  });
});

describe('the harness measures the entry point the product ships', () => {
  it('calls `reviewPullRequest`, which is the pull-request scope', () => {
    expect(HARNESS).toContain('engine.reviewPullRequest(');
  });

  it('no longer hands the whole pull request to the single-file entry point', () => {
    // The exact line, so the repair cannot be undone by a revert of the prose around it.
    expect(code(HARNESS)).not.toContain("createDiff('PR.diff'");
    expect(code(HARNESS)).not.toContain('reviewDiff(createDiff(');
  });

  it('reads the scope from the environment, defaulting to the shipped one', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_SCOPE'] ?? 'pull-request'");
    // **The default is the product**, not the arm: a run that says nothing is a run of what ships, and the ablation has
    // to be asked for by name.
    expect(HARNESS).toContain("SCOPE !== 'pull-request' && SCOPE !== 'file'");
  });

  it('records the scope in the artifact, because that is what the board compares', () => {
    // **A row that does not say which entry point produced it is a row the next reader will attribute to the product**,
    // which is precisely the defect: every Martian figure before this round was produced by the file scope and read as
    // though it were the pull-request one.
    expect(configurationBlock(HARNESS)).toContain('scope: SCOPE');
  });

  it('keeps the file arm reachable by name, so the scope comparison can be bought', () => {
    // §283 registered the call count as the next device. It is only measurable if both sides can be asked for, and the
    // file arm is the one that has to aggregate its sections itself.
    expect(code(HARNESS)).toMatch(/SCOPE === 'pull-request'/u);
    expect(code(HARNESS)).toContain('sectionsOf(');
  });

  it('is dispatched with the scope named, rather than by editing a default', () => {
    expect(WORKFLOW).toContain('MARTIAN_SCOPE: ${{ inputs.scope');
  });

  it('records how much of the corpus the run showed, and carries it into the record', () => {
    // **The label is not the measurement.** A record saying `scope: 'pull-request'` for a run whose prompts held a quarter
    // of every pull request is the defect this round is about, in the field that was added to prevent it - so the share
    // is written by the loop, from the engine's own `lastBudget`, and `engineOf` carries it rather than dropping it.
    expect(HARNESS).toContain('base.configuration.shown = { chars: shownChars, of: offeredChars }');
    // **And in the block the record reads**, not in a second object beside it: a `configuration` written twice is a
    // `configuration` whose first copy is the one the derivation sees.
    expect(configurationBlock(HARNESS)).toContain('scope: SCOPE');
    expect(
      engineOf(
        {
          configuration: { remarks: 'off', scope: 'pull-request', shown: { chars: 900, of: 1200 } },
        },
        null,
      ),
    ).toEqual({
      remarks: 'off',
      source: 'recorded',
      scope: 'pull-request',
      shown: { chars: 900, of: 1200 },
    });
  });

  it('refuses to invent a share the run did not write', () => {
    // An older artifact has no `shown`, and the record has to say nothing rather than `{chars: 0, of: 0}` - a share of
    // zero is a claim that nothing was shown, which is a different statement from "this run predates the field".
    expect(engineOf({ configuration: { remarks: 'off' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
    });
  });
});
