// **A diagnostic may not veto a decision, and a step may not ask for an arm nobody bought.**
//
// Two failures of the same shape were paid for on run 48661820314, after the round had already been billed:
//
//   1. **A step asked for data the dispatch had switched off.** `Attribute the gap to the corpus's own categories` reads
//      the competitor emission *inside this run's artifact* - the two columns it decomposes are ours and theirs - so an
//      arm dispatched with `competitor: off` has no gap to decompose and `scripts/aacr-category-gap.mjs` refuses, by
//      design, with `no competitor emission`. The two steps around it were gated on `inputs.competitor != 'off'`; this
//      one was not, so **both arms of a fold confirmation went red after their figures had been written**.
//   2. **That red then deleted the verdict.** `needs: aacr-bench` with no status function in the job's `if` means the
//      implicit `success() && …`, so `The two runs, paired` was skipped - and with it `Promote the winning arm`, whose
//      condition read `needs.aacr-bench.result == 'success'`. **Three hundred and thirty-four thousand tokens of review
//      were in the artifact and nothing in the workflow was allowed to read them.**
//
// The lesson is not "add one condition". It is that §154 and §155 - a red step must not take the artifact, a red audit
// must not take the figure - have a third and a fourth layer: **a red diagnostic must not take the pairing, and the job
// that applies the rule must be gated on evidence rather than on the colour of the job that produced it.**
//
// These cases read the workflow as text, line by line, the way every other structural test in this directory does. A
// regex over the whole file has to encode four levels of indentation and the end of a block scalar at once, and a parser
// whose failure mode is "no steps found" certifies every file it cannot read - so the parser below is asserted to have
// found the jobs and the steps it is asked about before any of them is judged.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'aacr-bench.yml');
const SOURCE = readFileSync(WORKFLOW, 'utf8');

interface Step {
  readonly name: string;
  readonly condition: string | null;
  readonly run: string;
}

interface Job {
  readonly name: string;
  readonly condition: string | null;
  readonly steps: readonly Step[];
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * The workflow split into jobs and steps, carrying each `if:` and each `run:` body.
 *
 * `run: |` opens a block scalar whose body is everything indented deeper than the key; the body ends at the first
 * non-blank line at or above that indentation. Reading it this way is what lets a case ask *which script a step runs*,
 * which is the question all of the gates here are about.
 */
function parse(source: string): Job[] {
  const lines = source.split('\n');
  const jobs: Job[] = [];
  let job: { name: string; condition: string | null; steps: Step[] } | null = null;
  let step: { name: string; condition: string | null; run: string[] } | null = null;
  let inRun = false;

  const closeStep = () => {
    if (job !== null && step !== null) job.steps.push({ ...step, run: step.run.join('\n') });
    step = null;
    inRun = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const indent = indentOf(line);

    // A job is the only thing at two spaces under `jobs:`; `on:`, `env:` and the comment prose are at column zero.
    if (indent === 2 && /^ {2}[a-zA-Z][\w-]*:\s*$/.test(line)) {
      closeStep();
      if (job !== null) jobs.push({ ...job, steps: [...job.steps] });
      job = { name: trimmed.slice(0, -1), condition: null, steps: [] };
      continue;
    }
    if (job === null) continue;

    // The job's own `if:` sits at four spaces and only before the first step.
    if (indent === 4 && /^ {4}if:\s*(.+)$/.test(line) && step === null) {
      job.condition = line.replace(/^ {4}if:\s*/u, '').trim();
      continue;
    }

    if (indent === 6 && trimmed.startsWith('- name: ')) {
      closeStep();
      step = { name: trimmed.slice('- name: '.length).trim(), condition: null, run: [] };
      continue;
    }
    if (step === null) continue;

    if (inRun) {
      if (indent > 8) {
        step.run.push(line);
        continue;
      }
      inRun = false;
    }
    if (indent === 8 && /^ {8}if:\s*/.test(line)) {
      step.condition = line.replace(/^ {8}if:\s*/u, '').trim();
      continue;
    }
    if (indent === 8 && /^ {8}run:\s*\|/.test(line)) {
      inRun = true;
    }
  }
  closeStep();
  if (job !== null) jobs.push({ ...job, steps: [...job.steps] });
  return jobs;
}

const JOBS = parse(SOURCE);

const jobNamed = (name: string): Job => {
  const found = JOBS.find((candidate) => candidate.name === name);
  expect(found, `the workflow has no job named ${name}`).toBeDefined();
  return found as Job;
};

/**
 * **Whether an `if:` expression is a status function**, which is the only thing that stops GitHub from ANDing the job's
 * condition with `success()`. `!cancelled()` is the one used here because `always()` would also run the job for a
 * cancelled run - the §58.1 shape this repository has already paid for once.
 */
const isStatusGated = (condition: string | null): boolean =>
  condition !== null && /(^|[\s(])!(cancelled|failed)\(\)/u.test(condition);

describe('the shape of the workflow itself', () => {
  it('parses the jobs and the steps it is about, rather than certifying a file it could not read', () => {
    // **The assertion that keeps every case below honest.** A parser that quietly found nothing would pass all of them.
    expect(JOBS.length).toBeGreaterThan(4);
    expect(jobNamed('aacr-bench').steps.length).toBeGreaterThan(10);
    expect(jobNamed('compare').steps.length).toBeGreaterThan(3);
  });
});

describe('a step that needs the competitor arm is gated on the arm being bought', () => {
  it('runs the gap decomposition only on a dispatch that bought the competitor', () => {
    const steps = JOBS.flatMap((job) => job.steps).filter((step) =>
      step.run.includes('aacr-category-gap.mjs'),
    );
    // The step exists, so this is a statement about a real gate rather than about a deleted step.
    expect(steps.length).toBeGreaterThan(0);

    for (const step of steps) {
      expect(step.condition, `${step.name} runs a two-column decomposition with no gate`).toContain(
        "inputs.competitor != 'off'",
      );
    }
  });

  it('names the refusal the script answers with, so the gate is a precondition and not a preference', () => {
    // The instrument's own refusal is what makes the gate necessary: an arm without the second column has no gap, and
    // the script says so instead of decomposing one arm and calling it a gap.
    const gap = readFileSync(join(ROOT, 'scripts', 'aacr-category-gap.mjs'), 'utf8');
    expect(gap).toContain('no competitor emission');
  });
});

describe('a verdict is gated on the evidence, not on the colour of the job that produced it', () => {
  it('runs the pairing for a run that was not cancelled, even when a diagnostic went red', () => {
    const compare = jobNamed('compare');
    expect(isStatusGated(compare.condition)).toBe(true);
    expect(compare.condition).toContain("(inputs.second_concern || 'off') == 'pair-fold'");
  });

  it('applies the promotion rule to a run that was not cancelled, whatever colour the bench job ended', () => {
    const promote = jobNamed('promote');
    expect(isStatusGated(promote.condition)).toBe(true);
    expect(promote.condition).toContain("(inputs.promote || 'off') == 'on'");
    // **The specific expression that vetoed the promotion on 48661820314.** A job that reads the artifacts and applies a
    // rule with ten named refusals does not need the producer's colour as an eleventh.
    expect(promote.condition).not.toContain("needs.aacr-bench.result == 'success'");
  });

  it('still refuses to pair or promote a cancelled dispatch', () => {
    // `!cancelled()` rather than `always()`, for the reason the §58.1 incident states: a cancelled run can leave an
    // artifact under an arm's name, and a verdict read from it describes a dispatch that never finished.
    for (const name of ['compare', 'promote']) {
      expect(jobNamed(name).condition).not.toContain('always()');
    }
  });
});
