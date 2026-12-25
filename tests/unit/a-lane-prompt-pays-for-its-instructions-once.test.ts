// **A lane pays for its instructions once, not once per file: the constant block leads the prompt.**
//
// The end-to-end case `a-lane-pays-for-its-instructions-once` measures the bytes that reach the socket and the share
// that is a prefix an earlier call already sent. The unit half is the arrangement: the shipped order puts the head and
// tail - which are the same characters for every file the lane reads - first and the file-specific target-and-diff
// block last, so the prefix two files share is the whole constant block. The two other orders exist so the device can
// be turned off, and all three contain the same characters.

import { describe, expect, it } from 'vitest';

import {
  PROMPT_ORDERS,
  composeLanePrompt,
  sharedPrefix,
} from '../../packages/intelligence/src/review/llm/prompts.js';

import type { PromptContext } from '../../packages/intelligence/src/review/llm/prompts.js';

const HEAD = 'LANE INSTRUCTIONS: read the change and answer with findings as JSON.\n';
const TAIL = '\nEnd of lane instructions.';
/** Head, tail and the blank line the shipped order puts between them and the block: the constant prefix. */
const CONSTANT = `${HEAD}${TAIL}\n\n`;

const contextOf = (filePath: string, diffContent: string): PromptContext => ({
  filePath,
  changeType: 'modified',
  diffContent,
  scope: 'file',
});

function commonPrefixLength(left: string, right: string): number {
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared])
    shared += 1;
  return shared;
}

describe('the shipped order leads with the constant block', () => {
  it('places head and tail before the target-and-diff block', () => {
    const ctx = contextOf('src/a.ts', 'diff --git a/src/a.ts b/src/a.ts');
    const prompt = composeLanePrompt(ctx, HEAD, TAIL);
    expect(prompt).toBe(`${CONSTANT}${sharedPrefix(ctx)}`);
    expect(prompt.startsWith(HEAD)).toBe(true);
  });

  it('shares the whole constant block between two files of one lane', () => {
    const firstCtx = contextOf('src/a.ts', 'diff for a');
    const secondCtx = contextOf('src/b.ts', 'diff for b');
    const first = composeLanePrompt(firstCtx, HEAD, TAIL);
    const second = composeLanePrompt(secondCtx, HEAD, TAIL);
    // The shared prefix is the constant block plus whatever the two target blocks happen to agree on before they differ.
    const targetAgrees = commonPrefixLength(sharedPrefix(firstCtx), sharedPrefix(secondCtx));
    expect(commonPrefixLength(first, second)).toBe(CONSTANT.length + targetAgrees);
    expect(commonPrefixLength(first, second)).toBeGreaterThanOrEqual(CONSTANT.length);
  });

  it('does not share the whole constant block across files in either alternative order', () => {
    for (const order of ['diff-first', 'lane-first'] as const) {
      const first = composeLanePrompt(
        { ...contextOf('src/a.ts', 'diff for a'), promptOrder: order },
        HEAD,
        TAIL,
      );
      const second = composeLanePrompt(
        { ...contextOf('src/b.ts', 'diff for b'), promptOrder: order },
        HEAD,
        TAIL,
      );
      expect(first).not.toBe(second);
      expect(commonPrefixLength(first, second)).toBeLessThan(CONSTANT.length);
    }
  });
});

describe('the three orders reorder the same characters and nothing else', () => {
  it('lists the shipped order first, and composes every order from the same parts', () => {
    expect(PROMPT_ORDERS[0]).toBe('boilerplate-first');
    const ctx = contextOf('src/a.ts', 'diff for a');
    const parts = [HEAD, TAIL, sharedPrefix(ctx)];
    const prompts = PROMPT_ORDERS.map((promptOrder) =>
      composeLanePrompt({ ...ctx, promptOrder }, HEAD, TAIL),
    );
    for (const prompt of prompts) {
      for (const part of parts) expect(prompt).toContain(part.trim());
    }
    // **The same characters in a different arrangement**, so a reordering cannot rewrite a sentence; the only other
    // difference between the three is where the blank-line separator falls, which is why the raw strings are pairwise
    // distinct. Whitespace is dropped before the multiset is taken because the separator is the whitespace.
    const multiset = (prompt: string) => [...prompt.replace(/\s+/gu, '')].sort().join('');
    expect(new Set(prompts.map(multiset)).size).toBe(1);
    expect(new Set(prompts).size).toBe(PROMPT_ORDERS.length);
  });
});
