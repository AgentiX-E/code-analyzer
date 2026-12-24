#!/usr/bin/env node
// @code-analyzer — what the at-line complement pass has to convert, and how many calls it buys
//
// **The device is one further call per file that already carries a finding (§379).** Its target is the at-line
// absent goldens: 434 of 683 on the record, of which defects hold 167 and conventions 180 by the stratified aim
// (§369/§372). The credit price (§366) says the promotion bar needs 129 credits from the at-line bucket at the
// comments a run already writes.
//
// **This file turns those committed numbers into the bar the pass is measured against**: how many files it calls on
// (distinct pull-request/file pairs carrying a finding, read from the record's own `detail` rows), how many credits
// per call that needs (`creditsRequired / calls`), and the conversion each family needs. It calls no model, reads no
// network and has no secret; `--check` recomputes the committed JSON byte for byte and `--assert` refuses an artifact
// whose arithmetic no longer follows from its inputs.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const READING_VERSION = 'aacr-complement-price-v1';
export const RECORD_PATH = 'benchmarks/aacr/competitor-baseline.json';
export const AIM_PATH = 'benchmarks/aacr-credit-aim.json';
export const PRICE_PATH = 'benchmarks/aacr-credit-price.json';
export const OUT_PATH = 'benchmarks/aacr-complement-price.json';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The distinct pull-request/file pairs carrying a finding, and the shape they came from. */
export function callPopulation(record) {
  const pulls = Object.values(record.pulls ?? {});
  const files = new Set();
  const commentedPulls = new Set();
  let findings = 0;
  for (const [url, pull] of Object.entries(record.pulls ?? {})) {
    const detail = Array.isArray(pull.detail) ? pull.detail : [];
    if (detail.length === 0) continue;
    commentedPulls.add(url);
    for (const finding of detail) {
      if (typeof finding.path !== 'string') continue;
      files.add(`${url}|${finding.path}`);
      findings += 1;
    }
  }
  return {
    pullRequests: pulls.length,
    commentedPullRequests: commentedPulls.size,
    commentedFiles: files.size,
    findings,
  };
}

/** Every family the aim carries, copied down to the fields this pass is priced on. */
export function familyBars(aim) {
  return (aim.aims ?? []).map((row) => ({
    family: String(row.family),
    comments: Number(row.extraComments),
    creditsRequired: Number(row.creditsRequired),
    conversion: Number(row.conversion),
    reachable: Boolean(row.reachable),
  }));
}

/** The reading, computed from the record and the aim alone. */
export function complementPrice(record, aim, price) {
  const calls = callPopulation(record);
  const families = familyBars(aim);
  const atLineShape = (price?.shapes ?? []).find(
    (shape) => shape.label === 'one-comment-per-at-line',
  );
  const creditsRequired = Number(atLineShape?.creditsRequired);
  if (!Number.isFinite(creditsRequired) || creditsRequired <= 0)
    throw new Error('the aim carries no positive at-line credit requirement');
  const atLine = Number(aim.rowSet?.atLine);
  if (!Number.isFinite(atLine) || atLine <= 0)
    throw new Error('the aim carries no at-line population');
  if (calls.commentedFiles <= 0) throw new Error('the record carries no commented file to call on');
  const conversionRequired = creditsRequired / atLine;
  const creditsPerCallRequired = creditsRequired / calls.commentedFiles;
  return {
    version: READING_VERSION,
    comment: [
      '**What the at-line complement pass has to convert to clear the promotion bar.**',
      '',
      'Inputs: `benchmarks/aacr/competitor-baseline.json` (the findings each pull request carries, for the call',
      'population) and `benchmarks/aacr-credit-aim.json` (the at-line credit requirement and the family bars). No',
      'model is called; `--check` recomputes this file byte for byte and `--assert` holds every identity.',
    ],
    rowSet: calls,
    atLine,
    creditsRequired,
    conversionRequired,
    creditsPerCallRequired,
    families,
  };
}

/** The identities an independent reader can check without trusting the writer. */
export function assertComplementPrice(record) {
  const { rowSet, atLine, creditsRequired, conversionRequired, creditsPerCallRequired } = record;
  if (!rowSet || typeof rowSet.commentedFiles !== 'number' || rowSet.commentedFiles <= 0)
    throw new Error('the reading carries no commented-file population');
  if (!Number.isFinite(atLine) || atLine <= 0)
    throw new Error('the reading carries no at-line population');
  if (!Number.isFinite(creditsRequired) || creditsRequired <= 0)
    throw new Error('the reading carries no credit requirement');
  const close = (a, b) => Math.abs(a - b) <= 1e-12;
  if (!close(conversionRequired, creditsRequired / atLine))
    throw new Error('conversionRequired is not creditsRequired / atLine');
  if (!close(creditsPerCallRequired, creditsRequired / rowSet.commentedFiles))
    throw new Error('creditsPerCallRequired is not creditsRequired / commentedFiles');
  if (!Array.isArray(record.families) || record.families.length === 0)
    throw new Error('the reading carries no family bars');
  for (const family of record.families) {
    if (family.comments <= 0) throw new Error(`family ${family.family} has no comments`);
    if (Math.abs(family.conversion - family.creditsRequired / family.comments) > 1e-4)
      throw new Error(`family ${family.family} conversion is not its credits over its comments`);
  }
  return (
    `complement price ${creditsRequired} credits over ${String(rowSet.commentedFiles)} calls ` +
    `(${creditsPerCallRequired.toFixed(4)}/call), ${conversionRequired.toFixed(4)} of ${String(atLine)} at-line`
  );
}

function parseArgs(argv) {
  const options = {
    record: RECORD_PATH,
    aim: AIM_PATH,
    price: PRICE_PATH,
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--record') options.record = value;
    else if (flag === '--aim') options.aim = value;
    else if (flag === '--price') options.price = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function local(path) {
  return path.startsWith('/') ? path : join(ROOT, path);
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/aacr-complement-price.mjs [--record <json>] [--aim <json>] [--price <json>] ' +
        '[--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.out !== '' || options.check !== '') {
    const record = JSON.parse(readFileSync(local(options.record), 'utf8'));
    const aim = JSON.parse(readFileSync(local(options.aim), 'utf8'));
    const price = JSON.parse(readFileSync(local(options.price), 'utf8'));
    const rendered = `${JSON.stringify(complementPrice(record, aim, price), null, 2)}\n`;
    if (options.out !== '') {
      writeFileSync(local(options.out), rendered);
      process.stdout.write(`AACR-COMPLEMENT-PRICE ${options.out} written\n`);
    }
    if (options.check !== '') {
      const committed = readFileSync(local(options.check), 'utf8');
      if (committed !== rendered) {
        process.stderr.write(`${options.check} is not the recomputation: the inputs differ\n`);
        process.exit(1);
      }
      process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
      process.stdout.write(`${assertComplementPrice(JSON.parse(rendered))}\n`);
    }
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertComplementPrice(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
