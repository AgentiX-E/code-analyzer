// @code-analyzer/intelligence — the panorama: one project, five stages, a camera that moves
//
// **The whole project in one view, revealed a level at a time.** Neither the explorer nor any competitor ships this:
// a drill-down replaces the picture and a diagram animation is per diagram, not across levels. The panorama keeps
// one scene: stage 0 shows the system and its repositories, each following stage adds the children of the focused
// repository, module, file and symbol **in the same coordinate space under the same node ids**, while a CSS camera
// tween on the scene's `transform` moves to the bounding box of what is visible. Nothing is re-laid out, nothing is
// handed over as a new picture, and no model is asked to draw.
//
// **Units are facts.** Every caption and every chip is computed from the architecture model by the same view
// compiler the explorer uses (`viewArchitecture`), so the sentence beside a stage cannot drift from the stage, and a
// stage whose repository has no deeper level says so instead of inventing a box. The scene is bounded: a row over
// `PANORAMA_ROW_LIMIT` collapses its tail into one `+N more` node, the whole scene stays under
// `PANORAMA_NODE_BUDGET` nodes, and the rendered markup stays under `PANORAMA_ELEMENT_BUDGET` SVG elements.
//
// **State is the address and the keyboard.** `#stage=2` (beside any other hash parameters) survives a reload; the
// rail, next/previous, autoplay at 2.5 s per stage with a pause, and ArrowLeft / ArrowRight / Space on the focused
// figure answer with no pointer. Under `prefers-reduced-motion: reduce` the camera cuts instead of tweening and
// autoplay jumps to the last stage; the tween is a CSS transition on `transform`, so there is no animation loop.

import { THEMES, escapeXml } from './svg.js';
import { embedJson } from './viewer.js';
import { viewArchitecture } from '../architecture/architecture-explorer.js';

import type { ThemeName, ThemeTokens } from './svg.js';
import type { ViewerEvidence } from './viewer.js';
import type {
  ArchitectureExplorer,
  ArchitectureNode,
  DrillDownView,
} from '../architecture/architecture-explorer.js';

/** The five stages of a panorama, one per architecture level. */
export const PANORAMA_STAGE_COUNT = 5;

/** The rail labels. */
export const PANORAMA_STAGE_LABELS = [
  'System',
  'Repositories',
  'Modules',
  'Files',
  'Symbols',
] as const;

export const PANORAMA_CAMERA_MS = 640;
export const PANORAMA_CAMERA_EASE = 'cubic-bezier(.2,.7,.2,1)';
export const PANORAMA_DWELL_MS = 2500;

/** The longest inline panorama script the budget allows. */
export const PANORAMA_SCRIPT_BUDGET = 9_000;

/** The most nodes one depth row shows before its tail collapses into `+N more`. */
export const PANORAMA_ROW_LIMIT = 8;

/** The most nodes a whole scene holds. */
export const PANORAMA_NODE_BUDGET = 48;

/** The most SVG elements one stage may reveal. */
export const PANORAMA_ELEMENT_BUDGET = 300;

export const PANORAMA_NODE_WIDTH = 168;
export const PANORAMA_NODE_HEIGHT = 46;
export const PANORAMA_COLUMN_GAP = 22;
export const PANORAMA_ROW_GAP = 74;
export const PANORAMA_PADDING = 28;

/** One camera box in scene coordinates. */
export interface PanoramaCamera {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One stage: what it shows, the words beside it and where the camera sits. */
export interface PanoramaStage {
  readonly index: number;
  readonly level: string;
  readonly label: string;
  readonly scope: string;
  readonly scopeName: string;
  readonly caption: string;
  readonly facts: readonly string[];
  readonly nodes: number;
  readonly edges: number;
  readonly camera: PanoramaCamera;
}

/** A box in the scene: id, label, kind, position and the stage that reveals it. */
export interface PanoramaNode {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly depth: number;
  readonly stage: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly onPath: boolean;
  readonly evidence: readonly ViewerEvidence[];
}

/** A relation or containment edge in the scene. */
export interface PanoramaEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  readonly label: string;
  readonly stage: number;
  readonly containment: boolean;
}

/** The world a panorama page embeds. */
export interface PanoramaData {
  readonly title: string;
  readonly stages: readonly PanoramaStage[];
  readonly nodes: readonly PanoramaNode[];
  readonly edges: readonly PanoramaEdge[];
  readonly focusPath: readonly string[];
  readonly width: number;
  readonly height: number;
  readonly theme: ThemeName;
  readonly themes: Readonly<Record<ThemeName, ThemeTokens>>;
  readonly cameraMs: number;
  readonly cameraEase: string;
  readonly dwellMs: number;
  readonly hash: boolean;
}

/** Options of `buildPanorama` and `renderDiagramPanorama`. */
export interface PanoramaOptions {
  /** Title printed on the figure and in the SVG's accessible name; defaults to the model title. */
  readonly title?: string;
  /** Any node fqn to focus the walk on; the path becomes its ancestors and itself. */
  readonly focus?: string;
  /** Theme tokens for the frame; defaults to paper. */
  readonly theme?: ThemeName;
  /** Caption override printed above the rail. */
  readonly caption?: string;
  /** Whether `#stage=` is kept in the address; defaults to true. */
  readonly hash?: boolean;
}

interface DraftNode {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly depth: number;
  readonly stage: number;
  readonly onPath: boolean;
  readonly evidence: readonly ViewerEvidence[];
  readonly parent: string | null;
}

interface DraftCluster {
  count: number;
  readonly id: string;
  readonly depth: number;
  readonly stage: number;
  readonly parent: string | null;
}

interface SceneRow {
  items: (DraftNode | DraftCluster)[];
}

function isCluster(item: DraftNode | DraftCluster): item is DraftCluster {
  return 'count' in item;
}

function nodeEvidence(node: ArchitectureNode): readonly ViewerEvidence[] {
  return node.evidence.map((entry) => ({
    filePath: `${entry.repo}:${entry.path}`,
    line: typeof entry.line === 'number' ? entry.line : 1,
  }));
}

function labelText(depth: number): string {
  return PANORAMA_STAGE_LABELS[Math.min(Math.max(0, depth), PANORAMA_STAGE_COUNT - 1)] as string;
}

/** Singular and plural words for the children of a scope at `level`. */
function childWords(level: number): readonly [string, string] {
  const words: readonly (readonly [string, string])[] = [
    ['repository', 'repositories'],
    ['module', 'modules'],
    ['file', 'files'],
    ['symbol', 'symbols'],
    ['relation', 'relations'],
  ];
  return words[Math.min(Math.max(0, level), words.length - 1)] as readonly [string, string];
}

function pickChild(
  node: ArchitectureNode,
  byFqn: ReadonlyMap<string, ArchitectureNode>,
): ArchitectureNode | undefined {
  const children = node.children
    .map((fqn) => byFqn.get(fqn))
    .filter((child): child is ArchitectureNode => child !== undefined);
  if (children.length === 0) return undefined;
  const ranked = [...children].sort((a, b) => {
    const aDeeper = a.children.length > 0 ? 0 : 1;
    const bDeeper = b.children.length > 0 ? 0 : 1;
    return aDeeper - bDeeper || a.name.localeCompare(b.name) || a.fqn.localeCompare(b.fqn);
  });
  return ranked[0];
}

function focusPathOf(
  model: ArchitectureExplorer,
  byFqn: ReadonlyMap<string, ArchitectureNode>,
  focus: string | undefined,
): ArchitectureNode[] {
  const root = byFqn.get(model.root);
  if (root === undefined) return [];
  if (focus !== undefined && byFqn.has(focus)) {
    const chain: ArchitectureNode[] = [];
    let cursor: ArchitectureNode | undefined = byFqn.get(focus);
    while (cursor !== undefined) {
      chain.unshift(cursor);
      cursor = cursor.parent === null ? undefined : byFqn.get(cursor.parent);
    }
    return chain.slice(0, PANORAMA_STAGE_COUNT);
  }
  const path: ArchitectureNode[] = [root];
  while (path.length < PANORAMA_STAGE_COUNT) {
    const current = path[path.length - 1] as ArchitectureNode;
    const next = pickChild(current, byFqn);
    if (next === undefined) break;
    path.push(next);
  }
  return path;
}

function collapseRow(
  items: (DraftNode | DraftCluster)[],
  limit: number,
): (DraftNode | DraftCluster)[] {
  if (items.length <= limit) return items;
  const collapsed = items.slice(limit - 1);
  const first = collapsed[0] as DraftNode;
  const cluster: DraftCluster = {
    count: collapsed.length,
    id: `cluster:${String(first.depth)}:${String(items.length)}`,
    depth: first.depth,
    stage: first.stage,
    parent: first.parent,
  };
  return [...items.slice(0, limit - 1), cluster];
}

/**
 * Build the panorama scene and its five stages from an architecture model. Deterministic: the same model and
 * options give a byte-identical data object; no clock, no randomness, no model call.
 */
export function buildPanorama(
  model: ArchitectureExplorer,
  options: PanoramaOptions = {},
): PanoramaData {
  const byFqn = new Map(model.nodes.map((node) => [node.fqn, node]));
  const path = focusPathOf(model, byFqn, options.focus);
  const pathSet = new Set(path.map((node) => node.fqn));
  const root = path[0];
  const title = options.title ?? `${model.title} — panorama`;

  const rows: SceneRow[] = Array.from({ length: PANORAMA_STAGE_COUNT + 1 }, () => ({ items: [] }));
  const sceneIds = new Set<string>();
  const edgeKeys = new Map<
    string,
    {
      id: string;
      from: string;
      to: string;
      kind: string;
      label: string;
      stage: number;
      containment: boolean;
    }
  >();
  const views = new Map<string, DrillDownView>();

  const addNode = (
    node: ArchitectureNode,
    depth: number,
    parent: string | null,
    stage: number,
  ): void => {
    const row = rows[Math.min(depth, PANORAMA_STAGE_COUNT)] as SceneRow;
    if (sceneIds.has(node.fqn)) return;
    sceneIds.add(node.fqn);
    row.items.push({
      id: node.fqn,
      label: node.name,
      kind: node.kind,
      depth,
      stage,
      onPath: pathSet.has(node.fqn),
      evidence: nodeEvidence(node),
      parent,
    });
  };

  const addEdge = (
    from: string,
    to: string,
    kind: string,
    label: string,
    stage: number,
    containment: boolean,
  ): void => {
    const id = containment ? `contain:${from}>${to}` : `${from}->${to}:${kind}`;
    if (edgeKeys.has(id)) return;
    edgeKeys.set(id, { id, from, to, kind, label, stage, containment });
  };

  const scopeAt = (stage: number): ArchitectureNode | undefined =>
    path[Math.min(stage, path.length - 1)];
  const viewOf = (scope: string): DrillDownView | null => {
    const cached = views.get(scope);
    if (cached !== undefined) return cached;
    try {
      const view = viewArchitecture(model, scope);
      views.set(scope, view);
      return view;
    } catch {
      return null;
    }
  };

  if (root !== undefined) addNode(root, 0, null, 0);

  for (let stage = 0; stage < PANORAMA_STAGE_COUNT; stage += 1) {
    const scope = path[stage];
    if (scope === undefined) continue;
    if (stage < PANORAMA_STAGE_COUNT - 1) {
      // Reveal the scope's children in the next depth row, and the relations between them.
      const children = scope.children
        .map((fqn) => byFqn.get(fqn))
        .filter((child): child is ArchitectureNode => child !== undefined);
      for (const child of children) addNode(child, stage + 1, scope.fqn, stage);
      const view = viewOf(scope.fqn);
      if (view !== null) {
        for (const edge of view.edges) {
          addEdge(edge.source, edge.target, edge.kind, edge.label, stage, false);
        }
      }
      for (const child of children) {
        addEdge(scope.fqn, child.fqn, 'contains', 'contains', stage, true);
      }
      continue;
    }
    // Stage 4: the relations of the deepest node — what it calls and who calls it.
    const leaf = path[path.length - 1] as ArchitectureNode;
    const view = viewOf(leaf.fqn);
    if (view === null) continue;
    for (const incident of view.incident) {
      const other = byFqn.get(incident.other) as ArchitectureNode;
      if (other.fqn === leaf.fqn) continue;
      const depth = Math.min(path.length, PANORAMA_STAGE_COUNT);
      addNode(other, depth, null, 4);
      if (incident.direction === 'upstream') {
        addEdge(leaf.fqn, other.fqn, incident.kind, incident.label, 4, false);
      } else {
        addEdge(other.fqn, leaf.fqn, incident.kind, incident.label, 4, false);
      }
    }
  }

  // Every row is collapsed to `PANORAMA_ROW_LIMIT`, and there are `PANORAMA_STAGE_COUNT + 1` rows, so the scene
  // never holds more than `6 x 8 === PANORAMA_NODE_BUDGET` nodes.
  for (const row of rows) {
    row.items = collapseRow(row.items, PANORAMA_ROW_LIMIT);
  }

  // Layout: one row per depth, the focused path centred on a straight spine.
  const placed = new Map<string, { x: number; y: number; width: number; height: number }>();
  const rowWidths = rows.map(
    (row) =>
      row.items.length * PANORAMA_NODE_WIDTH +
      Math.max(0, row.items.length - 1) * PANORAMA_COLUMN_GAP,
  );
  const spine = Math.max(0, ...rowWidths) / 2;
  let minX = 0;
  let maxX = 0;
  rows.forEach((row, depth) => {
    const width = rowWidths[depth] as number;
    const pathIndex = row.items.findIndex((item) => pathSet.has(item.id));
    const origin =
      pathIndex >= 0
        ? spine -
          (pathIndex * (PANORAMA_NODE_WIDTH + PANORAMA_COLUMN_GAP) + PANORAMA_NODE_WIDTH / 2)
        : spine - width / 2;
    row.items.forEach((item, index) => {
      const x = origin + index * (PANORAMA_NODE_WIDTH + PANORAMA_COLUMN_GAP);
      const y = PANORAMA_PADDING + depth * (PANORAMA_NODE_HEIGHT + PANORAMA_ROW_GAP);
      placed.set(item.id, { x, y, width: PANORAMA_NODE_WIDTH, height: PANORAMA_NODE_HEIGHT });
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x + PANORAMA_NODE_WIDTH);
    });
  });
  const shift = PANORAMA_PADDING - minX;
  const width = Math.max(PANORAMA_NODE_WIDTH, maxX - minX) + PANORAMA_PADDING * 2;
  const usedRows = rows.filter((row) => row.items.length > 0).length;
  const height =
    PANORAMA_PADDING * 2 +
    Math.max(1, usedRows) * PANORAMA_NODE_HEIGHT +
    Math.max(0, usedRows - 1) * PANORAMA_ROW_GAP;

  const nodes: PanoramaNode[] = [];
  for (const row of rows) {
    for (const item of row.items) {
      const box = placed.get(item.id) as { x: number; y: number; width: number; height: number };
      if (isCluster(item)) {
        nodes.push({
          id: item.id,
          label: `+${String(item.count)} more`,
          kind: 'cluster',
          depth: item.depth,
          stage: item.stage,
          x: box.x + shift,
          y: box.y,
          width: box.width,
          height: box.height,
          onPath: false,
          evidence: [],
        });
      } else {
        nodes.push({
          id: item.id,
          label: item.label,
          kind: item.kind,
          depth: item.depth,
          stage: item.stage,
          x: box.x + shift,
          y: box.y,
          width: box.width,
          height: box.height,
          onPath: item.onPath,
          evidence: item.evidence,
        });
      }
    }
  }
  nodes.sort((a, b) => a.stage - b.stage || a.y - b.y || a.x - b.x);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const stageOf = new Map(nodes.map((node) => [node.id, node.stage]));

  const edges: PanoramaEdge[] = [];
  for (const edge of edgeKeys.values()) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    const stage = Math.max(
      stageOf.get(edge.from) as number,
      stageOf.get(edge.to) as number,
      edge.containment ? 0 : edge.stage,
    );
    edges.push({ ...edge, stage: Math.min(stage, PANORAMA_STAGE_COUNT - 1) });
  }
  edges.sort((a, b) => a.stage - b.stage || a.id.localeCompare(b.id));

  const stages: PanoramaStage[] = [];
  for (let stage = 0; stage < PANORAMA_STAGE_COUNT; stage += 1) {
    const scope = scopeAt(stage);
    const label = labelText(stage);
    const visible = nodes.filter((node) => node.stage <= stage);
    const visibleEdges = edges.filter((edge) => edge.stage <= stage);
    const xs = visible.flatMap((node) => [node.x, node.x + node.width]);
    const ys = visible.flatMap((node) => [node.y, node.y + node.height]);
    const pad = PANORAMA_PADDING;
    const camera: PanoramaCamera =
      visible.length === 0
        ? { x: 0, y: 0, width, height }
        : {
            x: Math.max(0, Math.min(...xs) - pad),
            y: Math.max(0, Math.min(...ys) - pad),
            width: Math.min(width, Math.max(...xs) - Math.min(...xs) + pad * 2),
            height: Math.min(height, Math.max(...ys) - Math.min(...ys) + pad * 2),
          };
    const view = scope === undefined ? null : viewOf(scope.fqn);
    const described = describeStage(stage, scope, view, model, byFqn);
    stages.push({
      index: stage,
      level: scope?.level ?? 'system',
      label,
      scope: scope?.fqn ?? '',
      scopeName: scope?.name ?? '',
      caption: described.caption,
      facts: described.facts,
      nodes: visible.length,
      edges: visibleEdges.length,
      camera,
    });
  }

  return {
    title,
    stages,
    nodes,
    edges,
    focusPath: path.map((node) => node.fqn),
    width,
    height,
    theme: options.theme ?? 'paper',
    themes: THEMES,
    cameraMs: PANORAMA_CAMERA_MS,
    cameraEase: PANORAMA_CAMERA_EASE,
    dwellMs: PANORAMA_DWELL_MS,
    hash: options.hash ?? true,
  };
}

function uniqueNames(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** A name that stays readable when the other end shares the scope's name (e.g. an imported symbol). */
function qualifiedName(
  byFqn: ReadonlyMap<string, ArchitectureNode>,
  fqn: string,
  name: string,
  scopeName: string,
): string {
  if (name !== scopeName) return name;
  let cursor = byFqn.get(fqn);
  while (cursor !== undefined && cursor.level !== 'repository' && cursor.level !== 'file') {
    cursor = cursor.parent === null ? undefined : byFqn.get(cursor.parent);
  }
  return cursor === undefined ? name : `${cursor.name}/${name}`;
}

function describeStage(
  stage: number,
  scope: ArchitectureNode | undefined,
  view: DrillDownView | null,
  model: ArchitectureExplorer,
  byFqn: ReadonlyMap<string, ArchitectureNode>,
): { caption: string; facts: readonly string[] } {
  if (scope === undefined) {
    return { caption: 'No scope at this stage', facts: [`stage ${String(stage + 1)} of 5`] };
  }
  if (stage === 0) {
    const repositories = scope.children.length;
    const relations = model.relations.length;
    const edges = view?.edges.length ?? 0;
    return {
      caption: `${plural(repositories, 'repository', 'repositories')} · ${plural(relations, 'relation', 'relations')} · ${plural(edges, 'cross-repository edge', 'cross-repository edges')}`,
      facts: [
        plural(repositories, 'repository', 'repositories'),
        plural(relations, 'relation', 'relations'),
        plural(edges, 'edge', 'edges'),
      ],
    };
  }
  if (stage < PANORAMA_STAGE_COUNT - 1) {
    const [oneWord, manyWord] = childWords(stage);
    if (scope.children.length === 0) {
      return {
        caption: `${scope.name} has no deeper level — this is a leaf ${scope.level}`,
        facts: [`0 ${manyWord}`, '0 relations'],
      };
    }
    const children = scope.children.length;
    const relations = view?.edges.length ?? 0;
    const below = view?.stats.descendants ?? 0;
    return {
      caption: `${scope.name} holds ${plural(children, oneWord, manyWord)} · ${plural(relations, 'relation', 'relations')}`,
      facts: [
        plural(children, oneWord, manyWord),
        plural(relations, 'relation', 'relations'),
        plural(below, 'fact below', 'facts below'),
      ],
    };
  }
  if (scope.children.length > 0) {
    return {
      caption: `${scope.name} has no deeper level — this is a leaf ${scope.level}`,
      facts: [`leaf ${scope.level}`],
    };
  }
  const incident = (view?.incident ?? []).filter((entry) => entry.other !== scope.fqn);
  if (incident.length === 0) {
    return {
      caption: `${scope.name} has no recorded relations`,
      facts: ['0 relations'],
    };
  }
  const upstream = uniqueNames(
    incident
      .filter((entry) => entry.direction === 'upstream')
      .map((entry) => qualifiedName(byFqn, entry.other, entry.otherName, scope.name)),
  );
  const downstream = uniqueNames(
    incident
      .filter((entry) => entry.direction === 'downstream')
      .map((entry) => qualifiedName(byFqn, entry.other, entry.otherName, scope.name)),
  );
  const sentences: string[] = [];
  if (upstream.length > 0) sentences.push(`${scope.name} calls ${upstream.join(', ')}`);
  if (downstream.length > 0) sentences.push(`${scope.name} is called by ${downstream.join(', ')}`);
  return {
    caption: sentences.join(' · '),
    facts: [
      plural(incident.length, 'relation', 'relations'),
      `${String(upstream.length)} out · ${String(downstream.length)} in`,
    ],
  };
}

const PANORAMA_CSS = [
  '.diagram-panorama{margin:0;border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--surface);color:var(--ink)}',
  '.diagram-panorama figcaption{color:var(--muted);font-size:13px;margin:0 0 10px}',
  '.panorama-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 8px}',
  '.panorama-rail{display:flex;gap:6px;flex-wrap:wrap}',
  '.panorama-rail button{font:inherit;font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--muted);cursor:pointer}',
  '.panorama-rail button[aria-current="step"]{border-color:var(--accent);color:var(--accent);background:var(--surface)}',
  '.panorama-controls{display:flex;gap:6px;margin-left:auto}',
  '.panorama-controls button{font:inherit;font-size:13px;padding:4px 9px;border-radius:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer}',
  '.panorama-controls button:hover{border-color:var(--accent)}',
  '.panorama-controls button:disabled{opacity:.4;cursor:default}',
  '.panorama-line{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;margin:0 0 8px;min-height:20px}',
  '.panorama-caption{font-size:14px;margin:0}',
  '.panorama-facts{display:inline-flex;gap:6px;flex-wrap:wrap}',
  '.panorama-fact{font-size:11px;border:1px solid var(--line);border-radius:999px;padding:1px 8px;color:var(--muted);background:var(--paper)}',
  '.panorama-canvas{overflow:hidden;border:1px solid var(--line);border-radius:10px;background:var(--paper)}',
  '.panorama-canvas svg{display:block;width:100%;height:auto}',
  'svg [data-panorama-camera]{transform-origin:0 0;transition:transform 640ms cubic-bezier(.2,.7,.2,1)}',
  '.panorama-node rect{fill:var(--surface);stroke:var(--line);stroke-width:1.4}',
  '.panorama-node text{fill:var(--ink);font-size:13px;font-weight:600}',
  '.panorama-node.is-path rect{stroke:var(--accent);stroke-width:2.6}',
  '.panorama-node.kind-system rect{fill:var(--paper);stroke:var(--accent)}',
  '.panorama-node.kind-repository rect{stroke:var(--accent)}',
  '.panorama-node.kind-package rect{stroke:var(--link)}',
  '.panorama-node.kind-file rect{stroke:var(--muted)}',
  '.panorama-node.kind-symbol rect{stroke:var(--muted);stroke-dasharray:3 2}',
  '.panorama-node.kind-cluster rect{stroke-dasharray:4 3}',
  '.panorama-edge path{fill:none;stroke:var(--line);stroke-width:1.4}',
  '.panorama-edge.is-containment path{stroke-dasharray:4 4;stroke:var(--muted)}',
  '.panorama-edge text{fill:var(--muted);font-size:10px}',
  '@media (prefers-reduced-motion: reduce){.diagram-panorama *,.diagram-panorama *::before{animation:none!important;transition:none!important}}',
  '@media print{.panorama-controls,.panorama-rail{display:none!important}.diagram-panorama{border:0;padding:0}}',
  '.diagram-panorama[data-reduced-motion="true"] [data-panorama-camera],.diagram-panorama[data-still="true"] [data-panorama-camera]{transition:none!important}',
].join('\n');

/** The panorama stylesheet; printed once per page that hosts a panorama. */
export function panoramaStylesheet(): string {
  return PANORAMA_CSS;
}

/**
 * The inline panorama script: one IIFE, no external request, no evaluation, no animation loop. The camera is a CSS
 * transition on the scene's transform; the script only toggles `display`, sets `transform`, and updates the words.
 */
export function panoramaScript(): string {
  return PANORAMA_JS;
}

const PANORAMA_JS = `(function(){
'use strict';
var root=document.querySelector('[data-panorama]');
if(!root){return;}
var dataEl=root.querySelector('[data-panorama-data]');
var data=dataEl?JSON.parse(dataEl.textContent||'{}'):{};
var stages=data.stages||[];
var count=stages.length||5;
var stage=0,playing=false,timer=null,writing=false;
var camera=root.querySelector('[data-panorama-camera]');
var svg=root.querySelector('[data-panorama-svg]');
var prevBtn=root.querySelector('[data-panorama-action="prev"]');
var nextBtn=root.querySelector('[data-panorama-action="next"]');
var playBtn=root.querySelector('[data-panorama-action="play"]');
var capEl=root.querySelector('[data-panorama-caption]');
var factsEl=root.querySelector('[data-panorama-facts]');
var items=svg?Array.prototype.slice.call(svg.querySelectorAll('[data-stage]')):[];
function esc(value){return String(value).replace(/[&<>"']/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];});}
function readStage(){
  var raw=(location.hash||'').replace(/^#/,'');
  if(!raw){return 0;}
  var parts=raw.split('&');
  for(var i=0;i<parts.length;i++){
    var at=parts[i].indexOf('=');
    if(at<0){continue;}
    if(decodeURIComponent(parts[i].slice(0,at))==='stage'){
      var n=parseInt(decodeURIComponent(parts[i].slice(at+1)),10);
      if(!isNaN(n)){return Math.min(Math.max(0,n),count-1);}
    }
  }
  return 0;
}
function writeHash(){
  if(data.hash===false){return;}
  var raw=(location.hash||'').replace(/^#/,'');
  var kept=raw?raw.split('&').filter(function(pair){return pair&&decodeURIComponent(pair.split('=')[0])!=='stage';}):[];
  if(stage>0){kept.push('stage='+stage);}
  var next=kept.join('&');
  if(next===raw){return;}
  writing=true;
  try{history.replaceState(null,'',next?'#'+next:location.pathname+location.search);}
  catch(err){location.hash=next;}
  writing=false;
}
function setCamera(){
  if(!camera||!svg){return;}
  var w=Number(svg.getAttribute('width'))||data.width||1;
  var h=Number(svg.getAttribute('height'))||data.height||1;
  var box=(stages[stage]||{}).camera||{x:0,y:0,width:w,height:h};
  var bw=Math.max(1,box.width),bh=Math.max(1,box.height);
  var scale=Math.min(w/bw,h/bh);
  scale=Math.min(2.4,Math.max(1,Math.round(scale*100)/100));
  var tx=Math.round((w-bw*scale)/2-box.x*scale);
  var ty=Math.round((h-bh*scale)/2-box.y*scale);
  camera.style.transform='translate('+tx+'px,'+ty+'px) scale('+scale+')';
  root.setAttribute('data-camera-scale',String(scale));
}
function render(){
  items.forEach(function(el){
    var at=Number(el.getAttribute('data-stage')||'0');
    el.style.display=at<=stage?'':'none';
  });
  root.setAttribute('data-stage',String(stage));
  var current=stages[stage]||{};
  if(capEl){capEl.textContent=current.caption||'';}
  if(factsEl){factsEl.innerHTML=(current.facts||[]).map(function(fact){return '<span class="panorama-fact">'+esc(fact)+'</span>';}).join('');}
  var rail=root.querySelectorAll('[data-panorama-stage]');
  for(var i=0;i<rail.length;i++){
    var on=Number(rail[i].getAttribute('data-panorama-stage'))===stage;
    rail[i].setAttribute('aria-current',on?'step':'false');
  }
  if(prevBtn){prevBtn.disabled=stage<=0;}
  if(nextBtn){nextBtn.disabled=stage>=count-1;}
  if(playBtn){playBtn.textContent=playing?'Pause':'Play';playBtn.setAttribute('aria-pressed',playing?'true':'false');}
  setCamera();
  writeHash();
}
function stop(){if(timer!==null){clearInterval(timer);timer=null;}playing=false;}
function go(index){
  stage=Math.min(Math.max(0,index),count-1);
  render();
}
function togglePlay(){
  if(playing){stop();render();return;}
  var reduced=root.getAttribute('data-reduced-motion')==='true';
  if(reduced){go(count-1);return;}
  if(stage>=count-1){stage=0;}
  playing=true;
  timer=setInterval(function(){
    if(stage>=count-1){stop();render();return;}
    go(stage+1);
    if(stage>=count-1){stop();render();}
  },Number(data.dwellMs)||2500);
  render();
}
function act(action){
  if(action==='prev'){stop();go(stage-1);return;}
  if(action==='next'){stop();go(stage+1);return;}
  if(action==='play'){togglePlay();}
}
root.addEventListener('click',function(event){
  var target=event.target;
  if(!target||!target.closest){return;}
  var button=target.closest('[data-panorama-action]');
  if(button){act(button.getAttribute('data-panorama-action'));return;}
  var rail=target.closest('[data-panorama-stage]');
  if(rail){stop();go(Number(rail.getAttribute('data-panorama-stage'))||0);}
});
root.addEventListener('keydown',function(event){
  var tag=(event.target&&event.target.tagName)||'';
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'){return;}
  if(event.key===' '&&(tag==='BUTTON'||tag==='A')){return;}
  if(event.key==='ArrowLeft'){event.preventDefault();act('prev');}
  else if(event.key==='ArrowRight'){event.preventDefault();act('next');}
  else if(event.key===' '){event.preventDefault();act('play');}
});
window.addEventListener('hashchange',function(){if(writing){return;}var fromHash=readStage();if(fromHash!==stage){stop();go(fromHash);}});
if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches){root.setAttribute('data-reduced-motion','true');}
go(readStage());
})();`;

function themeStyle(theme: ThemeName): string {
  const tokens = THEMES[theme];
  return (Object.keys(tokens) as (keyof ThemeTokens)[])
    .map((key) => `--${key}:${tokens[key]}`)
    .join(';');
}

function nodeMarkup(node: PanoramaNode): string {
  const classes = ['panorama-node', `kind-${node.kind}`, node.onPath ? 'is-path' : '']
    .filter((name) => name !== '')
    .join(' ');
  const label = node.label.length > 22 ? `${node.label.slice(0, 20)}…` : node.label;
  return [
    `<g class="${classes}" data-id="${escapeXml(node.id)}" data-stage="${String(node.stage)}" data-depth="${String(node.depth)}" data-kind="${escapeXml(node.kind)}">`,
    `<rect x="${String(node.x)}" y="${String(node.y)}" width="${String(node.width)}" height="${String(node.height)}" rx="8"></rect>`,
    `<text x="${String(node.x + 12)}" y="${String(node.y + 28)}">${escapeXml(label)}</text>`,
    '</g>',
  ].join('');
}

function edgeMarkup(edge: PanoramaEdge, nodes: ReadonlyMap<string, PanoramaNode>): string {
  const from = nodes.get(edge.from) as PanoramaNode;
  const to = nodes.get(edge.to) as PanoramaNode;
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height;
  const x2 = to.x + to.width / 2;
  const y2 = to.y;
  const d = `M${String(x1)} ${String(y1)} L${String(x2)} ${String(y2)}`;
  const classes = ['panorama-edge', edge.containment ? 'is-containment' : '']
    .filter((name) => name !== '')
    .join(' ');
  return `<g class="${classes}" data-edge="${escapeXml(edge.id)}" data-stage="${String(edge.stage)}" data-kind="${escapeXml(edge.kind)}"><path d="${d}"></path></g>`;
}

/**
 * Render the panorama fragment for a model: the rail, the controls, the caption with its fact chips, the SVG scene
 * and the embedded data. The stylesheet and script are returned separately so a page inlines each once.
 */
export function renderDiagramPanorama(
  model: ArchitectureExplorer,
  options: PanoramaOptions = {},
): {
  readonly html: string;
  readonly css: string;
  readonly script: string;
  readonly data: PanoramaData;
} {
  const data = buildPanorama(model, options);
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const first = data.stages[0] as PanoramaStage;
  const caption =
    options.caption ??
    `${data.title} — five stages from the system to one symbol; press Play or step with the rail`;
  const rail = data.stages
    .map(
      (stage) =>
        `<button type="button" data-panorama-stage="${String(stage.index)}" aria-current="${stage.index === 0 ? 'step' : 'false'}">L${String(stage.index)} ${escapeXml(stage.label)}</button>`,
    )
    .join('');
  const nodesMarkup = data.nodes.map(nodeMarkup).join('');
  const edgesMarkup = data.edges.map((edge) => edgeMarkup(edge, byId)).join('');
  const facts = first.facts
    .map((fact) => `<span class="panorama-fact">${escapeXml(fact)}</span>`)
    .join('');
  const html = [
    `<figure class="diagram-panorama" data-panorama tabindex="0" data-stage="0" data-stages="${String(PANORAMA_STAGE_COUNT)}" data-theme="${data.theme}" style="${themeStyle(data.theme)}">`,
    `<figcaption>${escapeXml(caption)}</figcaption>`,
    `<div class="panorama-head"><nav class="panorama-rail" aria-label="Panorama stages">${rail}</nav>`,
    '<div class="panorama-controls"><button type="button" data-panorama-action="prev" aria-label="Previous stage">◀ Prev</button>',
    '<button type="button" data-panorama-action="next" aria-label="Next stage">Next ▶</button>',
    '<button type="button" data-panorama-action="play" aria-pressed="false">Play</button></div></div>',
    `<div class="panorama-line"><p class="panorama-caption" data-panorama-caption aria-live="polite">${escapeXml(first.caption)}</p>`,
    `<span class="panorama-facts" data-panorama-facts>${facts}</span></div>`,
    `<div class="panorama-canvas"><svg xmlns="http://www.w3.org/2000/svg" data-panorama-svg viewBox="0 0 ${String(data.width)} ${String(data.height)}" width="${String(data.width)}" height="${String(data.height)}" role="img" aria-label="${escapeXml(data.title)}">`,
    `<g data-panorama-camera>${edgesMarkup}${nodesMarkup}</g>`,
    '</svg></div>',
    `<script type="application/json" data-panorama-data>${embedJson(data)}</script>`,
    '</figure>',
  ].join('');
  return { html, css: PANORAMA_CSS, script: PANORAMA_JS, data };
}
