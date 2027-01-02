#!/usr/bin/env npx tsx
// @code-analyzer — the S14 judge harness: recall, quiz coverage, six-dimension judge, faithfulness, persona pairs
//
// **The golden corpus (S13) fixed an answer key; this instrument is the thing that reads answers against it.**
// Every number it publishes is measured on the three pinned repositories at their pinned commits, with no model call
// and no secret: the retrieval is the product's own `searchEngineFor`, the tours are the product's own `planTour`, the
// answers are the product's own `renderTemplate` over the same fact pack `explain_node` builds, and the judge is the
// mechanical rubric in `scripts/lib/learn-judge-rubric.ts`. The record it writes is deterministic, so `--check`
// re-derives it byte for byte on a cold runner.
//
// **One process per repository.** Indexing `code-analyzer`'s 3,775 pinned files builds a graph whose heap does not
// come back down inside one Node process; a worker per repository puts each index in its own process and lets the
// parent assemble the parts. A repository whose worker fails fails the run — a partial record is never written.
//
// Usage:
//   tsx scripts/learn-judge.ts [--corpus <path>] [--cache <dir>] [--out <record>] [--json] [--require-gates]
//   tsx scripts/learn-judge.ts --check <record> [--corpus <path>] [--cache <dir>]
//   tsx scripts/learn-judge.ts --repo <id> [--part <path>] [--json] [--corpus <path>] [--cache <dir>]
//
// Exit: 0 the measurement completed (and, with --check, matched the committed record); 1 otherwise.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildFactPack,
  PERSONA_PLANS,
  planTour,
  relativizePath,
  renderTemplate,
  searchEngineFor,
  type LearnGraph,
} from '../packages/intelligence/src/index.js';
import { indexCheckout } from '../packages/cli/src/commands/search.js';
import { learnGraphFromStore } from '../packages/cli/src/commands/learn.js';
import { InMemoryGraphStore } from '../packages/infra/src/index.js';

import {
  ensureCheckout,
  loadCorpus,
  verifyRepository,
  type GoldenCorpus,
  type GoldenRepository,
} from './learn-golden-corpus.mjs';
import {
  buildAdjacency,
  makeLineReader,
  neighbourNames,
  parentFor,
  parseArgs,
  type Adjacency,
  type JudgeArgs,
} from './lib/learn-judge-harness.js';
import {
  aggregateRecord,
  allGatesPass,
  formatSummary,
  PERSONAS,
  renderRecord,
  type JudgePersona,
  type JudgeRecord,
  type QuizItemRecord,
  type RepoJudgeRecord,
  type RepoPart,
  type RepoPersonaRecord,
  type RetrievalQuestionRecord,
  type TourShapeRecord,
} from './lib/learn-judge-record.js';
import {
  decidePair,
  judgeAnswer,
  personaFit,
  retrievalOutcome,
  round,
  type ScoredDimension,
} from './lib/learn-judge-rubric.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const DEFAULT_CORPUS = 'tests/fixtures/learn-golden/corpus.json';
const JUDGE_REPEATS = 3;

interface StepProbe {
  readonly persona: JudgePersona;
  readonly step: string;
  readonly nodeId: number;
  readonly order: number;
  readonly label: string;
  readonly facts: readonly {
    readonly filePath: string;
    readonly line: number;
    readonly symbol?: string;
  }[];
  readonly whyHere: string;
  readonly pack: ReturnType<typeof buildFactPack>;
  readonly prose: string;
}

/** The explain_node answer for one tour step: same pack, same template, scored by the mechanical judge. */
function probeStep(
  persona: JudgePersona,
  step: {
    readonly order: number;
    readonly nodeIds: readonly number[];
    readonly facts: readonly {
      readonly filePath: string;
      readonly line: number;
      readonly symbol?: string;
    }[];
    readonly whyHere: string;
  },
  store: InMemoryGraphStore,
  adjacency: Adjacency,
  names: ReadonlyMap<number, string>,
  checkout: string,
): StepProbe {
  const nodeId = step.nodeIds[0];
  if (nodeId === undefined) throw new Error(`step ${String(step.order)} has no node`);
  const node = store.getNode(nodeId);
  if (node === null)
    throw new Error(
      `step ${String(step.order)} names node ${String(nodeId)} that is not in the store`,
    );
  const filePath = relativizePath(checkout, node.filePath);
  const facts =
    filePath === null ? [] : [{ filePath, line: node.startLine ?? 1, symbol: node.name }];
  const pack = buildFactPack({
    subject: node.name,
    kind: node.label,
    filePath,
    facts,
    neighbors: neighbourNames(adjacency, names, node.id),
    fanIn: adjacency.inbound.get(node.id) ?? 0,
    fanOut: adjacency.outbound.get(node.id) ?? 0,
  });
  return {
    persona,
    step: `${persona}#${String(step.order)}`,
    nodeId,
    order: step.order,
    label: node.label,
    facts: step.facts,
    whyHere: step.whyHere,
    pack,
    prose: renderTemplate(pack),
  };
}

/** Measure one pinned repository: retrieval over its citation questions, four tours, the judge and the pairs. */
export async function measureRepository(
  corpus: GoldenCorpus,
  repository: GoldenRepository,
  checkout: string,
): Promise<RepoPart> {
  const store = new InMemoryGraphStore();
  await indexCheckout(store, checkout, repository.id);
  const nodes = store.getAllNodes();
  const edges = store.getAllEdges();
  const { adjacency, names } = buildAdjacency(nodes, edges);
  const readLine = makeLineReader(checkout);

  // --- retrieval: the product's engine over the repository's golden citation questions -------------------------
  const engine = searchEngineFor(store);
  const questions: RetrievalQuestionRecord[] = [];
  let fileAt1 = 0;
  let fileAt3 = 0;
  let spanAt3 = 0;
  let lineAt3 = 0;
  for (const question of corpus.citationQuestions.filter(
    (item) => item.repository === repository.id,
  )) {
    const found = await engine.search(question.question, { maxResults: 3 });
    const spans = found.results.map((hit) => ({
      filePath: relativizePath(checkout, hit.node.filePath) ?? hit.node.filePath ?? '',
      startLine: hit.node.startLine ?? 1,
      endLine: hit.node.endLine ?? hit.node.startLine ?? 1,
    }));
    const outcome = retrievalOutcome(spans, question.gold);
    if (outcome.fileAt1) fileAt1 += 1;
    if (outcome.fileAt3) fileAt3 += 1;
    if (outcome.spanAt3) spanAt3 += 1;
    if (outcome.lineAt3) lineAt3 += 1;
    questions.push({
      id: question.id,
      fileAt1: outcome.fileAt1,
      fileAt3: outcome.fileAt3,
      spanAt3: outcome.spanAt3,
      lineAt3: outcome.lineAt3,
      top3: spans
        .slice(0, 3)
        .map((span) => `${span.filePath}:${String(span.startLine)}-${String(span.endLine)}`),
    });
  }

  // --- tours: the product's planner for every persona, twice, to prove the plan is deterministic ---------------
  const graph: LearnGraph = learnGraphFromStore(store, repository.id, checkout);
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const tours: Partial<Record<JudgePersona, TourShapeRecord>> = {};
  const planned = new Map<JudgePersona, ReturnType<typeof planTour>>();
  for (const persona of PERSONAS) {
    const tour = planTour(graph, { projectId: repository.id, persona });
    const again = planTour(graph, { projectId: repository.id, persona });
    planned.set(persona, tour);
    const facts = tour.steps.reduce((total, step) => total + step.facts.length, 0);
    const quizzes = tour.steps.filter((step) => step.quiz !== undefined).length;
    const shape =
      tour.steps.length >= 5 &&
      tour.steps.length <= 15 &&
      tour.steps.every((step) => step.facts.length >= 1) &&
      tour.steps.every((step) => step.nodeIds.every((id) => nodeIds.has(id)));
    tours[persona] = {
      steps: tour.steps.length,
      facts,
      quizzes,
      shape,
      deterministic: JSON.stringify(tour) === JSON.stringify(again),
    };
  }

  // --- quiz coverage: does a persona tour cite the evidence file of each canonical quiz question? ---------------
  const citedFiles = new Map<JudgePersona, Set<string>>();
  for (const persona of PERSONAS) {
    const tour = planned.get(persona);
    const files = new Set<string>();
    for (const step of tour?.steps ?? []) {
      for (const fact of step.facts) files.add(fact.filePath);
    }
    citedFiles.set(persona, files);
  }
  const quizItems: QuizItemRecord[] = corpus.quizQuestions
    .filter((item) => item.repository === repository.id)
    .map((item) => {
      const lineCited = PERSONAS.some((persona) =>
        (planned.get(persona)?.steps ?? []).some((step) =>
          step.facts.some(
            (fact) => fact.filePath === item.evidence.filePath && fact.line === item.evidence.line,
          ),
        ),
      );
      const byPersona = Object.fromEntries(
        PERSONAS.map((persona) => [
          persona,
          citedFiles.get(persona)?.has(item.evidence.filePath) ?? false,
        ]),
      ) as Record<JudgePersona, boolean>;
      return {
        id: item.id,
        byPersona,
        fileCited: PERSONAS.some((persona) => byPersona[persona]),
        lineCited,
      };
    });
  const quizCovered = quizItems.filter((item) => item.fileCited).length;

  // --- judge: the explain_node template of every step, three repeats, and every failed check named ------------
  const probes: StepProbe[] = [];
  for (const persona of PERSONAS) {
    const tour = planned.get(persona);
    for (const step of tour?.steps ?? []) {
      probes.push(probeStep(persona, step, store, adjacency, names, checkout));
    }
  }
  const dimensionSums = {
    correctness: 0,
    completeness: 0,
    clarity: 0,
    terminology: 0,
    brevity: 0,
    overall: 0,
  } as Record<ScoredDimension | 'overall', number>;
  let checksPassed = 0;
  let checksTotal = 0;
  let citations = 0;
  let resolved = 0;
  const failures: { step: string; check: string }[] = [];
  const repeatMeans: number[] = [];
  for (let repeat = 0; repeat < JUDGE_REPEATS; repeat += 1) {
    let sum = 0;
    for (const probe of probes) {
      const verdict = judgeAnswer({ pack: probe.pack, prose: probe.prose, readLine });
      sum += verdict.dimensions.overall;
      if (repeat === 0) {
        for (const dimension of Object.keys(dimensionSums) as (ScoredDimension | 'overall')[]) {
          dimensionSums[dimension] += verdict.dimensions[dimension];
        }
        checksPassed += verdict.passed;
        checksTotal += verdict.total;
        citations += verdict.faithfulness.citations;
        resolved += verdict.faithfulness.resolved;
        for (const check of verdict.checks) {
          if (!check.pass) failures.push({ step: probe.step, check: check.id });
        }
      }
    }
    repeatMeans.push(probes.length === 0 ? 0 : sum / probes.length);
  }
  const repeatRange = round(Math.max(...repeatMeans) - Math.min(...repeatMeans), 4);
  const judge: RepoJudgeRecord = {
    stepsJudged: probes.length,
    dimensionSums,
    repeatRange,
    checksPassed,
    checksTotal,
    failures: failures.sort((a, b) =>
      a.step === b.step ? a.check.localeCompare(b.check) : a.step.localeCompare(b.step),
    ),
  };

  // --- persona pairs: persona step vs generic (junior) step, blinded by pair key -------------------------------
  const byPersona = {} as Record<JudgePersona, { wins: number; losses: number; ties: number }>;
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let identical = 0;
  let pairs = 0;
  for (const persona of PERSONAS) {
    const plan = PERSONA_PLANS[persona];
    const tally = { wins: 0, losses: 0, ties: 0 };
    const personaTour = planned.get(persona);
    const genericTour = planned.get('junior');
    for (let position = 0; position < 5; position += 1) {
      const personaStep = personaTour?.steps[position % Math.max(personaTour.steps.length, 1)];
      const genericStep = genericTour?.steps[position % Math.max(genericTour.steps.length, 1)];
      if (personaStep === undefined || genericStep === undefined) continue;
      const personaProbe = probes.find(
        (probe) =>
          probe.persona === persona && probe.step === `${persona}#${String(personaStep.order)}`,
      );
      const genericProbe = probes.find(
        (probe) =>
          probe.persona === 'junior' && probe.step === `junior#${String(genericStep.order)}`,
      );
      if (personaProbe === undefined || genericProbe === undefined) continue;
      const fit = (probe: StepProbe): ReturnType<typeof personaFit> =>
        personaFit({
          plan,
          label: probe.label,
          order: probe.order,
          facts: probe.facts,
          whyHere: probe.whyHere,
          prose: probe.prose,
          readLine,
        });
      const key = `${repository.id}:${persona}:${String(position)}`;
      const verdict = decidePair(key, fit(personaProbe), fit(genericProbe));
      pairs += 1;
      if (personaStep.nodeIds[0] === genericStep.nodeIds[0]) identical += 1;
      if (verdict.winner === 'persona') {
        wins += 1;
        tally.wins += 1;
      } else if (verdict.winner === 'generic') {
        losses += 1;
        tally.losses += 1;
      } else {
        ties += 1;
        tally.ties += 1;
      }
    }
    byPersona[persona] = tally;
  }
  const persona: RepoPersonaRecord = { pairs, wins, losses, ties, identical, byPersona };

  return {
    id: repository.id,
    commit: repository.commit,
    nodes: nodes.length,
    retrieval: {
      total: questions.length,
      fileAt1,
      fileAt3,
      spanAt3,
      lineAt3,
      questions,
    },
    tours: tours as Record<JudgePersona, TourShapeRecord>,
    quiz: { total: quizItems.length, covered: quizCovered, items: quizItems },
    judge,
    faithfulness: { citations, resolved },
    persona,
  };
}

/** The worker's asynchronous tail: measure and write the part where the parent asked for it. */
async function runWorkerAsync(args: JudgeArgs): Promise<RepoPart> {
  const cacheRoot = args.cache ?? join(tmpdir(), 'learn-golden-corpus');
  const { corpus } = loadCorpus(parentFor(args.corpus));
  const repository = corpus.repositories.find((item) => item.id === args.repo);
  if (repository === undefined) {
    throw new Error(`No repository "${String(args.repo)}" in ${args.corpus}`);
  }
  const checkout = ensureCheckout(repository, { cacheRoot });
  const part = await measureRepository(corpus, repository, checkout);
  if (args.part !== undefined) {
    mkdirSync(dirname(parentFor(args.part)), { recursive: true });
    writeFileSync(parentFor(args.part), `${JSON.stringify(part, null, 2)}\n`, 'utf8');
  }
  if (args.json) process.stdout.write(`${JSON.stringify(part, null, 2)}\n`);
  return part;
}

function corpusBlock(corpusPath: string): {
  block: { path: string; snapshot: 'live'; bytes: number; sha256: string };
  corpus: GoldenCorpus;
} {
  const absolute = parentFor(corpusPath);
  const { corpus, bytes } = loadCorpus(absolute);
  const shown = isAbsolute(corpusPath)
    ? relative(ROOT, absolute).split('\\').join('/')
    : corpusPath;
  return {
    corpus,
    block: {
      path: shown,
      snapshot: 'live',
      bytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

/** Run every repository in its own worker process, verify the pins and assemble the record. */
function runAll(args: JudgeArgs): JudgeRecord {
  const { corpus, block } = corpusBlock(args.corpus);
  const cacheRoot = args.cache ?? join(tmpdir(), 'learn-golden-corpus');
  const scratch = mkdtempSync(join(tmpdir(), 'learn-judge-parts-'));
  const tsx = join(ROOT, 'node_modules', '.bin', 'tsx');
  const script = fileURLToPath(import.meta.url);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TSX_TSCONFIG_PATH: process.env.TSX_TSCONFIG_PATH ?? 'tsconfig.tests.json',
  };
  const parts: RepoPart[] = [];
  try {
    for (const repository of corpus.repositories) {
      const checkout = ensureCheckout(repository, { cacheRoot });
      const verified = verifyRepository(repository, checkout);
      if (verified.failures.length > 0) {
        throw new Error(`${repository.id} is not at its pin: ${verified.failures.join('; ')}`);
      }
      const partPath = join(scratch, `${repository.id}.json`);
      const result = spawnSync(
        tsx,
        [
          script,
          '--repo',
          repository.id,
          '--corpus',
          args.corpus,
          '--cache',
          cacheRoot,
          '--part',
          partPath,
        ],
        { cwd: ROOT, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      if (result.status !== 0 || !existsSync(partPath)) {
        throw new Error(
          `worker for ${repository.id} failed (exit ${String(result.status)}): ${result.stderr.trim()}`,
        );
      }
      parts.push(JSON.parse(readFileSync(partPath, 'utf8')) as RepoPart);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return aggregateRecord(block, parts);
}

const USAGE = [
  'Usage:',
  '  tsx scripts/learn-judge.ts [--corpus <path>] [--cache <dir>] [--out <record>] [--json] [--require-gates]',
  '  tsx scripts/learn-judge.ts --check <record> [--corpus <path>] [--cache <dir>]',
  '  tsx scripts/learn-judge.ts --repo <id> [--part <path>] [--json] [--corpus <path>] [--cache <dir>]',
].join('\n');

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (args.repo !== undefined) {
    await runWorkerAsync(args);
    return 0;
  }
  const record = runAll(args);
  const rendered = renderRecord(record);
  if (args.out !== undefined) {
    mkdirSync(dirname(parentFor(args.out)), { recursive: true });
    writeFileSync(parentFor(args.out), rendered, 'utf8');
  }
  if (args.check !== undefined) {
    const expectedPath = parentFor(args.check);
    if (!existsSync(expectedPath)) {
      process.stderr.write(
        `${args.check} does not exist; run this instrument with --out ${args.check} first\n`,
      );
      return 1;
    }
    if (readFileSync(expectedPath, 'utf8') !== rendered) {
      process.stderr.write(
        `${args.check} differs from the corpus and the pins re-derive; regenerate it with --out ${args.check}\n`,
      );
      return 1;
    }
  }
  if (args.json) {
    process.stdout.write(rendered);
  } else {
    process.stdout.write(formatSummary(record));
    if (args.check !== undefined) {
      process.stdout.write(
        `${args.check} matches the judge record re-derived from the corpus and the pins byte for byte\n`,
      );
    }
  }
  if (args.requireGates && !allGatesPass(record)) {
    process.stderr.write('one or more judge gates did not pass\n');
    return 1;
  }
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`learn-judge: ${String((error as Error)?.message ?? error)}\n`);
      process.exitCode = 1;
    });
}
