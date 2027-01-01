// @code-analyzer/cli — `learn`: a cited learning tour of a checkout, planned from the graph with no model call
//
// **The tour is the product surface for "teach".** It reads the same graph the analyser produced, runs the
// deterministic planner from `@code-analyzer/intelligence`, and prints text, JSON or a self-contained HTML report that
// carries the steps, the citations, the quiz answers and — when the graph allows — a rendered diagram of the path.
// Nothing here calls a model, so a cold run costs nothing and the same checkout always produces the same tour.

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  PERSONA_PLANS,
  THEMES,
  escapeXml,
  formatStep,
  motionPlan,
  motionStylesheet,
  planTour,
  projectGlossary,
  reducedMotionStylesheet,
  relativizePath,
  renderDiagramViewer,
  tourDiagram,
  VIEWER_KEY_HELP,
  type DiagramSpec,
  type GlossaryEntry,
  type LearnGraph,
  type LearnGraphEdge,
  type LearnGraphNode,
} from '@code-analyzer/intelligence';

import { indexCheckout } from './search.js';

import type { LearnTour, Persona } from '@code-analyzer/shared';

/** Options of the `learn` command. */
export interface LearnOptions {
  /** Checkout to index and tour. Required when no store is handed in. */
  readonly directory?: string;
  /** Name the indexed checkout something other than its path. */
  readonly projectId?: string;
  /** Reader persona; defaults to `junior`. */
  readonly persona?: Persona;
  /** Preferred step budget, clamped to the persona's range and to 15. */
  readonly steps?: number;
  /** Output shape. */
  readonly format?: 'text' | 'json' | 'html';
}

/** The command's result. On failure `error` is one sentence and `output` is empty. */
export interface LearnOutput {
  readonly success: boolean;
  readonly tour?: LearnTour;
  readonly output: string;
  readonly error?: string;
}

/**
 * Read one project out of a graph store into the teaching view. Nodes of other projects and edges that do not join
 * two selected nodes are dropped, because a tour must not cite a node it cannot show.
 */
export function learnGraphFromStore(
  store: InMemoryGraphStore,
  projectId: string,
  root?: string,
): LearnGraph {
  const nodes: LearnGraphNode[] = [];
  for (const node of store.getAllNodes()) {
    if (node.projectId !== projectId) continue;
    nodes.push({
      id: node.id,
      label: node.label,
      name: node.name,
      qualifiedName: node.qualifiedName,
      filePath: root === undefined ? node.filePath : relativizePath(root, node.filePath),
      startLine: node.startLine,
      language: node.language,
    });
  }
  const ids = new Set(nodes.map((node) => node.id));
  const edges: LearnGraphEdge[] = [];
  for (const edge of store.getAllEdges()) {
    if (!ids.has(edge.sourceId) || !ids.has(edge.targetId)) continue;
    const line = edge.properties.lineNumber;
    edges.push({
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      type: edge.type,
      lineNumber: typeof line === 'number' ? line : null,
    });
  }
  return { nodes, edges };
}

const REPORT_CSS = [
  'body{margin:0;padding:40px 24px;background:var(--paper);color:var(--ink);font:16px/1.55 system-ui,sans-serif}',
  'main{max-width:900px;margin:0 auto}',
  'h1{font-size:28px;margin:0 0 4px}',
  '.meta{color:var(--muted);margin:0 0 28px}',
  '.step{border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:0 0 14px;background:var(--surface)}',
  '.step h2{font-size:18px;margin:0 0 6px}',
  '.goal{margin:0 0 4px}',
  '.why{color:var(--muted);margin:0 0 10px}',
  '.facts{margin:0;padding-left:18px;color:var(--link)}',
  '.facts code{font-size:13px}',
  '.quiz{margin-top:10px}',
  '.answer{color:var(--accent);margin:6px 0 0}',
  'figure{margin:28px 0 0;border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--surface)}',
  'figure svg{width:100%;height:auto;display:block}',
  'figcaption{color:var(--muted);font-size:13px;margin-top:10px}',
  '.diagram-section{margin-top:28px}',
  '.keyhelp{color:var(--muted);font-size:13px;margin:0 0 8px}',
  '.glossary{margin-top:32px;border-top:1px solid var(--line);padding-top:18px}',
  '.glossary h2{font-size:18px;margin:0 0 10px}',
  '.glossary dt{font-weight:600}',
  '.glossary .kind{color:var(--muted);font-weight:400;font-size:13px;margin-left:6px}',
  '.glossary dd{margin:2px 0 12px}',
  '.glossary code{font-size:13px;color:var(--link)}',
].join('\n');

/** Render the project glossary section, or nothing when the graph has no teachable term with an occurrence. */
export function renderGlossarySection(entries: readonly GlossaryEntry[]): string {
  if (entries.length === 0) return '';
  const items = entries
    .map((entry) => {
      const where = entry.whereInRepo
        .map((fact) => `<code>${escapeXml(`${fact.filePath}:${fact.line}`)}</code>`)
        .join(' ');
      return `<div class="glossary-entry"><dt><code>${escapeXml(entry.term)}</code><span class="kind">${escapeXml(entry.kind)}</span></dt><dd>${escapeXml(entry.definition)} ${where}</dd></div>`;
    })
    .join('\n');
  return `<section class="glossary" aria-label="Project glossary"><h2>Project glossary</h2><dl>${items}</dl></section>`;
}

/** Render a tour as a self-contained HTML report: inline styles, inline viewer script, no external request. */
export function renderLearnHtml(tour: LearnTour, graph: LearnGraph): string {
  const diagram = tourDiagram(tour, graph, { theme: 'paper' });
  let figure = '';
  let viewerCss = '';
  let viewerJs = '';
  if (diagram !== null) {
    const spec: DiagramSpec = diagram.spec;
    const viewer = renderDiagramViewer(spec, diagram.layout, {
      elementStep: diagram.elementStep,
      theme: 'paper',
      caption: `${spec.nodes.length} nodes and ${spec.edges.length} edges along the tour`,
    });
    viewerCss = viewer.css;
    viewerJs = `<script>${viewer.script}</script>`;
    figure = `<section class="diagram-section"><p class="keyhelp">${escapeXml(VIEWER_KEY_HELP)}</p>${viewer.html}</section>`;
  } else {
    figure = '';
  }
  const motionCss = motionStylesheet(motionPlan('reveal', Math.max(1, tour.steps.length)));
  const tokens = THEMES.paper;
  const glossary = renderGlossarySection(projectGlossary(graph));
  const steps = tour.steps
    .map((step) => {
      const facts = step.facts
        .map((fact) => `<li><code>${escapeXml(`${fact.filePath}:${fact.line}`)}</code></li>`)
        .join('');
      let quiz = '';
      if (step.quiz !== undefined) {
        const options = step.quiz.options.map((option) => `<li>${escapeXml(option)}</li>`).join('');
        const answer = step.quiz.options[step.quiz.correctIndex] as string;
        quiz = `<details class="quiz" data-step="${step.order}"><summary>${escapeXml(step.quiz.question)}</summary><ol>${options}</ol><p class="answer">Answer: ${escapeXml(answer)} — ${escapeXml(step.quiz.because)}</p></details>`;
      } else {
        quiz = '';
      }
      return `<article class="step" data-step="${step.order}"><h2>${step.order}. ${escapeXml(step.title)}</h2><p class="goal">${escapeXml(step.goal)}</p><p class="why">${escapeXml(step.whyHere)}</p><ul class="facts">${facts}</ul>${quiz}</article>`;
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Learn ${escapeXml(tour.projectId)} — ${escapeXml(tour.persona)} tour</title>
<style>:root{--paper:${tokens.paper};--surface:${tokens.surface};--ink:${tokens.ink};--muted:${tokens.muted};--line:${tokens.line};--accent:${tokens.accent};--link:${tokens.link}}
${REPORT_CSS}
${viewerCss}
${motionCss}
${reducedMotionStylesheet()}</style>
</head>
<body data-motion="reveal">
<main>
<h1>Learn ${escapeXml(tour.projectId)}</h1>
<p class="meta">${tour.steps.length} steps · persona ${escapeXml(tour.persona)} · graph ${escapeXml(tour.graphVersion.slice(0, 12))}</p>
${steps}
${figure}
${glossary}
</main>
${viewerJs}
</body>
</html>
`;
}

/** Render a tour as plain text, one line per step with its citations. */
export function formatLearnText(tour: LearnTour): string {
  const header = `Learn tour — ${tour.projectId} (${tour.persona}), ${tour.steps.length} steps, graph ${tour.graphVersion.slice(0, 12)}`;
  const lines = tour.steps.map((step) => {
    const quiz = step.quiz === undefined ? '' : `\n    quiz: ${step.quiz.question}`;
    return `${formatStep(step)}\n    ${step.goal}${quiz}`;
  });
  return [header, ...lines].join('\n');
}

/**
 * Plan a tour for a checkout, or for a store the caller already built. Returns one sentence on every failure rather
 * than an empty tour: "nothing indexed" and "no checkout named" are different problems.
 */
export async function learnRepository(
  options: LearnOptions,
  store?: InMemoryGraphStore,
): Promise<LearnOutput> {
  try {
    const persona = options.persona ?? 'junior';
    if (!(persona in PERSONA_PLANS)) {
      return {
        success: false,
        output: '',
        error: `Unknown persona: ${persona}. One of: ${Object.keys(PERSONA_PLANS).join(', ')}`,
      };
    }
    if (options.steps !== undefined && (!Number.isFinite(options.steps) || options.steps <= 0)) {
      return { success: false, output: '', error: 'steps must be a positive number' };
    }
    const graphStore = store ?? new InMemoryGraphStore();
    if (store === undefined) {
      if (options.directory === undefined) {
        return {
          success: false,
          output: '',
          error: 'No checkout named: pass --directory with the repository to tour',
        };
      }
      await indexCheckout(graphStore, options.directory, options.projectId);
    }
    if (graphStore.getProjectIds().length === 0) {
      return {
        success: false,
        output: '',
        error: 'Nothing indexed: the store is empty, so there is no graph to tour',
      };
    }
    const projectId = options.projectId ?? graphStore.getProjectIds()[0]!;
    const root =
      store === undefined && options.directory !== undefined
        ? resolve(options.directory)
        : undefined;
    const graph = learnGraphFromStore(graphStore, projectId, root);
    const tour = planTour(graph, {
      projectId,
      persona,
      ...(options.steps === undefined ? {} : { maxSteps: options.steps }),
    });
    const format = options.format ?? 'text';
    const output =
      format === 'json'
        ? JSON.stringify(tour, null, 2)
        : format === 'html'
          ? renderLearnHtml(tour, graph)
          : formatLearnText(tour);
    return { success: true, tour, output };
  } catch (error) {
    return {
      success: false,
      output: '',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Write a rendered report to a path. Exported so the command's file branch is testable without spawning a process. */
export function writeLearnReport(path: string, output: string): void {
  writeFileSync(path, output, 'utf8');
}
