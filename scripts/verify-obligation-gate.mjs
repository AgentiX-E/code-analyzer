#!/usr/bin/env node
/**
 * Verification obligation gate — recomputes every card, obligation and assumption from a SHA-pinned
 * corpus and holds the committed artifact byte-for-byte.
 *
 * `--out` writes `verify-obligations/v1`; `--check` recomputes and refuses drift. $0: no LLM, no
 * network, no secret, no API key.
 *
 * Run via tsx because product logic is TypeScript:
 *   pnpm exec tsx scripts/verify-obligation-gate.mjs --out benchmarks/verify-obligations.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assumptionsFromSource,
  buildCapabilityCards,
  capabilityCoverage,
  makeObligation,
} from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-obligations/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-obligations.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-OBLIGATION-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-obligation-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-obligation-corpus/v1') die('wrong corpus schema');

const fixturePath = resolve(process.cwd(), corpus.fixture.path);
if (!existsSync(fixturePath)) die(`fixture not found: ${corpus.fixture.path}`);
const source = readFileSync(fixturePath, 'utf8');
const sourceSha = createHash('sha256').update(source).digest('hex');
if (sourceSha !== corpus.fixture.sha256) die('fixture SHA-256 drifted');

function recompute() {
  const cards = buildCapabilityCards();
  const coverage = capabilityCoverage();
  const byTrust = {};
  for (const card of cards) byTrust[card.trust] = (byTrust[card.trust] ?? 0) + 1;
  const summary = {
    cardCount: cards.length,
    checked: byTrust['checked'] ?? 0,
    schemaChecked: byTrust['schema-checked'] ?? 0,
    notApplicable: byTrust['not-applicable'] ?? 0,
    noBackend: byTrust['trusted/no-backend'] ?? 0,
    falseProven: coverage.falseProven,
  };
  for (const [key, expected] of Object.entries(corpus.expected)) {
    if (summary[key] !== expected) {
      die(`expected ${key}=${expected}, recomputed ${summary[key]}`);
    }
  }
  if (coverage.missing.length > 0) die(`missing capability cards: ${coverage.missing.join(', ')}`);

  const ids = new Set();
  const obligations = corpus.obligations.map((entry) => {
    const obligation = makeObligation({
      subject: {
        lang: entry.lang,
        file: entry.file,
        symbol: entry.symbol,
        hostRegistered: true,
      },
      fragment: entry.fragment,
      property: entry.property,
      sourceRef: { file: entry.file, line: entry.line, hash: sourceSha },
      semantics: { gaps: entry.gaps },
    });
    if (ids.has(obligation.id)) die(`duplicate obligation id ${obligation.id}`);
    ids.add(obligation.id);
    const again = makeObligation({
      subject: obligation.subject,
      fragment: obligation.fragment,
      property: obligation.property,
      sourceRef: obligation.sourceRef,
      semantics: obligation.semantics,
    });
    if (again.id !== obligation.id) die('obligation id is not deterministic');
    return {
      id: entry.id,
      obligationId: obligation.id,
      fragment: obligation.fragment,
      gaps: obligation.semantics.gaps,
    };
  });

  let rejected = false;
  try {
    makeObligation({
      subject: { lang: 'typescript', file: 'x.ts', symbol: 'X', hostRegistered: true },
      fragment: 'ts-switch-state',
      property: { kind: 'invariant', spec: 'NoGap' },
      sourceRef: { file: 'x.ts', line: 1, hash: sourceSha },
      semantics: { gaps: [] },
    });
  } catch {
    rejected = true;
  }
  if (!rejected) die('obligation with empty gaps was accepted');

  const assumptions = assumptionsFromSource(source, corpus.fixture.path, corpus.assumptions);
  if (assumptions.length !== corpus.assumptions.length) die('assumptions were not registered');
  if (assumptions.every((a) => a.mark !== '(!)')) die('unguaranteed assumption was not marked (!)');

  return {
    schema: SCHEMA,
    corpusSha,
    fixture: { path: corpus.fixture.path, sha256: sourceSha },
    cards: summary,
    obligations,
    assumptions,
    checks: {
      capabilityCardsComplete: true,
      falseProvenZero: summary.falseProven === 0,
      obligationIdsDeterministic: true,
      emptyGapsRejected: rejected,
      unguaranteedAssumptionMarked: true,
    },
  };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  const onDisk = readFileSync(outPath, 'utf8');
  if (onDisk !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-OBLIGATION-GATE check green: ${artifact.cards.cardCount} cards, ${artifact.obligations.length} obligations, false-proven=${artifact.cards.falseProven}`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `VERIFY-OBLIGATION-GATE wrote ${artifact.cards.cardCount} cards, ${artifact.obligations.length} obligations, sha256=${corpusSha.slice(0, 12)}`,
  );
}
