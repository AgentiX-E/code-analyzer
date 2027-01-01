// @code-analyzer/intelligence — the deterministic tour planner
//
// **A tour is planned, not written.** The planner reads the graph the pipeline already produced and never reads the
// clock, the environment, the network or a model: the same graph and the same persona produce a byte-identical tour,
// which is what makes a tour testable and cacheable by `graphVersion`. The plan is the one recorded in
// `code-analyzer-docs/planning/2027-01-01-teach-and-draw-plan.md` §2.2: entry points first, then breadth-first along
// dependency edges, then hubs; every step carries at least one fact or it is dropped rather than weakened; a quiz
// every third step whose key is computed from the graph itself.

import { createHash } from 'node:crypto';

import type {
  FactRef,
  GraphEdge,
  GraphNode,
  KnowledgeGraph,
  LearnTour,
  NodeLabel,
  Persona,
  QuizItem,
  RelationshipType,
  TourStep,
} from '@code-analyzer/shared';

/** A node as the planner reads it: the minimum a graph node must expose. */
export interface LearnGraphNode {
  readonly id: number;
  readonly label: NodeLabel;
  readonly name: string;
  readonly qualifiedName: string;
  readonly filePath: string | null;
  readonly startLine: number | null;
  readonly language: string | null;
}

/** An edge as the planner reads it: endpoints, type and — when the pipeline recorded one — the line. */
export interface LearnGraphEdge {
  readonly sourceId: number;
  readonly targetId: number;
  readonly type: RelationshipType;
  readonly lineNumber: number | null;
}

/** A graph reduced to what teaching needs, so a test can pass six nodes without a store. */
export interface LearnGraph {
  readonly nodes: readonly LearnGraphNode[];
  readonly edges: readonly LearnGraphEdge[];
}

/** Read a knowledge graph into the teaching view, optionally narrowed to one project. */
export function learnGraphFromKnowledgeGraph(
  graph: KnowledgeGraph,
  projectId?: string,
): LearnGraph {
  const nodes: LearnGraphNode[] = [];
  for (const node of graph.nodes.values()) {
    if (projectId !== undefined && node.projectId !== projectId) continue;
    nodes.push(learnNode(node));
  }
  const ids = new Set(nodes.map((node) => node.id));
  const edges: LearnGraphEdge[] = [];
  for (const edge of graph.edges.values()) {
    if (ids.has(edge.sourceId) && ids.has(edge.targetId)) edges.push(learnEdge(edge));
  }
  return { nodes, edges };
}

function learnNode(node: GraphNode): LearnGraphNode {
  return {
    id: node.id,
    label: node.label,
    name: node.name,
    qualifiedName: node.qualifiedName,
    filePath: node.filePath,
    startLine: node.startLine,
    language: node.language,
  };
}

function learnEdge(edge: GraphEdge): LearnGraphEdge {
  const line = edge.properties.lineNumber;
  return {
    sourceId: edge.sourceId,
    targetId: edge.targetId,
    type: edge.type,
    lineNumber: typeof line === 'number' ? line : null,
  };
}

/** The labels a tour may teach. A folder or a project is not a lesson. */
export const TEACHING_LABELS: readonly NodeLabel[] = [
  'File',
  'Module',
  'Class',
  'Interface',
  'Function',
  'Method',
  'Route',
  'Process',
  'Community',
  'Event',
  'DataSource',
  'Config',
  'Component',
  'Trait',
  'Struct',
  'Enum',
];

/**
 * The relationships a reader follows. **Containment is not teaching**: `CONTAINS`, `DEFINES` and `MEMBER_OF` describe
 * how a file is built, not how one idea leads to the next, and following them would make every tour spend its steps
 * inside one folder.
 */
export const TRAVERSAL_RELATIONS: readonly RelationshipType[] = [
  'CALLS',
  'IMPORTS',
  'EXTENDS',
  'IMPLEMENTS',
  'USES_TYPE',
  'HANDLES_ROUTE',
  'HANDLES',
  'HANDLES_TOOL',
  'STEP_IN_PROCESS',
  'EMITS',
  'LISTENS_ON',
  'EXPOSES',
  'DATA_FLOWS',
];

interface PersonaPlan {
  readonly minSteps: number;
  readonly maxSteps: number;
  readonly labels: readonly NodeLabel[];
  readonly seconds: number;
}

/** Per-persona depth, filters and step budget, in the open so a test can read the same table the planner reads. */
export const PERSONA_PLANS: Readonly<Record<Persona, PersonaPlan>> = {
  junior: {
    minSteps: 8,
    maxSteps: 12,
    labels: ['File', 'Function', 'Method', 'Class', 'Interface', 'Route', 'Config'],
    seconds: 50,
  },
  lead: {
    minSteps: 6,
    maxSteps: 9,
    labels: ['Module', 'Class', 'Interface', 'File', 'Route', 'Community', 'Config'],
    seconds: 55,
  },
  pm: {
    minSteps: 5,
    maxSteps: 7,
    labels: ['File', 'Module', 'Route', 'Process', 'Event', 'Config', 'DataSource'],
    seconds: 45,
  },
  agent: {
    minSteps: 5,
    maxSteps: 8,
    labels: ['File', 'Module', 'Function', 'Method', 'Class', 'Interface', 'Route'],
    seconds: 45,
  },
};

const ENTRY_FILE_PATTERN =
  /(^|\/)(index|main|app|server|entry|bootstrap)\.[a-z]+$|(^|\/)(Application|Main)\.(java|kt|scala)$|(^|\/)(__main__|main)\.py$/i;

const ROOT_DEPTH_BONUS = 10;
const NEAR_ROOT_DEPTH_BONUS = 5;

const LABEL_GOALS: Partial<Record<NodeLabel, string>> = {
  File: 'Read this file to see how it is organised and what it exposes.',
  Module: 'See what this module owns and which other modules talk to it.',
  Class: 'Read this class to learn the state it owns and the behaviour it offers.',
  Interface: 'Read this contract to see what implementers must provide.',
  Function: 'Follow this function to learn what it reads and what it calls.',
  Method: 'Follow this method to learn what it reads and what it calls.',
  Route: 'Start from this route to see what a user request runs first.',
  Process: 'Follow this process to see the order in which steps run.',
  Community: 'See which files form this group and how the group relates to the rest.',
  Event: 'See who emits this event and who listens for it.',
  DataSource: 'See where data is stored and which code writes to it.',
  Config: 'See what this configuration controls and which code reads it.',
  Component: 'See what this component renders and which data it takes.',
  Trait: 'Read this trait to see the behaviour a type can opt into.',
  Struct: 'Read this structure to learn the data it groups.',
};

function fileDepth(filePath: string): number {
  return filePath.split('/').length - 1;
}

function isEntryFile(filePath: string): boolean {
  return ENTRY_FILE_PATTERN.test(filePath);
}

/** A stable content hash of the graph, so a tour names the exact graph it was planned from. */
export function graphVersion(graph: LearnGraph): string {
  const nodeLines = graph.nodes
    .map(
      (node) =>
        `n:${node.id}|${node.label}|${node.qualifiedName}|${node.filePath ?? ''}|${node.startLine ?? ''}`,
    )
    .sort();
  const edgeLines = graph.edges
    .map((edge) => `e:${edge.sourceId}>${edge.targetId}:${edge.type}`)
    .sort();
  return createHash('sha256')
    .update([...nodeLines, ...edgeLines].join('\n'))
    .digest('hex');
}

interface Degree {
  readonly fanIn: number;
  readonly fanOut: number;
}

function degreesOf(graph: LearnGraph): Map<number, Degree> {
  const fanIn = new Map<number, number>();
  const fanOut = new Map<number, number>();
  for (const edge of graph.edges) {
    if (!TRAVERSAL_RELATIONS.includes(edge.type)) continue;
    fanOut.set(edge.sourceId, (fanOut.get(edge.sourceId) ?? 0) + 1);
    fanIn.set(edge.targetId, (fanIn.get(edge.targetId) ?? 0) + 1);
  }
  const degrees = new Map<number, Degree>();
  for (const node of graph.nodes) {
    degrees.set(node.id, { fanIn: fanIn.get(node.id) ?? 0, fanOut: fanOut.get(node.id) ?? 0 });
  }
  return degrees;
}

function entryScore(node: LearnGraphNode, degree: Degree): number {
  const filePath = node.filePath as string;
  const depth = fileDepth(filePath);
  const depthBonus = depth === 0 ? ROOT_DEPTH_BONUS : depth === 1 ? NEAR_ROOT_DEPTH_BONUS : 0;
  return (isEntryFile(filePath) ? 100 : 0) + depthBonus + degree.fanOut * 2 - degree.fanIn;
}

function byId(a: LearnGraphNode, b: LearnGraphNode): number {
  return a.id - b.id;
}

/**
 * Order the node pool: the best entry first, then a breadth-first walk along traversal edges, then the best entry
 * of whatever is still unvisited, then hubs by total degree. Ties always fall back to the node id, so the order is
 * total and the tour is deterministic.
 */
function orderNodes(
  pool: readonly LearnGraphNode[],
  edges: readonly LearnGraphEdge[],
  degrees: ReadonlyMap<number, Degree>,
): LearnGraphNode[] {
  const byIdMap = new Map(pool.map((node) => [node.id, node]));
  const out = new Map<number, number[]>();
  for (const edge of edges) {
    if (!TRAVERSAL_RELATIONS.includes(edge.type)) continue;
    if (!byIdMap.has(edge.sourceId) || !byIdMap.has(edge.targetId)) continue;
    const list = out.get(edge.sourceId) ?? [];
    list.push(edge.targetId);
    out.set(edge.sourceId, list);
  }
  const ranked = [...pool].sort((a, b) => {
    const diff =
      entryScore(b, degrees.get(b.id) as Degree) - entryScore(a, degrees.get(a.id) as Degree);
    return diff !== 0 ? diff : byId(a, b);
  });
  const visited = new Set<number>();
  const ordered: LearnGraphNode[] = [];
  for (const seed of ranked) {
    if (visited.has(seed.id)) continue;
    const queue: LearnGraphNode[] = [seed];
    visited.add(seed.id);
    while (queue.length > 0) {
      const current = queue.shift() as LearnGraphNode;
      ordered.push(current);
      const next = [...(out.get(current.id) ?? [])]
        .map((id) => byIdMap.get(id) as LearnGraphNode)
        .sort((a, b) => {
          const da = degrees.get(a.id) as Degree;
          const db = degrees.get(b.id) as Degree;
          const diff = db.fanIn + db.fanOut - (da.fanIn + da.fanOut);
          return diff !== 0 ? diff : byId(a, b);
        });
      for (const target of next) {
        if (visited.has(target.id)) continue;
        visited.add(target.id);
        queue.push(target);
      }
    }
  }
  return ordered;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function nodeFacts(
  node: LearnGraphNode,
  edges: readonly LearnGraphEdge[],
  byIdMap: ReadonlyMap<number, LearnGraphNode>,
): FactRef[] {
  const facts: FactRef[] = [
    { filePath: node.filePath as string, line: node.startLine ?? 1, symbol: node.name },
  ];
  for (const edge of edges) {
    if (edge.sourceId !== node.id || edge.lineNumber === null) continue;
    if (!TRAVERSAL_RELATIONS.includes(edge.type)) continue;
    const target = byIdMap.get(edge.targetId);
    if (target === undefined || target.filePath === null) continue;
    facts.push({ filePath: target.filePath, line: edge.lineNumber, symbol: target.name });
  }
  const seen = new Set<string>();
  const unique: FactRef[] = [];
  for (const fact of facts) {
    const key = `${fact.filePath}:${fact.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(fact);
  }
  return unique;
}

function buildQuiz(
  step: number,
  node: LearnGraphNode,
  filePath: string,
  pool: readonly LearnGraphNode[],
): QuizItem | undefined {
  const distractors: string[] = [];
  for (const other of [...pool].sort(byId)) {
    const otherPath = other.filePath as string;
    if (otherPath === filePath) continue;
    if (distractors.includes(otherPath)) continue;
    distractors.push(otherPath);
    if (distractors.length === 3) break;
  }
  if (distractors.length === 0) return undefined;
  const options = [...distractors];
  const correctIndex = step % (options.length + 1);
  options.splice(correctIndex, 0, filePath);
  return {
    question: `Which file contains \`${node.name}\`?`,
    options,
    correctIndex,
    because: `\`${node.name}\` starts at line ${node.startLine ?? 1} of ${filePath}.`,
  };
}

function buildStep(
  order: number,
  node: LearnGraphNode,
  pool: readonly LearnGraphNode[],
  edges: readonly LearnGraphEdge[],
  byIdMap: ReadonlyMap<number, LearnGraphNode>,
  degrees: ReadonlyMap<number, Degree>,
  persona: Persona,
): TourStep {
  const facts = nodeFacts(node, edges, byIdMap);
  const degree = degrees.get(node.id) as Degree;
  const neighbors = edges
    .filter((edge) => edge.sourceId === node.id && TRAVERSAL_RELATIONS.includes(edge.type))
    .map((edge) => byIdMap.get(edge.targetId))
    .filter((target): target is LearnGraphNode => target !== undefined)
    .sort((a, b) => {
      const da = degrees.get(a.id) as Degree;
      const db = degrees.get(b.id) as Degree;
      const diff = db.fanIn - da.fanIn;
      return diff !== 0 ? diff : byId(a, b);
    });
  const nodeIds = [node.id];
  for (const neighbor of neighbors) {
    if (nodeIds.length >= 4) break;
    if (nodeIds.includes(neighbor.id)) continue;
    nodeIds.push(neighbor.id);
  }
  const filePath = node.filePath as string;
  const entry = isEntryFile(filePath);
  const whyParts: string[] = [];
  if (entry) whyParts.push('entry point');
  whyParts.push(`fan-in ${degree.fanIn}`, `fan-out ${degree.fanOut}`);
  const plan = PERSONA_PLANS[persona];
  const quiz = order % 3 === 0 ? buildQuiz(order, node, filePath, pool) : undefined;
  const estimateSeconds = Math.min(90, Math.max(30, plan.seconds + (quiz === undefined ? 0 : 10)));
  const goal = LABEL_GOALS[node.label] ?? 'Read this element to see where it sits in the project.';
  return {
    order,
    title: truncate(`${node.label}: ${node.name}`, 48),
    goal,
    nodeIds,
    facts: facts.slice(0, 4),
    whyHere: whyParts.join(', '),
    ...(quiz === undefined ? {} : { quiz }),
    estimateSeconds,
  };
}

/** Options for the planner. Only the persona is required; the step budget is clamped to 5..15. */
export interface PlanTourOptions {
  readonly projectId: string;
  readonly persona: Persona;
  readonly maxSteps?: number;
}

/**
 * Plan a tour. **Every branch is deterministic**: the pool is sorted before use, every tie falls back to the node
 * id, the step count is clamped to the persona's budget and to 15, and a step without a citation is dropped.
 */
export function planTour(graph: LearnGraph, options: PlanTourOptions): LearnTour {
  const plan = PERSONA_PLANS[options.persona];
  const degrees = degreesOf(graph);
  const citable = graph.nodes.filter(
    (node) =>
      node.filePath !== null &&
      TEACHING_LABELS.includes(node.label) &&
      plan.labels.includes(node.label),
  );
  // **A persona filter that empties the pool falls back to every teaching node**, because a repository with no
  // modules is still a repository a reader must be able to tour.
  const pool =
    citable.length > 0
      ? citable
      : graph.nodes.filter(
          (node) => node.filePath !== null && TEACHING_LABELS.includes(node.label),
        );
  const ordered = orderNodes(pool, graph.edges, degrees);
  const maxSteps = Math.min(15, Math.max(plan.minSteps, options.maxSteps ?? plan.maxSteps));
  const version = graphVersion(graph);
  const byIdMap = new Map(pool.map((entry) => [entry.id, entry]));
  const steps: TourStep[] = [];
  for (const node of ordered) {
    if (steps.length >= maxSteps) break;
    steps.push(
      buildStep(steps.length + 1, node, pool, graph.edges, byIdMap, degrees, options.persona),
    );
  }
  return {
    id: `tour:${options.projectId}:${options.persona}:${version.slice(0, 12)}`,
    projectId: options.projectId,
    persona: options.persona,
    graphVersion: version,
    steps,
  };
}

/** One-line description of a step, used by CLI text output and the MCP tool. */
export function formatStep(step: TourStep): string {
  const cite = step.facts.map((fact) => `${fact.filePath}:${fact.line}`).join(', ');
  return `${step.order}. ${step.title} — ${step.whyHere} [${cite}]`;
}
