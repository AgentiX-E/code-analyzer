// **A recorded arm is replayed, not re-bought.**
//
// The competitor's fifty Martian rows cost a real purchase, and the run that bought them got our own arm wrong: six rows
// instead of fifty, filed under a model the judge was not reading. **Re-buying fifty rows to fix our side would pay twice
// for one measurement**, so the recorded candidate file can be merged in beside ours - per tool, per pull request, never
// over another tool's rows.
//
// `replayCandidates` is that merge, and it is a function rather than four lines inside a script because the rule it enforces
// is the same one both arms already follow: **a write to their file is a merge or it is a deletion.**

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { replayCandidates } from '../../../scripts/lib/martian-harness.mjs';

const dir = (): string => mkdtempSync(join(tmpdir(), 'replay-'));

describe('a recorded arm is replayed, not re-bought', () => {
  it('merges the recorded tools beside what the run wrote, and over nothing', () => {
    const path = join(dir(), 'candidates.json');
    // **Their file already holds this run's arm**, which is the state a replay lands in.
    writeFileSync(
      path,
      JSON.stringify({
        'https://github.com/a/b/pull/1': { 'agentix-e': [{ text: 'ours', source: 'extracted' }] },
      }),
    );
    const counted = replayCandidates(path, {
      'https://github.com/a/b/pull/1': { competitor: [{ text: 'theirs', source: 'extracted' }] },
      'https://github.com/a/b/pull/2': {
        competitor: [{ text: 'theirs too', source: 'extracted' }],
      },
    });
    expect(counted).toEqual({ tools: 1, rows: 2 });
    const written = JSON.parse(readFileSync(path, 'utf8'));
    // **Both tools on the pull request they share**, and the replayed one on the pull request only it covers.
    expect(Object.keys(written['https://github.com/a/b/pull/1']).sort()).toEqual([
      'agentix-e',
      'competitor',
    ]);
    expect(written['https://github.com/a/b/pull/1']['agentix-e']).toEqual([
      { text: 'ours', source: 'extracted' },
    ]);
    expect(written['https://github.com/a/b/pull/2'].competitor).toHaveLength(1);
  });

  it('counts a tool once however many pull requests it covers', () => {
    const path = join(dir(), 'candidates.json');
    const counted = replayCandidates(path, {
      'https://github.com/a/b/pull/1': { alpha: [{ text: 'x' }], beta: [{ text: 'y' }] },
      'https://github.com/a/b/pull/2': { alpha: [{ text: 'z' }] },
    });
    expect(counted).toEqual({ tools: 2, rows: 3 });
  });

  it('replays nothing from a file with nothing in it', () => {
    const path = join(dir(), 'candidates.json');
    // **An empty record is not an error**: a run that found nothing to replay bought nothing, and the artifact says zero
    // rather than pretending the arm was scored.
    expect(replayCandidates(path, {})).toEqual({ tools: 0, rows: 0 });
    // A tool with a non-array body is not a candidate list, and it does not become one.
    expect(
      replayCandidates(path, { 'https://github.com/a/b/pull/1': { odd: 'not a list' } as never }),
    ).toEqual({ tools: 0, rows: 0 });
  });

  it('is wired to a dispatch input rather than to a hand edit', () => {
    const workflow = readFileSync('.github/workflows/martian-harness.yml', 'utf8');
    // **Three states, and the third one is the purchase-saving one.**
    expect(workflow).toContain("options: ['off', 'record', 'replay']");
    expect(workflow).toContain(
      "MARTIAN_REPLAY: ${{ inputs.competitor == 'replay' && 'benchmarks/martian-candidates-open-code-review-deepseek.json' || '' }}",
    );
    // And the recorded arm is a committed file, not something a journal remembers.
    const recorded = JSON.parse(
      readFileSync('benchmarks/martian-candidates-open-code-review-deepseek.json', 'utf8'),
    );
    expect(Object.keys(recorded)).toHaveLength(50);
    for (const entry of Object.values(recorded))
      expect(Object.keys(entry as object)).toEqual(['open-code-review-deepseek']);
  });
});
