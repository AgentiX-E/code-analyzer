// The user story §278 answers, typed at a terminal:
//
// *I edited the last function of a twelve-function file and asked for a review. Eleven of the comments I got back were
// about the other eleven functions - functions my pull request never touched.* The lenses read whole files, so that is
// not a defect of a lens: a missing JSDoc three hundred lines above the change is real, and it is not something a
// reviewer of this pull request can act on inline, because GitHub will not accept a comment on a line the diff does not
// show.
//
// §277 confirmed `require-grounded except architecture` as the shipped default on a third held-out dispatch, and the
// step asks exactly that question. **Until §278 the command could not answer it**: its findings carried `inDiff` - *may
// GitHub accept a comment here* - and no `grounded`, so the policy recorded the step as inapplicable and every one of
// those eleven comments was posted anyway. The contract said the rule shipped; the command said it had not run.
//
// **This is the end-to-end case for the fix, and it is a case about the command**, not about a function: a real
// repository, real commits, a diff resolved by the command's own change-set reader, and the report the command writes in
// both formats. A unit test of `applyShippedPolicy` passes whether or not any command reaches it - which is the failure
// this file exists to make impossible, because the defect being fixed was precisely a caller that never passed the fact
// it had.
//
// **The command is called in process rather than through `packages/cli/dist`**, because this suite runs in jobs that
// install dependencies and do not build - and a test that needed an artifact no job in the matrix produces would be green
// on one machine and `Cannot find module` on the runner, which is a property of the test rather than of the product.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { formatPrReviewReport, runPrReview } from '../../packages/cli/src/commands/pr-review.js';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Lambertyan',
      GIT_AUTHOR_EMAIL: 'lambertyan@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'Lambertyan',
      GIT_COMMITTER_EMAIL: 'lambertyan@users.noreply.github.com',
      GIT_AUTHOR_DATE: '2026-12-13T00:00:00+0800',
      GIT_COMMITTER_DATE: '2026-12-13T00:00:00+0800',
    },
  });
}

/** The file, and the one line the pull request changes. Line 12 is the only added line in the diff. */
const BASE = Array.from(
  { length: 12 },
  (_, i) => `export function f${i + 1}() { return ${i + 1}; }`,
);
const HEAD = [...BASE];
HEAD[11] = 'export function f12() { return 1200; }';

/** A repository with twelve functions on `main`, and a branch that changes the last of them. */
function twelveFunctions(suffix: string): string {
  const repo = mkdtempSync(join(tmpdir(), `emission-e2e-${suffix}-`));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'many.ts'), `${BASE.join('\n')}\n`);
  git(repo, 'add', 'many.ts');
  git(repo, 'commit', '-q', '-m', 'twelve functions');
  git(repo, 'checkout', '-q', '-b', 'edit-last');
  writeFileSync(join(repo, 'many.ts'), `${HEAD.join('\n')}\n`);
  git(repo, 'commit', '-qam', 'raise the twelfth bound');
  return repo;
}

/** The same repository, and a branch that removes the last two functions and adds nothing. */
function deletesTwoFunctions(): string {
  const repo = mkdtempSync(join(tmpdir(), 'emission-e2e-delete-'));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'many.ts'), `${BASE.join('\n')}\n`);
  git(repo, 'add', 'many.ts');
  git(repo, 'commit', '-q', '-m', 'twelve functions');
  git(repo, 'checkout', '-q', '-b', 'drop-two');
  writeFileSync(join(repo, 'many.ts'), `${BASE.slice(0, 10).join('\n')}\n`);
  git(repo, 'commit', '-qam', 'remove the last two');
  return repo;
}

type Report = {
  findings: { line: number; endLine: number; category: string; inDiff: boolean }[];
  summary: {
    emissionPolicy?: {
      rule: string;
      droppedUngrounded?: number;
      inapplicable?: { step: string; reason: string }[];
    };
  };
};

describe('a review of a one-line change does not post comments about the eleven lines it did not touch', () => {
  it('removes them under the shipped policy, and says in the report that it did', async () => {
    const repo = twelveFunctions('one-line');
    try {
      const run = await runPrReview({
        repo,
        targetBranch: 'main',
        sourceBranch: 'edit-last',
        severity: 'info',
      });
      if (!run.ok) throw new Error(run.error);
      const report = JSON.parse(formatPrReviewReport(run.report, 'json')) as Report;

      // **The rule is the one §277 confirmed**, named in the report rather than inferred from the counts.
      expect(report.summary.emissionPolicy?.rule).toBe(
        'drop test, drop path test, require grounded except architecture, budget 12',
      );
      // **And it ran.** An `inapplicable` entry here is the sentence that says the command did not answer - the defect
      // this round removed.
      expect(report.summary.emissionPolicy?.inapplicable).toBeUndefined();
      // **The eleven findings the lenses wrote about the other functions are the population it removed.** If the count
      // were zero the fixture would be proving nothing, so the assertion is on the population rather than on the rule.
      expect(report.summary.emissionPolicy?.droppedUngrounded ?? 0).toBeGreaterThan(0);

      // **Every comment that survived stands on the one line this change added**, which is the property a reader sees.
      for (const finding of report.findings) {
        expect(finding.inDiff).toBe(true);
        const from = Math.min(finding.line, finding.endLine);
        const to = Math.max(finding.line, finding.endLine);
        const covers = 12 >= from && 12 <= to;
        // An architecture finding is exempt by name - §277 bought that exemption with a dispatch - and everything else
        // must stand on the change.
        if (finding.category !== 'architecture') expect(covers).toBe(true);
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('prints the reason in the text a terminal shows, not only in the JSON', async () => {
    const repo = twelveFunctions('text');
    try {
      const run = await runPrReview({
        repo,
        targetBranch: 'main',
        sourceBranch: 'edit-last',
        severity: 'info',
      });
      if (!run.ok) throw new Error(run.error);
      const text = formatPrReviewReport(run.report, 'text');
      expect(text).toContain('about code this change did not write');
      // **And it does not say the step was skipped**, because a report that said both would be a report arguing with
      // itself about whether the rule in force had run.
      expect(text).not.toContain('require-grounded step did not run');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('keeps every comment when the change only deletes code, and says the step had nothing to read', async () => {
    // **The other half of the same user story**: *I deleted two functions and asked for a review.* There is no added line
    // anywhere in that diff, so a requirement that read "stand on an added line" would answer `false` for every comment
    // and empty the report - the §277.4 defect arriving through the input rather than through a missing field. **The rule
    // is not applied where its question has no positive case, and the report says which case it was.**
    const repo = deletesTwoFunctions();
    try {
      const run = await runPrReview({
        repo,
        targetBranch: 'main',
        sourceBranch: 'drop-two',
        severity: 'info',
      });
      if (!run.ok) throw new Error(run.error);
      const report = JSON.parse(formatPrReviewReport(run.report, 'json')) as Report;

      expect(report.summary.emissionPolicy?.droppedUngrounded).toBe(0);
      expect(report.summary.emissionPolicy?.inapplicable).toEqual([
        {
          step: 'require-grounded',
          reason: 'the change adds no line, so no comment can stand on one',
        },
      ]);

      // **The reader is told which step and why**, in the sentence the report builder writes for this case - and the
      // sentence is printed even though nothing was removed, which is the second defect §280 fixed.
      const text = formatPrReviewReport(run.report, 'text');
      expect(text).toContain('require-grounded step did not run (the change adds no line');
      expect(text).toContain('removed nothing');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
