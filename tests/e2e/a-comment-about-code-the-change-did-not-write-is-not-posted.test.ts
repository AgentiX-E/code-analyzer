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
// **This is the end-to-end case for the fix, and it is a case about the executable**, not about a function: a real
// repository, a real commit, a real diff, the compiled CLI, and the JSON report it writes. A unit test of
// `applyShippedPolicy` passes whether or not any command reaches it - which is the failure this file exists to make
// impossible, because the defect being fixed was precisely a caller that never passed the fact it had.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const CLI = resolve(process.cwd(), 'packages', 'cli', 'dist', 'index.js');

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
const BASE = Array.from({ length: 12 }, (_, i) => `export function f${i + 1}() { return ${i + 1}; }`);
const HEAD = [...BASE];
HEAD[11] = 'export function f12() { return 1200; }';

describe('a review of a one-line change does not post comments about the eleven lines it did not touch', () => {
  it('removes them under the shipped policy, and says in the report that it did', () => {
    const repo = mkdtempSync(join(tmpdir(), 'emission-e2e-'));
    try {
      git(repo, 'init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'many.ts'), `${BASE.join('\n')}\n`);
      git(repo, 'add', 'many.ts');
      git(repo, 'commit', '-q', '-m', 'twelve functions');

      git(repo, 'checkout', '-q', '-b', 'edit-last');
      writeFileSync(join(repo, 'many.ts'), `${HEAD.join('\n')}\n`);
      git(repo, 'commit', '-qam', 'raise the twelfth bound');

      const printed = execFileSync(
        'node',
        [
          CLI,
          'review',
          'pr',
          '--repo',
          repo,
          '--target-branch',
          'main',
          '--source-branch',
          'edit-last',
          '--severity',
          'info',
          '--format',
          'json',
        ],
        { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      const report = JSON.parse(printed) as {
        findings: { line: number; endLine: number; category: string; inDiff: boolean }[];
        summary: {
          emissionPolicy?: {
            rule: string;
            droppedUngrounded?: number;
            inapplicable?: { step: string }[];
          };
        };
      };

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
      const added = new Set([12]);
      for (const finding of report.findings) {
        expect(finding.inDiff).toBe(true);
        const from = Math.min(finding.line, finding.endLine);
        const to = Math.max(finding.line, finding.endLine);
        const covers = [...added].some((line) => line >= from && line <= to);
        // An architecture finding is exempt by name - §277 bought that exemption with a dispatch - and everything else
        // must stand on the change.
        if (finding.category !== 'architecture') expect(covers).toBe(true);
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('prints the reason in the text a terminal shows, not only in the JSON', () => {
    const repo = mkdtempSync(join(tmpdir(), 'emission-e2e-text-'));
    try {
      git(repo, 'init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'many.ts'), `${BASE.join('\n')}\n`);
      git(repo, 'add', 'many.ts');
      git(repo, 'commit', '-q', '-m', 'twelve functions');
      git(repo, 'checkout', '-q', '-b', 'edit-last');
      writeFileSync(join(repo, 'many.ts'), `${HEAD.join('\n')}\n`);
      git(repo, 'commit', '-qam', 'raise the twelfth bound');

      const printed = execFileSync(
        'node',
        [
          CLI,
          'review',
          'pr',
          '--repo',
          repo,
          '--target-branch',
          'main',
          '--source-branch',
          'edit-last',
          '--severity',
          'info',
        ],
        { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      expect(printed).toContain('about code this change did not write');
      // **And it does not say the step was skipped**, because a report that said both would be a report arguing with
      // itself about whether the rule in force had run.
      expect(printed).not.toContain('require-grounded step did not run');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('keeps every comment when the change only deletes code, and says the step had nothing to read', () => {
    // **The other half of the same user story**: *I deleted two functions and asked for a review.* There is no added line
    // anywhere in that diff, so a requirement that read "stand on an added line" would answer `false` for every comment
    // and empty the report - the §277.4 defect arriving through the input rather than through a missing field. **The rule
    // is not applied where its question has no positive case, and the report says which case it was.**
    const repo = mkdtempSync(join(tmpdir(), 'emission-e2e-delete-'));
    try {
      git(repo, 'init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'many.ts'), `${BASE.join('\n')}\n`);
      git(repo, 'add', 'many.ts');
      git(repo, 'commit', '-q', '-m', 'twelve functions');

      git(repo, 'checkout', '-q', '-b', 'drop-two');
      const shorter = BASE.slice(0, 10);
      writeFileSync(join(repo, 'many.ts'), `${shorter.join('\n')}\n`);
      git(repo, 'commit', '-qam', 'remove the last two');

      const printed = execFileSync(
        'node',
        [
          CLI,
          'review',
          'pr',
          '--repo',
          repo,
          '--target-branch',
          'main',
          '--source-branch',
          'drop-two',
          '--severity',
          'info',
          '--format',
          'json',
        ],
        { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      const report = JSON.parse(printed) as {
        findings: unknown[];
        summary: {
          emissionPolicy?: {
            droppedUngrounded?: number;
            inapplicable?: { step: string; reason: string }[];
          };
        };
      };

      expect(report.summary.emissionPolicy?.droppedUngrounded).toBe(0);
      expect(report.summary.emissionPolicy?.inapplicable).toEqual([
        { step: 'require-grounded', reason: 'the change adds no line, so no comment can stand on one' },
      ]);

      const text = execFileSync(
        'node',
        [
          CLI,
          'review',
          'pr',
          '--repo',
          repo,
          '--target-branch',
          'main',
          '--source-branch',
          'drop-two',
          '--severity',
          'info',
        ],
        { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      // **The reader is told which step and why**, in the sentence the report builder writes for exactly this case.
      expect(text).toContain('require-grounded step did not run (the change adds no line');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
