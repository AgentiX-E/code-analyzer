/**
 * **The corpus's own question must be asked of both reviewers, or the comparison is between two instruments.**
 *
 * `file-level-semantic-v1` is one judge call per file, with every reference comment of that file shown as a numbered
 * list and one coverage list returned per finding. R-216 bought that reading for OUR arm (161 files, 0 fallbacks,
 * F1 0.3471) but recorded the competitor's `fileSemantic.fileLevel` as `null`: the write-up called it "one dispatch"
 * to re-record. Going to the harness shows why that cannot be true.
 *
 * 1. `judgeFileSemanticPulls` is called on `fileSemanticPulls.our` only, never on `.competitor`;
 * 2. the competitor's file-level findings are pushed with `text: ''`, so the judge would be shown empty comments;
 * 3. the recorded baseline keeps pairwise matches and paths but no finding text, so a `replay` cannot reconstruct it.
 *
 * A paired file-level figure is therefore impossible until the instrument is symmetric. This suite registers that
 * symmetry as a testable property: real competitor finding text reaches the judge, both arms are asked, the spend is
 * attributed per arm rather than merged into one counter, and the artifact carries a true file-level competitor arm
 * beside a delta. It asserts wiring and arithmetic, not accuracy - the accuracy is bought by a Runner dispatch.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const BENCH = readFileSync(join(ROOT, '.github', 'scripts', 'aacr-bench.mjs'), 'utf8');

/**
 * The `fileSemantic:` artifact object, read by brace depth rather than a character window: prose above a key has moved
 * a `slice()` assertion before without changing a byte of behaviour.
 */
function fileSemanticBlock(source: string): string {
  const start = source.indexOf('      fileSemantic: {');
  if (start < 0) throw new Error('the artifact has no `fileSemantic: {` block to read');
  let depth = 0;
  for (let at = source.indexOf('{', start); at < source.length; at += 1) {
    const c = source[at];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, at + 1);
    }
  }
  throw new Error('the `fileSemantic` block is never closed in this source');
}

describe('the file-level question is asked of both reviewers', () => {
  it('hands the judge real competitor finding text, not an empty string', () => {
    // **An empty comment is a verdict about nothing.** The judge is shown `1. ${finding.text}`; with `text: ''` it
    // is asked whether a blank line covers the reference comments, which measures the judge's imagination, not the
    // competitor. The arm must carry the same `title :: description` shape ours carries a few hundred lines below.
    // **Two pushes now build this arm** - the replay branch (text from the paid baseline) and the record branch
    // (text from the live output). Both must carry real words; target the record one by its `entry.finding` shape.
    const recordPush = BENCH.slice(
      BENCH.lastIndexOf('fileSemanticPulls.competitor.push({'),
      BENCH.lastIndexOf('fileSemanticPulls.competitor.push({') + 500,
    );
    expect(recordPush).not.toContain("text: ''");
    expect(recordPush).toContain(
      'text: `${String(entry.finding.title)} :: ${String(entry.finding.description)}`',
    );
  });

  it('buys the second reading for the competitor beside the one for ours', () => {
    // **The same instrument, two arms, one run.** A competitor reading asked under the pairwise instrument is a
    // different question and cannot be placed beside ours at file level.
    expect(BENCH).toMatch(
      /FILE_SEMANTIC_JUDGE && fileSemanticPulls\.competitor\.length > 0\s*\?\s*await judgeFileSemanticPulls\(fileSemanticPulls\.competitor\)\s*:\s*null/,
    );
  });

  it('scores the competitor file-level arm with the same scorer, over the competitor file-level verdicts', () => {
    expect(BENCH).toMatch(
      /const fileSemanticFileLevelCompetitor =\s*competitorFileLevelMatches === null\s*\?\s*null\s*:\s*fileSemanticOf\(\s*fileSemanticPulls\.competitor,/,
    );
    expect(BENCH).toMatch(
      /\(pull, index\) => competitorFileLevelMatches\[index\] \?\? pull\.matches/,
    );
  });

  it('attributes the two file-level spends to their own arms rather than merging them', () => {
    // **One counter written twice reports the second arm's calls as the first arm's.** The artifact's `fileLevelJudge`
    // has always named ours; if the competitor call accumulates into the same object the figure silently doubles.
    expect(BENCH).toMatch(/const spendSnapshot = \(\) => \(\{/);
    expect(BENCH).toMatch(/const spendSince = \(before\) => \(\{/);
    expect(BENCH).toMatch(/const ourFileJudgeSpend = spendSince\(ourFileJudgeBefore\)/);
    expect(BENCH).toMatch(
      /const competitorFileJudgeSpend = spendSince\(competitorFileJudgeBefore\)/,
    );
  });

  it('publishes a true file-level competitor arm and a paired delta in the artifact', () => {
    const block = fileSemanticBlock(BENCH);
    expect(block).toContain('fileLevelCompetitor: fileSemanticFileLevelCompetitor');
    expect(block).toContain('fileLevelCompetitorJudge:');
    expect(block).toContain('fileLevelCompetitorDelta:');
    expect(block).toContain('...competitorFileJudgeSpend');
    // **The previous `competitor` arm stays.** It is the pairwise arithmetic over the same findings and removing it
    // would make the two instruments uncompareable to every earlier artifact.
    expect(block).toContain('competitor: fileSemanticCompetitor');
  });

  it('returns null for an arm that did not run, never a zero that reads as a silent reviewer', () => {
    expect(BENCH).toMatch(
      /const competitorFileLevelMatches =\s*FILE_SEMANTIC_JUDGE && fileSemanticPulls\.competitor\.length > 0\s*\?\s*await judgeFileSemanticPulls\(fileSemanticPulls\.competitor\)\s*:\s*null/,
    );
    expect(BENCH).toMatch(/competitorFileLevelMatches === null\s*\?\s*null\s*:\s*fileSemanticOf/);
  });

  it('refuses a delta against a degenerate competitor arm that emitted no findings', () => {
    // **The paid R-217 run is the cautionary case.** `competitor=record` replayed 47 of 50 pull requests from a
    // baseline that stores no finding text; the single live-recorded pull request had a dead git range. The
    // competitor's file-shaped arm came back with 0 findings and 5 goldens, and the harness still published a
    // `0.3748` F1 delta against that empty opponent - a number that reads as a win and is a verdict about nobody.
    // A paired figure needs both arms to have spoken, so the delta carries a reason instead.
    expect(BENCH).toContain('const competitorFileLevelDegenerate =');
    expect(BENCH).toMatch(/fileSemanticFileLevelCompetitor\.findings === 0/);
    expect(BENCH).toContain('degenerateReason:');
  });

  it('rebuilds the competitor file arm from the text the baseline already paid for, on replay', () => {
    // **The words were bought once and are already on disk.** 49 of the recorded rows carry `title :: description`
    // text on every detail line, aligned index-for-index with `matches` and `keep`. The `replay` branch used to push
    // only `competitorDetail`; it never fed `fileSemanticPulls.competitor`, so a replay could not reconstruct the arm
    // that `record` builds a few hundred lines below. That is why R-217's default-ish `record` run replayed 47 of 50
    // rows and still came back with an empty file arm. The two branches must build the same shape from the same words:
    // a replay whose detail is fully text-bearing must hand those findings to the same file judge, at zero new spend.
    const replay = BENCH.slice(
      BENCH.indexOf("competitorDecision.kind === 'replay'"),
      BENCH.indexOf("competitorDecision.kind === 'missing'"),
    );
    expect(replay).toContain('fileSemanticPulls.competitor.push({');
    // **Guard the alignment, not just the presence.** `fileSemanticOf` indexes `findings[i]` against `keep[i]` and
    // `matches[i]`; a partial-text row would silently misalign a verdict. So the replay only reconstructs when every
    // detail row carries text, and it keeps that text verbatim rather than substituting an empty string.
    expect(replay).toMatch(
      /\.every\(\(row\) => typeof row\.text === 'string' && row\.text !== ''\)/,
    );
    expect(replay).toMatch(/detail\.map\(\(row\) => \(\{ path: row\.path, text: row\.text \}\)\)/);
  });
});
