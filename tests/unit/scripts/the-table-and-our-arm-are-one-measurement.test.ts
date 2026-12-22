/**
 * **The table is one measurement of two arms, and three things had to be true for it to be one.**
 *
 * §278 reads the replay's own log and finds the comparison had three silent defects, each of which produced a plausible
 * table: **a prompt that was not the field's**, **a competitor the corpus cannot list**, and **a `MAX_PRS` no step ever
 * passed**. None of them failed a job, and the row they produced - ours at F1 `0.2` beside a competitor at `0.3846` on a
 * different number of pull requests - was published as a head-to-head.
 *
 * This file holds the three fixes. Two are functions and are asserted on their behaviour; the third is a workflow input and
 * is asserted against the workflow, because **a variable that never reached the step is the defect**, and a test of the
 * script alone would pass with the wiring still missing.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  armsToScore,
  prUrlsToScore,
  promptFor,
  toolsToScore,
} from '../../../.github/scripts/field-comparison.mjs';

const WORKFLOW = '.github/workflows/martian-harness.yml';

describe('the judge prompt is the field’s, not one of our own', () => {
  it('asks the question their `step3_judge_comments` asks, in its words', () => {
    const prompt = promptFor('GOLDEN', 'CANDIDATE');
    // **The opening line and the response shape are the two things a reader compares between two prompts.** Ours used to
    // say "You are comparing a code review comment against a known issue" and ask for `{"match", "confidence"}` with a
    // high/medium/low string; theirs names the task and asks for a numeric confidence beside the reasoning.
    expect(prompt.startsWith('You are evaluating AI code review tools.')).toBe(true);
    expect(prompt).toContain(
      '"reasoning": "brief explanation", "match": true/false, "confidence": 0.0-1.0',
    );
    expect(prompt).toContain('- Accept semantic matches - different wording is fine');
    // **And the two substitutions land in the places their formatter puts them**, golden first: a prompt that swapped them
    // would ask whether a golden matches the candidate, which is the same question read backwards and scores differently.
    expect(prompt.indexOf('GOLDEN')).toBeLessThan(prompt.indexOf('CANDIDATE'));
    expect(prompt).toContain("Golden Comment (the issue we're looking for):\nGOLDEN");
    expect(prompt).toContain("Candidate Issue (from the tool's review):\nCANDIDATE");
  });
});

describe('the tool set includes the arm the corpus cannot list', () => {
  const data = {
    'o/r#1': { reviews: [{ tool: 'greptile' }, { tool: 'qodo' }], golden_comments: [] },
    'o/r#2': { reviews: [{ tool: 'greptile' }], golden_comments: [] },
  };
  const ours = {
    'o/r#1': { 'agentix-e': [{ text: 'a' }], 'open-code-review-deepseek': [{ text: 'b' }] },
    'o/r#2': { 'agentix-e': [{ text: 'c' }] },
  };

  it('scores every corpus tool and every tool our candidates file carries', () => {
    const tools = toolsToScore(data, Object.keys(data), ours);
    expect(tools).toEqual(['agentix-e', 'greptile', 'open-code-review-deepseek', 'qodo'].sort());
  });

  it('scores the two arms by default, because that is the comparison the dispatch bought', () => {
    // **Fifty-three tools at fifty pull requests is fifty times the bill for a question nobody asked.** The registered claim
    // is the head-to-head, so the default is the arms and `MARTIAN_FIELD=1` asks for the board.
    expect(armsToScore(Object.keys(data), ours, 'agentix-e')).toEqual(
      ['agentix-e', 'open-code-review-deepseek'].sort(),
    );
  });
});

describe('the scored pull requests are the ones the harness reviewed', () => {
  const data = {
    'o/r#1': { reviews: [], golden_comments: [] },
    'o/r#2': { reviews: [], golden_comments: [] },
    'o/r#3': { reviews: [], golden_comments: [] },
  };

  it('takes the URLs from our candidates file when the benchmark data lists them in another order', () => {
    // **The five-PR smoke read zero candidates because the two files disagree about order.** The harness reviewed
    // `cal.com` rows from the corpus it downloaded; `benchmark_data.json` starts with `keycloak`, so slicing its first
    // five keys scored five pull requests nobody reviewed and failed the run with "no tool had a candidate". The slice
    // has to be the reviewed rows, and a URL absent from the data cannot be scored.
    const ours = {
      'o/r#3': { 'agentix-e': [{ text: 'c', path: 'c.ts', line: 1 }] },
      'o/r#1': { 'agentix-e': [{ text: 'a', path: 'a.ts', line: 1 }] },
      'o/r#9': { 'agentix-e': [{ text: 'missing', path: 'x.ts', line: 1 }] },
    };
    expect(prUrlsToScore(data, ours, 2)).toEqual(['o/r#3', 'o/r#1']);
  });

  it('falls back to the data order when no candidates file exists', () => {
    expect(prUrlsToScore(data, {}, 2)).toEqual(['o/r#1', 'o/r#2']);
  });
});

describe('the workflow passes what the script reads', () => {
  const workflow = readFileSync(WORKFLOW, 'utf8');

  it('passes `MAX_PRS` to the step that scores the table, at fifty', () => {
    // **The defect was an unset variable, not a wrong default.** The script defaulted to six, and the step passed nothing -
    // so both halves of the fix are checked: the value in the step, and the number it carries.
    const step = workflow.slice(workflow.indexOf('Score the whole field with one judge'));
    const env = step.slice(0, step.indexOf('run:'));
    expect(env).toContain("MAX_PRS: ${{ inputs.max_pull_requests || '50' }}");
    expect(env).toContain('MARTIAN_JUDGE_CACHE');
  });

  it('no longer asks their judge to score a tool their corpus cannot list', () => {
    // **The step that printed "Resuming: 50 evaluations completed" and judged nothing.** Their work list is built from
    // `benchmark_data.reviews`, so the competitor's name there is a name no row carries; the arm is scored by our script,
    // in the same pass as every other tool.
    const step = workflow.slice(workflow.indexOf('Their judge step'));
    const loop = step.slice(0, step.indexOf('find results'));
    expect(loop).toContain('for tool in agentix-e; do');
    // **The loop line specifically**, because the comment above it names the competitor to explain why it is not there.
    expect(loop).not.toContain('for tool in agentix-e open-code-review-deepseek');
  });
});
