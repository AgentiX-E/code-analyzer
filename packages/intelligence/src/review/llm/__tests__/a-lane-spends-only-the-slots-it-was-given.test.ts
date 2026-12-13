// @code-analyzer/intelligence — a lane spends only the slots it was given
//
// **§279.2 measured the loss on the field's board and named it in one line**: 163 comments over fifty pull requests is
// `3.26` per pull request against the competitor's `10.48`, the twelve-comment budget never bound - no pull request
// reached eight - and the histogram `1×9, 2×6, 3×12, 4×13, 5×8, 6×1, 8×1` says the engine is not selecting away what
// it found, **it is finding 3.26 and stopping.** §281 then bought the sixth producer and refused it, which leaves one
// direction on that board: **more candidates from the same five lanes.**
//
// **What this file settles is the arithmetic, not the outcome.** The device is one boolean; with it on, the five lanes
// stop competing for one budget and each is told it has its own slots, and the engine's cap moves from twelve to three
// times the lanes it actually ran. **Whether that pays is a question for the corpus and a falsifier written before the
// dispatch** (§279.4's discipline, kept): _F1 at or below `0.2755` means the volume hypothesis was wrong too._
//
// **The first test is the one that decides whether the comparison is one variable wide.** A device whose off-arm is
// "the old prompt" only measures anything if the off-arm really is the old prompt byte for byte, and the way that stops
// being true is a shared function edited for the on-arm and never re-read for the off-arm.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';
import { selectionContract } from '../prompts.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { PromptContext } from '../prompts.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

/** A pull-request context with nothing turned on, which is the shape every published figure was measured on. */
function context(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    diffContent: 'diff --git a/src/load.ts b/src/load.ts',
    filePath: 'src/load.ts',
    changeType: 'pull-request',
    paths: ['src/load.ts'],
    maxFindings: 12,
    scope: 'pull-request',
    ...overrides,
  };
}

/**
 * Twenty added lines, so twenty findings can stand on twenty different ranges.
 *
 * **The count is not decoration.** The engine deduplicates across lanes and then ranks what survives, so a fixture whose
 * findings share a range is a fixture measuring the deduplicator rather than the cap - and the cap is the only thing
 * this device moves.
 */
const SECTION: DiffSection = {
  path: 'src/load.ts',
  diffText: [
    'diff --git a/src/load.ts b/src/load.ts',
    '--- a/src/load.ts',
    '+++ b/src/load.ts',
    '@@ -1,0 +1,20 @@',
    ...Array.from({ length: 20 }, (_, index) => `+const value${index + 1} = read(${index + 1});`),
  ].join('\n'),
};

/**
 * Twenty words with no content in common, because the cross-lane merge is a content-word overlap and a fixture that
 * trips it reports four lanes as one.
 *
 * The threshold is also set to `1` below, so this is belt and braces - but a fixture that relies only on the threshold
 * is a fixture that breaks when the threshold is tuned, and this one has to survive that tuning to keep measuring the
 * cap.
 */
const WORDS = [
  'zebra',
  'quartz',
  'lantern',
  'gasket',
  'tundra',
  'bramble',
  'velvet',
  'magnet',
  'harbour',
  'pylon',
  'cinder',
  'willow',
  'thimble',
  'granite',
  'fathom',
  'kettle',
  'nomad',
  'ripple',
  'saffron',
  'tripod',
];

/** A provider that answers every lane with one finding per added line and counts the calls it was given. */
class FourPerLane implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  private next = 0;

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.prompts.push(prompt);
    const findings = Array.from({ length: 4 }, () => {
      const line = this.next + 1;
      const word = WORDS[this.next] ?? `word${this.next}`;
      this.next += 1;
      return {
        path: 'src/load.ts',
        startLine: line,
        endLine: line,
        severity: 'medium',
        category: 'bug',
        title: `${word} is read before it is checked`,
        description: `The ${word} is read at line ${line} and never validated.`,
        suggestion: null,
      };
    });
    return {
      content: JSON.stringify({ findings }),
      model: this.model,
      usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
      createdAt: '2026-12-13T00:00:00.000Z',
      finishReason: 'stop',
    };
  }

  async completeWithTools(
    prompt: string,
    _tools: unknown[],
    options?: CompletionOptions,
  ): Promise<CompletionResult> {
    return this.complete(prompt, options);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

async function reviewWith(breadthContract: boolean | undefined): Promise<{
  kept: number;
  capped: number;
  prompts: string[];
}> {
  const provider = new FourPerLane();
  const engine = new LLMReviewEngine(provider, {
    // **The merge off, so what survives is what the lanes wrote**: this file is about the cap.
    dedupThreshold: 1,
    ...(breadthContract === undefined ? {} : { breadthContract }),
  });
  const results = await engine.reviewPullRequest([SECTION]);
  const kept = results.reduce((sum, result) => sum + result.findings.length, 0);
  const counts = engine.lastCounts as { dropped: { capped: number } };
  return { kept, capped: counts.dropped.capped, prompts: provider.prompts };
}

describe('the five lanes each spend their own slots when the device is on', () => {
  it('leaves the shipped contract byte-identical when the field is absent', () => {
    // **The property every measured device in this file holds**: a default that was on would silently re-price every
    // published figure, so `undefined` and `false` have to be the same prompt to the byte.
    expect(selectionContract(context())).toBe(
      selectionContract(context({ breadthContract: false })),
    );
    expect(selectionContract(context())).toContain('The budget is shared');
    expect(selectionContract(context())).toContain('and at this budget an');
  });

  it('holds the shipped contract to the fingerprint it had before the device existed', () => {
    // **Equality with `false` is not a guard, it is a tautology**: both arms run the same function. This is the guard -
    // the shipped contract's own bytes, taken from the commit this device was added on top of, over two paths because
    // the path list is interpolated and a rewrite that moved it would change this hash and nothing else.
    const shipped = selectionContract(
      context({ paths: ['src/load.ts', 'src/store.ts'], maxFindings: 12 }),
    );
    expect(createHash('sha256').update(shipped).digest('hex')).toBe(
      'a92847feb2535c428877f44b84c963e353eb85966e09ab41ccaea4d168cdcadc',
    );
    expect(shipped.length).toBe(4466);
  });

  it('says the slots belong to the question rather than to the pull request', () => {
    const on = selectionContract(context({ breadthContract: true, maxFindings: 3 }));
    expect(on).toContain('3 findings for the question this call asks, not for the pull request');
    expect(on).toContain('Each of the five lanes has its own');
    // **The sentence it replaces is the sentence that argues for the shared budget**, and leaving it in place would be
    // a contract that contradicts itself in two adjacent paragraphs.
    expect(on).not.toContain('The budget is shared');
  });

  it('drops the clause that prices an improvement against a shared budget', () => {
    // The clause is true of a shared budget and false of a per-lane one: with twelve slots spent across five lanes an
    // improvement really does cost a defect, and with three slots per lane it costs a slot in the lane that asked for it.
    expect(selectionContract(context({ breadthContract: true, maxFindings: 3 }))).not.toContain(
      'at this budget an improvement costs a defect',
    );
  });

  it('keeps the answer empty only for the question the lane was asked', () => {
    const on = selectionContract(context({ breadthContract: true, maxFindings: 3 }));
    // **§17's lesson is that a licence to omit costs recall**, so silence is not re-licensed here - it is scoped: an
    // empty answer is correct about this lane's question and says nothing about the other four.
    expect(on).toContain('An empty findings array is a valid and useful answer');
    expect(on).toContain('is a claim about your question only');
  });

  it('leaves every rule the device does not touch byte-identical', () => {
    const on = selectionContract(context({ breadthContract: true, maxFindings: 3 }));
    // **Six of the nine rules are the same rules.** A device that rewrote the contract would be a device measured
    // against six variables rather than one.
    expect(on).toContain('Every finding names its file');
    expect(on).toContain('A defect that spans files is one finding');
    expect(on).toContain('One finding per defect, not one per observation');
    expect(on).toContain('Lines are required, and must be lines of added code');
    expect(on).toContain('Severity is what a human would stop a merge for');
    // And the schema, which is the same schema.
    expect(on).toContain('"path": "<one of the paths listed above, exactly>"');
  });

  it('names one file without pluralising it, in both contracts', () => {
    // **The file count is interpolated twice now**, once in each contract, so the singular branch has to be taken in
    // both: a second contract that read "1 files in one diff" would be a defect a reader notices before a judge does.
    const single = ['src/load.ts'];
    expect(
      selectionContract(context({ paths: single, breadthContract: true, maxFindings: 3 })),
    ).toContain('1 file in one diff');
    expect(selectionContract(context({ paths: single }))).toContain('1 file in one diff');
  });

  it('moves the engine cap from the pull request to three slots per lane it ran', async () => {
    // **Twenty findings written, fifteen kept**: five lanes times three slots, against a shipped cap of twelve that
    // this fixture can now reach.
    const on = await reviewWith(true);
    expect(on.kept).toBe(15);
    expect(on.capped).toBe(5);
    expect(on.prompts).toHaveLength(5);
    for (const prompt of on.prompts) {
      expect(prompt).toContain('3 findings for the question this call asks');
    }
  });

  it('keeps the shipped twelve when the device is off', async () => {
    const off = await reviewWith(undefined);
    expect(off.kept).toBe(12);
    expect(off.capped).toBe(8);
    for (const prompt of off.prompts) {
      expect(prompt).toContain('12 findings for the pull request, not per file');
    }
  });
});
