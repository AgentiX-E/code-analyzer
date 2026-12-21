#!/usr/bin/env node
/**
 * Discover-CLI gate (R-302/R-303) — `formal discover` is recomputed for all eight checked languages
 * from the SHA-pinned corpus. For each language it proves: listing without decisions exits 0 with no
 * verdict and the candidate undecided; `--emit-template` writes a decisions template that marks the
 * candidate undecided and feeding it back leaves the verdict empty; accepting the candidate by id
 * exits 2 with a grounded counterexample ending at the forbidden state; rejecting it exits 0 with no
 * verdict. The decision table is built from the discovered candidate id, so a drifted id fails the
 * gate.
 *
 *   pnpm exec tsx scripts/verify-discover-gate.mjs --out benchmarks/verify-discover.json [--check]
 *
 * $0: no LLM, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  executeFormalDiscover,
  runFormalDiscover,
} from '../packages/cli/src/commands/formal-discover.ts';

const SCHEMA = 'verify-discover/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-discover.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-DISCOVER-GATE: ${message}`);
  process.exit(1);
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function readPinned(path, expected) {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) die(`fixture not found: ${path}`);
  const text = readFileSync(full, 'utf8');
  if (sha256(text) !== expected) die(`fixture SHA-256 drifted: ${path}`);
  return text;
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-spec-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = sha256(corpusText);
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-spec-corpus/v1') die('wrong corpus schema');

const reader = (path) => {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) throw new Error(`ENOENT: ${path}`);
  return readFileSync(full, 'utf8');
};

function specFor(entry) {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: corpus.machine,
    file: entry.sourceFile,
    sourcePath: entry.sourceFile,
    testPath: entry.testFile,
    language: entry.lang,
    initial: entry.initial,
    invariants: [],
    invariantSentences: {},
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
  };
}

function recompute() {
  const languages = {};
  for (const entry of corpus.languages) {
    const spec = specFor(entry);
    const listed = runFormalDiscover(spec, reader);
    if (!listed.ok || listed.exitCode !== 0) die(`${entry.lang}: listing failed`);
    if (listed.candidates.length !== 1) die(`${entry.lang}: expected one candidate`);
    if (listed.verdictKind !== undefined || listed.verdict !== undefined) {
      die(`${entry.lang}: listing produced a verdict without acceptance`);
    }
    const candidate = listed.candidates[0];
    if (listed.undecided.length !== 1 || listed.undecided[0] !== candidate.id) {
      die(`${entry.lang}: candidate was not left undecided`);
    }

    const templateFiles = {
      'spec.json': JSON.stringify(spec),
      [entry.sourceFile]: readPinned(entry.sourceFile, entry.sourceSha256),
      [entry.testFile]: readPinned(entry.testFile, entry.testSha256),
    };
    let templateStdout = '';
    let templateStderr = '';
    let templateExit;
    const templateIo = {
      exists: (path) => path in templateFiles,
      readFile: (path) => {
        if (!(path in templateFiles)) throw new Error(`ENOENT: ${path}`);
        return templateFiles[path];
      },
      writeFile: (path, bytes) => {
        templateFiles[path] = bytes;
      },
      stdout: (text) => {
        templateStdout += text;
      },
      stderr: (text) => {
        templateStderr += text;
      },
      exit: (code) => {
        templateExit = code;
      },
    };
    executeFormalDiscover(
      'spec.json',
      { emitTemplate: 'template.json', format: 'json' },
      templateIo,
    );
    if (templateExit !== 0 || templateStderr !== '') {
      die(`${entry.lang}: emit-template failed: ${templateStderr}`);
    }
    const templateResult = JSON.parse(templateStdout);
    if (templateResult.schema !== 'code-analyzer/formal-discover/1' || !templateResult.ok) {
      die(`${entry.lang}: emit-template stdout was not a discover result`);
    }
    const templateText = templateFiles['template.json'];
    if (templateText === undefined) die(`${entry.lang}: emit-template wrote no file`);
    const template = JSON.parse(templateText);
    if (template.schema !== 'code-analyzer/formal-decisions/1') {
      die(`${entry.lang}: template schema drifted`);
    }
    if (
      template.decisions?.[candidate.id] !== 'undecided' ||
      Object.values(template.decisions ?? {}).some((value) => value !== 'undecided')
    ) {
      die(`${entry.lang}: emitted template did not mark every candidate undecided`);
    }
    const viaTemplate = runFormalDiscover(
      spec,
      (path) => (path === 'template.json' ? templateText : reader(path)),
      { decisions: 'template.json' },
    );
    if (!viaTemplate.ok || viaTemplate.exitCode !== 0) {
      die(`${entry.lang}: emitted template did not resolve to a no-defect run`);
    }
    if (viaTemplate.verdictKind !== undefined || viaTemplate.verdict !== undefined) {
      die(`${entry.lang}: emitted template produced a verdict before any acceptance`);
    }

    const accepted = runFormalDiscover(
      spec,
      (path) => {
        if (path === 'decisions.json') {
          return JSON.stringify({ decisions: { [candidate.id]: 'accepted' } });
        }
        return reader(path);
      },
      { decisions: 'decisions.json' },
    );
    if (!accepted.ok || accepted.exitCode !== 2) die(`${entry.lang}: accepted run did not exit 2`);
    if (accepted.verdictKind !== 'confirmed-finding') {
      die(`${entry.lang}: accepted verdict was ${String(accepted.verdictKind)}`);
    }
    const violation = accepted.verdict.violations.find(
      (item) => item.invariantId === `Inv-${candidate.id.slice(0, 12)}`,
    );
    if (!violation || violation.counterexample.at(-1) !== entry.state) {
      die(`${entry.lang}: counterexample did not end at ${entry.state}`);
    }

    const rejected = runFormalDiscover(
      spec,
      (path) => {
        if (path === 'decisions.json') {
          return JSON.stringify({ [candidate.id]: 'rejected' });
        }
        return reader(path);
      },
      { decisions: 'decisions.json' },
    );
    if (!rejected.ok || rejected.exitCode !== 0) die(`${entry.lang}: rejected run exited non-zero`);
    if (rejected.verdictKind !== undefined || rejected.verdict !== undefined) {
      die(`${entry.lang}: rejected candidate still produced a verdict`);
    }

    languages[entry.lang] = {
      candidateId: candidate.id,
      line: candidate.line,
      anchor: candidate.anchor,
      listed: { candidates: listed.candidates.length, verdictKind: null },
      accepted: {
        exitCode: accepted.exitCode,
        verdictKind: accepted.verdictKind,
        counterexample: violation.counterexample,
      },
      rejected: { exitCode: rejected.exitCode, verdictKind: null },
      template: {
        schema: template.schema,
        allUndecided: true,
        exitCode: viaTemplate.exitCode,
        verdictKind: viaTemplate.verdictKind ?? null,
      },
    };
  }
  if (Object.keys(languages).length !== 8) {
    die(`expected eight checked languages, saw ${Object.keys(languages).length}`);
  }
  return {
    schema: SCHEMA,
    corpusSha,
    languages,
    checks: {
      checkedLanguages: 8,
      listingHasNoVerdict: true,
      acceptedGroundsFinding: true,
      rejectedLeavesNoVerdict: true,
      templateRequiresExplicitAcceptance: true,
    },
  };
}

const artifact = recompute();
const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== artifactText) {
    die('committed artifact drifted from recomputation');
  }
  console.log(
    'VERIFY-DISCOVER-GATE check green: 8 languages, listing has no verdict, template requires acceptance, accepted grounds finding, rejected leaves no verdict',
  );
} else {
  writeFileSync(outPath, artifactText, 'utf8');
  console.log(`VERIFY-DISCOVER-GATE wrote ${outPath}`);
}
