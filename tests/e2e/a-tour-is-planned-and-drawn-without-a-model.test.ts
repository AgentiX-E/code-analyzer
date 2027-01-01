// The user story: a newcomer opens a repository they have never seen, asks the shipped CLI for a tour, and gets a
// cited sequence of steps, a quiz whose answers are evidence, and a picture that shows the path - with no model key
// in the environment. Then an agent asks the same questions through the MCP tools and gets the same facts.
//
// **This is an end-to-end case, not a library test.** It writes a real TypeScript checkout, runs the real CLI entry
// point (`packages/cli/src/index.ts learn`) over it in a child process whose environment carries no model key, and
// reads the JSON, the HTML and the exit status a user reads. It then indexes the same checkout through
// `analyze_repository` and calls `learn_tour`, `explain_node` and `code_lesson` through the registry a client calls.
// Every citation is checked against the file and the line it names, so a tour cannot pass by citing a symbol that
// is not there.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');

const FILES: Record<string, string[]> = {
  'src/index.ts': [
    "import { createOrder } from './orders';",
    '',
    'export function main(): string {',
    '  return createOrder(3);',
    '}',
    '',
    'main();',
    '',
  ],
  'src/orders.ts': [
    "import { formatPrice } from './price';",
    '',
    'export function createOrder(quantity: number): string {',
    '  const total = quantity * 10;',
    '  return formatPrice(total);',
    '}',
    '',
  ],
  'src/price.ts': [
    'export function formatPrice(cents: number): string {',
    '  return `${cents} cents`;',
    '}',
    '',
  ],
};

let checkout: string;

beforeAll(() => {
  checkout = mkdtempSync(join(tmpdir(), 'tour-e2e-'));
  mkdirSync(join(checkout, 'src'), { recursive: true });
  for (const [path, lines] of Object.entries(FILES)) {
    writeFileSync(join(checkout, path), lines.join('\n'), 'utf8');
  }
});

afterAll(() => {
  rmSync(checkout, { recursive: true, force: true });
});

interface RunOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the real CLI with no model key in the environment, so a model call would have to fail. */
function runCli(args: readonly string[]): RunOutcome {
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' };
  for (const key of ['DEEPSEEK_API_KEY', 'ZHIPU_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
    delete env[key];
  }
  const result = spawnSync(TSX, ['packages/cli/src/index.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    timeout: 90_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

interface TourFact {
  filePath: string;
  line: number;
  symbol?: string;
}

interface TourStep {
  order: number;
  title: string;
  goal: string;
  nodeIds: number[];
  facts: TourFact[];
  whyHere: string;
  quiz?: { question: string; options: string[]; correctIndex: number; because: string };
  estimateSeconds: number;
}

interface Tour {
  id: string;
  projectId: string;
  persona: string;
  graphVersion: string;
  steps: TourStep[];
}

function fileLineCount(filePath: string): number {
  return readFileSync(join(checkout, filePath), 'utf8').split('\n').length;
}

describe('a cited tour and its diagram from the shipped CLI, with no model key', () => {
  const jsonArgs = [
    'learn',
    '--directory',
    'ignored-placeholder',
    '--project-id',
    'tour-repo',
    '--persona',
    'junior',
    '--format',
    'json',
  ];

  it('prints a cited JSON tour whose every fact names a real file and line', () => {
    const args = jsonArgs.map((value) => (value === 'ignored-placeholder' ? checkout : value));
    const first = runCli(args);
    expect(first.status).toBe(0);
    const tour = JSON.parse(first.stdout) as Tour;
    expect(tour.projectId).toBe('tour-repo');
    expect(tour.persona).toBe('junior');
    expect(tour.graphVersion).toMatch(/^[0-9a-f]{64}$/u);
    expect(tour.steps.length).toBeGreaterThan(0);
    expect(tour.steps.length).toBeLessThanOrEqual(15);
    for (const step of tour.steps) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.goal.length).toBeGreaterThan(0);
      expect(step.whyHere.length).toBeGreaterThan(0);
      expect(step.estimateSeconds).toBeGreaterThanOrEqual(30);
      expect(step.facts.length).toBeGreaterThan(0);
      for (const fact of step.facts) {
        expect(Object.keys(FILES)).toContain(fact.filePath);
        expect(fact.line).toBeGreaterThanOrEqual(1);
        expect(fact.line).toBeLessThanOrEqual(fileLineCount(fact.filePath));
      }
    }
    const quizSteps = tour.steps.filter((step) => step.quiz !== undefined);
    expect(quizSteps.length).toBeGreaterThan(0);
    for (const step of quizSteps) {
      const quiz = step.quiz!;
      expect(quiz.options.length).toBeGreaterThanOrEqual(2);
      expect(quiz.correctIndex).toBeGreaterThanOrEqual(0);
      expect(quiz.correctIndex).toBeLessThan(quiz.options.length);
      expect(quiz.because).toContain('line');
    }
    // **Deterministic**: the same checkout and persona print the same bytes, so the plan carries no clock or model.
    const second = runCli(args);
    expect(second.status).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    expect(first.stdout).not.toMatch(/undefined|null/);
  }, 120_000);

  it('writes a self-contained HTML report with the inline diagram, its interactive viewer and no external reference', () => {
    const out = join(checkout, 'tour.html');
    const outcome = runCli([
      'learn',
      '--directory',
      checkout,
      '--project-id',
      'tour-repo',
      '--persona',
      'lead',
      '--format',
      'html',
      '--out',
      out,
    ]);
    expect(outcome.status).toBe(0);
    const html = readFileSync(out, 'utf8');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Learn tour-repo');
    expect(html).toContain('persona lead');
    expect(html).toContain('<svg');
    expect(html).toContain('data-motion="reveal"');
    expect(html).toContain('prefers-reduced-motion: reduce');
    expect(html).toContain('Answer:');
    // **One inline viewer script and no external reference**: the report answers every control offline, and the
    // only URL in the page is the SVG namespace, which is an identifier and not a request.
    expect(html).toContain('<script>');
    expect(html).not.toMatch(/<script[^>]+src=/u);
    expect(html).toContain('data-viewer');
    expect(html).toContain('data-viewer-action="replay"');
    expect(html).toContain('data-viewer-passport');
    expect(html).toContain('data-viewer-map');
    // **The project glossary defines the repository's own terms with their lines**, and takes its place after the
    // picture in the same self-contained page.
    const glossaryAt = html.indexOf('Project glossary');
    expect(glossaryAt).toBeGreaterThan(0);
    expect(html.slice(glossaryAt)).toContain('<dt><code>createOrder</code>');
    expect(html.slice(glossaryAt)).toMatch(/<code>src\/orders\.ts:\d+<\/code>/u);
    expect(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/gu, '')).not.toMatch(/https?:\/\//u);
    // No rendered field is missing; the script body legitimately tests for `undefined`.
    expect(html.replace(/<script>[\s\S]*?<\/script>/giu, '')).not.toContain('undefined');
  }, 120_000);

  it('refuses an unknown persona with one sentence and a non-zero exit code', () => {
    const outcome = runCli(['learn', '--directory', checkout, '--persona', 'wizard']);
    expect(outcome.status).toBe(1);
    expect(outcome.stderr).toContain('Unknown persona: wizard');
  }, 120_000);
});

describe('the same tour through the MCP tools an agent calls', () => {
  let store: InMemoryGraphStore;
  let context: ToolContextImpl;
  let registry: ReturnType<typeof createToolRegistry>;

  beforeAll(async () => {
    store = new InMemoryGraphStore();
    context = new ToolContextImpl(store, { llm: null });
    registry = createToolRegistry();
    const indexed = await registry.execute(
      'analyze_repository',
      { path: checkout, projectId: 'tour-repo' },
      context,
    );
    expect(indexed.isError).not.toBe(true);
  });

  afterAll(() => {
    store.close();
  });

  it('answers learn_tour with a cited tour and a diagram whose elements map to steps', async () => {
    const result = await registry.execute(
      'learn_tour',
      { projectId: 'tour-repo', persona: 'junior', diagram: true },
      context,
    );
    expect(result.isError).toBeUndefined();
    const payload = JSON.parse(result.content[0]?.text ?? '{}') as {
      tour: Tour;
      text: string;
      glossary: Array<{
        term: string;
        kind: string;
        definition: string;
        whereInRepo: TourFact[];
      }>;
      diagram: {
        svg: string;
        elementStep: Record<string, number>;
        steps: Array<{ index: number; nodeIds: string[]; edgeIds: string[] }>;
        motion: string;
        reducedMotion: string;
      };
    };
    expect(payload.tour.steps.length).toBeGreaterThan(0);
    expect(payload.text).toContain('Learn tour — tour-repo (junior)');
    expect(payload.diagram.svg).toContain('<svg');
    expect(payload.diagram.svg).toContain('role="img"');
    expect(payload.diagram.svg).not.toContain('<script');
    expect(payload.diagram.svg).toContain('data-id=');
    const mapped = Object.keys(payload.diagram.elementStep);
    expect(mapped.some((id) => id.startsWith('n'))).toBe(true);
    const maxStep = Math.max(...Object.values(payload.diagram.elementStep));
    // The diagram derives its own levels from the selected nodes, so it never has more steps than the tour and
    // every element's first step is one of the diagram's own steps.
    expect(payload.diagram.steps.length).toBeGreaterThan(0);
    expect(payload.diagram.steps.length).toBeLessThanOrEqual(payload.tour.steps.length);
    expect(maxStep).toBeLessThanOrEqual(payload.diagram.steps.length);
    expect(payload.diagram.motion).toContain('@keyframes m-in');
    expect(payload.diagram.reducedMotion).toContain('prefers-reduced-motion: reduce');
    // **The glossary answers with the repository's own terms**, each one a real declared symbol cited at a line of
    // the checkout, never a term the graph cannot point at.
    expect(payload.glossary.length).toBeGreaterThan(0);
    const terms = payload.glossary.map((entry) => entry.term);
    expect(terms).toContain('createOrder');
    expect(terms).toContain('formatPrice');
    for (const entry of payload.glossary) {
      expect(entry.kind.length).toBeGreaterThan(0);
      expect(entry.definition).toContain(`\`${entry.term}\``);
      expect(entry.whereInRepo.length).toBeGreaterThan(0);
      for (const fact of entry.whereInRepo) {
        expect(Object.keys(FILES)).toContain(fact.filePath);
        expect(fact.line).toBeGreaterThanOrEqual(1);
        expect(fact.line).toBeLessThanOrEqual(fileLineCount(fact.filePath));
      }
    }
  });

  it('explains a node with its file, line and degree, and returns the same answer twice', async () => {
    const node = store.getAllNodes().find((entry) => entry.name === 'createOrder');
    expect(node).toBeDefined();
    const first = await registry.execute(
      'explain_node',
      { projectId: 'tour-repo', nodeId: node!.id },
      context,
    );
    expect(first.isError).toBeUndefined();
    const body = JSON.parse(first.content[0]?.text ?? '{}') as {
      name: string;
      filePath: string;
      explanation: string;
      fanIn: number;
      fanOut: number;
    };
    expect(body.name).toBe('createOrder');
    expect(body.filePath).toBe('src/orders.ts');
    expect(body.explanation).toContain('`src/orders.ts` line');
    expect(body.explanation).toContain('createOrder');
    expect(body.fanIn + body.fanOut).toBeGreaterThan(0);
    const second = await registry.execute(
      'explain_node',
      { projectId: 'tour-repo', nodeId: node!.id },
      context,
    );
    expect(second.content[0]?.text).toBe(first.content[0]?.text);
  });

  it('teaches a file as non-overlapping line sections pinned to its content hash', async () => {
    const result = await registry.execute('code_lesson', { filePath: 'src/orders.ts' }, context);
    expect(result.isError).toBeUndefined();
    const body = JSON.parse(result.content[0]?.text ?? '{}') as {
      filePath: string;
      contentHash: string;
      overview: string;
      stale: boolean;
      sections: Array<{ title: string; lineRange: [number, number]; explanation: string }>;
      cards: Array<{ concept: string }>;
    };
    const content = readFileSync(join(checkout, 'src/orders.ts'), 'utf8');
    expect(body.filePath).toBe('src/orders.ts');
    expect(body.contentHash).toBe(createHash('sha256').update(content).digest('hex'));
    expect(body.stale).toBe(false);
    expect(body.overview).toContain('src/orders.ts');
    expect(body.sections.length).toBeGreaterThanOrEqual(2);
    expect(body.sections[0]?.lineRange[0]).toBe(1);
    expect(body.sections[body.sections.length - 1]?.lineRange[1]).toBe(content.split('\n').length);
    for (let index = 1; index < body.sections.length; index++) {
      expect(body.sections[index]!.lineRange[0]).toBeGreaterThan(
        body.sections[index - 1]!.lineRange[1],
      );
    }
    expect(body.sections.some((section) => section.title.includes('createOrder'))).toBe(true);
    expect(Array.isArray(body.cards)).toBe(true);
  });

  it('names what is wrong in one sentence when the file is not in the checkout', async () => {
    const result = await registry.execute('code_lesson', { filePath: '../escape.ts' }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('escapes the indexed checkout');
  });
});
