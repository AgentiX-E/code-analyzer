// @code-analyzer/mcp — the teaching surface: a cited tour, a node explained, and a line-anchored lesson
//
// **Three tools for the reader who arrived without knowing the repository.** The query tools answer "where is X";
// these answer "what am I looking at, and why does it matter", from the same graph and with no model call. Every
// answer is a structure whose facts are file:line citations, because a teaching surface that cannot be checked is a
// paragraph somebody has to trust.
//
// **Nothing here invents a line.** The tour is planned from the graph, the explanation is the deterministic template
// over a fact pack, and the lesson is a content-hash-pinned set of line ranges built from the symbols the pipeline
// extracted. A model may later phrase a step through the verifier, but this surface never needs one to answer.

import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import {
  PERSONA_PLANS,
  buildFactPack,
  buildFileLesson,
  cardsFromFile,
  formatStep,
  motionPlan,
  motionStylesheet,
  planTour,
  projectGlossary,
  reducedMotionStylesheet,
  renderTemplate,
  relativizePath,
  resolveFileLesson,
  tourDiagram,
} from '@code-analyzer/intelligence';

import { ToolContextImpl } from './tool-context.js';

import type { McpToolDefinition, ToolResult } from './registry.js';
import type { InMemoryGraphStore } from '@code-analyzer/infra';
import type { LearnGraph, LearnGraphEdge, LearnGraphNode } from '@code-analyzer/intelligence';
import type { Persona } from '@code-analyzer/shared';

/** Schema of `learn_tour`. */
export const learnTourSchema = {
  type: 'object',
  properties: {
    projectId: {
      type: 'string',
      description: 'The indexed project to tour. Defaults to the first project in the store.',
    },
    persona: {
      type: 'string',
      enum: ['junior', 'lead', 'pm', 'agent'],
      description:
        'Reader persona; changes depth and step budget, never the facts (default: junior).',
    },
    steps: {
      type: 'number',
      description: 'Preferred step budget, clamped to the persona range and to 15.',
    },
    diagram: {
      type: 'boolean',
      description:
        'Include the tour diagram: the deterministic SVG end frame, the first step each element shows in, and the motion stylesheet.',
    },
  },
};

/** Schema of `explain_node`. */
export const explainNodeSchema = {
  type: 'object',
  properties: {
    projectId: {
      type: 'string',
      description: 'The indexed project the node belongs to. Defaults to the first project.',
    },
    nodeId: {
      type: 'number',
      description: 'Graph node id to explain. Give nodeId or name, not both.',
    },
    name: {
      type: 'string',
      description: 'Node name to explain when the id is not known; the lowest matching id is used.',
    },
  },
};

/** Schema of `code_lesson`. */
export const codeLessonSchema = {
  type: 'object',
  properties: {
    projectId: {
      type: 'string',
      description: 'The indexed project the file belongs to. Defaults to the first project.',
    },
    filePath: {
      type: 'string',
      description: 'Repository-relative path of the file to teach, as the graph records it.',
    },
    maxSections: {
      type: 'number',
      description: 'Maximum sections (default: 10, minimum: 2).',
    },
  },
  required: ['filePath'],
};

/** Read one project out of a store into the teaching view. */
export function learnGraphOf(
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

/** Resolve the project a call names, or the store's first project when it names none. */
function projectOf(store: InMemoryGraphStore, value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  return store.getProjectIds()[0] ?? null;
}

/** A `ToolResult` whose text is the JSON-encoded body. */
function jsonResult(body: unknown, metadata: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
    metadata,
  };
}

/** A `ToolResult` with one sentence and the error flag. */
function errorResult(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

/**
 * Plan a cited learning tour of one project. The tour is deterministic: the same graph and persona always produce
 * the same steps, with the same facts and the same quiz answer keys.
 */
export const learnTourTool: McpToolDefinition = {
  name: 'learn_tour',
  description:
    'Plan a cited learning tour of an indexed project for a reader persona: ordered steps over graph nodes, each with file:line facts and a deterministic quiz, plus the project glossary. No model call.',
  inputSchema: learnTourSchema,
  handler: async (args: Record<string, unknown>, storeOrContext?: unknown) => {
    const store = ToolContextImpl.getStore(storeOrContext);
    if (store === null) return errorResult('No graph store is available: index a repository first');
    const projectId = projectOf(store, args['projectId']);
    if (projectId === null)
      return errorResult('Nothing indexed: the store is empty, so there is no graph to tour');
    const personaValue = args['persona'];
    const persona = (typeof personaValue === 'string' ? personaValue : 'junior') as Persona;
    if (!(persona in PERSONA_PLANS)) {
      return errorResult(
        `Unknown persona: ${String(personaValue)}. One of: ${Object.keys(PERSONA_PLANS).join(', ')}`,
      );
    }
    const stepsValue = args['steps'];
    if (typeof stepsValue === 'number' && (!Number.isFinite(stepsValue) || stepsValue <= 0)) {
      return errorResult('steps must be a positive number');
    }
    const context = ToolContextImpl.isToolContext(storeOrContext) ? storeOrContext : null;
    const root = context?.projectRoot(projectId) ?? undefined;
    const graph = learnGraphOf(store, projectId, root);
    if (graph.nodes.length === 0) return errorResult(`No graph found for project "${projectId}"`);
    const tour = planTour(graph, {
      projectId,
      persona,
      ...(typeof stepsValue === 'number' ? { maxSteps: stepsValue } : {}),
    });
    const payload: Record<string, unknown> = {
      tour,
      glossary: projectGlossary(graph),
      text: [
        `Learn tour — ${tour.projectId} (${tour.persona}), ${tour.steps.length} steps, graph ${tour.graphVersion.slice(0, 12)}`,
        ...tour.steps.map((step) => `${formatStep(step)}\n    ${step.goal}`),
      ].join('\n'),
    };
    if (args['diagram'] === true) {
      const drawn = tourDiagram(tour, graph, { theme: 'paper' });
      if (drawn !== null) {
        payload['diagram'] = {
          svg: drawn.svg,
          elementStep: drawn.elementStep,
          steps: drawn.spec.steps.map((step) => ({
            index: step.index,
            title: step.title,
            nodeIds: step.nodeIds,
            edgeIds: step.edgeIds,
          })),
          motion: motionStylesheet(motionPlan(drawn.spec.motion, drawn.spec.steps.length)),
          reducedMotion: reducedMotionStylesheet(),
        };
      }
    }
    return jsonResult(payload, {
      projectId,
      persona,
      steps: tour.steps.length,
      graphVersion: tour.graphVersion,
    });
  },
};

/**
 * Explain one graph node in the deterministic template over its fact pack. The facts are the node's own file:line,
 * its inbound and outbound degree and the names it is connected to; the prose never names anything outside them.
 */
export const explainNodeTool: McpToolDefinition = {
  name: 'explain_node',
  description:
    'Explain one graph node deterministically from a fact pack: what it is, where it sits (file:line), how many edges reach it and which nodes it connects to. No model call.',
  inputSchema: explainNodeSchema,
  handler: async (args: Record<string, unknown>, storeOrContext?: unknown) => {
    const store = ToolContextImpl.getStore(storeOrContext);
    if (store === null) return errorResult('No graph store is available: index a repository first');
    const projectId = projectOf(store, args['projectId']);
    if (projectId === null)
      return errorResult('Nothing indexed: the store is empty, so there is no node to explain');
    const nodes = store.getAllNodes().filter((node) => node.projectId === projectId);
    const idValue = args['nodeId'];
    let target =
      typeof idValue === 'number' ? nodes.find((node) => node.id === idValue) : undefined;
    if (target === undefined && typeof args['name'] === 'string' && args['name'].length > 0) {
      const wanted = args['name'];
      const matches = nodes
        .filter((node) => node.name === wanted || node.qualifiedName === wanted)
        .sort((a, b) => a.id - b.id);
      target = matches[0];
    }
    if (target === undefined) {
      return errorResult(
        typeof idValue === 'number' || typeof args['name'] === 'string'
          ? 'No matching node in that project'
          : 'Give nodeId or name to explain',
      );
    }
    const edges = store.getAllEdges();
    const inbound = edges.filter((edge) => edge.targetId === target.id);
    const outbound = edges.filter((edge) => edge.sourceId === target.id);
    const neighborIds = new Set<number>([
      ...inbound.map((edge) => edge.sourceId),
      ...outbound.map((edge) => edge.targetId),
    ]);
    const neighbors = nodes
      .filter((node) => neighborIds.has(node.id))
      .map((node) => node.name)
      .sort();
    const context = ToolContextImpl.isToolContext(storeOrContext) ? storeOrContext : null;
    const root = context?.projectRoot(projectId) ?? null;
    const filePath = root === null ? target.filePath : relativizePath(root, target.filePath);
    const facts =
      filePath === null ? [] : [{ filePath, line: target.startLine ?? 1, symbol: target.name }];
    const pack = buildFactPack({
      subject: target.name,
      kind: target.label,
      filePath,
      facts,
      neighbors,
      fanIn: inbound.length,
      fanOut: outbound.length,
    });
    const explanation = renderTemplate(pack);
    return jsonResult(
      {
        nodeId: target.id,
        name: target.name,
        kind: target.label,
        filePath,
        line: target.startLine,
        fanIn: inbound.length,
        fanOut: outbound.length,
        neighbors,
        facts,
        explanation,
      },
      { nodeId: target.id, projectId, fanIn: inbound.length, fanOut: outbound.length },
    );
  },
};

/**
 * Teach one file as line-anchored sections pinned to its content hash, with the concept cards its language matches.
 * A lesson read against bytes that moved is reported stale and its sections are hidden.
 */
export const codeLessonTool: McpToolDefinition = {
  name: 'code_lesson',
  description:
    'Teach one indexed file as non-overlapping line-anchored sections pinned to the content hash, with concept cards matched in the file. A changed file is reported stale. No model call.',
  inputSchema: codeLessonSchema,
  handler: async (args: Record<string, unknown>, storeOrContext?: unknown) => {
    const store = ToolContextImpl.getStore(storeOrContext);
    if (store === null) return errorResult('No graph store is available: index a repository first');
    const projectId = projectOf(store, args['projectId']);
    if (projectId === null)
      return errorResult('Nothing indexed: the store is empty, so there is no file to teach');
    const filePath = args['filePath'];
    if (typeof filePath !== 'string' || filePath.length === 0) {
      return errorResult('filePath is required and must be a non-empty string');
    }
    const context = ToolContextImpl.isToolContext(storeOrContext) ? storeOrContext : null;
    const root = context?.projectRoot(projectId) ?? null;
    if (root === null) {
      return errorResult(
        `No checkout root recorded for project "${projectId}": code_lesson reads the file from the indexed directory`,
      );
    }
    const rootAbs = resolve(root);
    const abs = resolve(rootAbs, filePath);
    const rel = relative(rootAbs, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      return errorResult(`filePath escapes the indexed checkout: ${filePath}`);
    }
    let content: string;
    try {
      content = readFileSync(abs, 'utf8');
    } catch (error) {
      return errorResult(`Could not read ${filePath}: ${String(error)}`);
    }
    // **A caller names the file the way the repository does**, relative to its root; the graph may hold the absolute
    // path the analyser recorded, so both sides are compared after resolving against the same root.
    const displayPath = rel.split(sep).join('/');
    const fileNodes = store
      .getAllNodes()
      .filter(
        (node) =>
          node.projectId === projectId &&
          node.filePath !== null &&
          (node.filePath === filePath || resolve(rootAbs, node.filePath) === abs),
      );
    const symbols = fileNodes
      .filter((node) => node.startLine !== null)
      .map((node) => ({
        name: node.name,
        kind: node.label,
        startLine: node.startLine as number,
        endLine: node.endLine ?? (node.startLine as number),
      }));
    const maxSectionsValue = args['maxSections'];
    const lesson = buildFileLesson(
      { path: displayPath, content },
      symbols,
      typeof maxSectionsValue === 'number' ? { maxSections: maxSectionsValue } : undefined,
    );
    const resolved = resolveFileLesson(lesson, content);
    const language = fileNodes.find((node) => node.language !== null)?.language ?? '';
    const cards = cardsFromFile(language, { path: displayPath, content });
    return jsonResult(
      {
        filePath: lesson.filePath,
        contentHash: lesson.contentHash,
        overview: lesson.overview,
        stale: resolved.stale,
        note: resolved.note,
        sections: resolved.sections,
        cards,
      },
      { projectId, filePath, sections: resolved.sections.length, stale: resolved.stale },
    );
  },
};

/** The three teaching tools, in the order the catalog registers them. */
export const learnTools: readonly McpToolDefinition[] = [
  learnTourTool,
  explainNodeTool,
  codeLessonTool,
];

export default learnTools;
