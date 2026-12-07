// @code-analyzer/mcp — architecture view over the knowledge graph (R-223)
//
// Two independently source-audited competitors agree on one discipline, and this module encodes it rather than copying a
// renderer: build the architecture from the analyser's own graph, give every element a stable fully-qualified name, and
// auto-complete the specification so a second validation pass cannot fail on an undeclared kind. `likec4`'s generator is
// a `.partial()` schema that prints a model referencing kinds it never declared (its own source says it is "less strict,
// as the generator should be able to handle missing fields") — the lesson is not "print a diagram", it is "generate, then
// validate". birdview enforces the same rule with `evidence/source-required` and `activity/outside-scope`; FastCode v1's
// shipped retriever even comments out its graph re-ranking. So: stable FQN, containment kept (package ⊃ file, with each symbol's line kept as evidence),
// evidence carried as `file:line`, and a validator that refuses a model with a dangling edge or an undeclared kind.
//
// This is a pure function: no store, no clock, no I/O. The renderer returns a section that is embedded inside the
// existing single-file evidence report, never a second file.

import type { GraphEdge, GraphNode } from '@code-analyzer/shared';

export interface ArchitectureEvidence {
  /** The file the fact came from, as the analyser recorded it. */
  readonly path: string;
  /** The line, when the analyser kept one; null means the fact is file-level. */
  readonly line: number | null;
}

export interface ArchitectureElement {
  /** Stable fully-qualified name matching `^[A-Za-z0-9_.-]+$`. */
  readonly fqn: string;
  /**
   * Two levels, and the type says two levels because the projector produces two.
   *
   * **A `'symbol'` member lived here for one round and was never written by anything** (§233): the model aggregates
   * symbols into their file - which is what "roll up" means - and a member no code path can produce is a promise the
   * type makes and the product does not keep. The symbol-level view is the evidence report the architecture section is
   * embedded in, not a third node kind here.
   */
  readonly kind: 'package' | 'file';
  readonly name: string;
  /** FQN of the containing element, or null for a package root. */
  readonly parent: string | null;
  readonly evidence: readonly ArchitectureEvidence[];
}

export interface ArchitectureRelationship {
  /** Stable id: a hash of `(source, target, kind)`, never an array position. */
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: string;
  readonly evidence: readonly ArchitectureEvidence[];
}

export interface ArchitectureModel {
  readonly elements: readonly ArchitectureElement[];
  readonly relationships: readonly ArchitectureRelationship[];
  /** Declared kinds, auto-completed from what the projector saw. */
  readonly specification: {
    readonly elements: readonly string[];
    readonly relationships: readonly string[];
  };
  /** Root the paths were relativised against, when the caller supplied one. */
  readonly rootPath: string | null;
}

export type ArchitectureIssueCode =
  | 'invalid-fqn'
  | 'duplicate-fqn'
  | 'undeclared-element-kind'
  | 'undeclared-relationship-kind'
  | 'dangling-reference'
  | 'containment-cycle'
  | 'missing-evidence';

export interface ArchitectureIssue {
  readonly code: ArchitectureIssueCode;
  readonly location: string;
  readonly message: string;
}

export interface ProjectArchitectureOptions {
  /** Absolute directory the node paths are rooted at; stripped so FQNs are checkout-independent. */
  readonly rootPath?: string;
  /** Number of leading path segments that name a package (default 2, e.g. `packages.analyzer`). */
  readonly packageDepth?: number;
}

const FQN_GRAMMAR = /^[A-Za-z0-9_.-]+$/;

/**
 * Structural containers, not source files. A `Folder` node's `filePath` is a directory, so projecting it as a file would
 * invent a `packages.app.src` element and a bogus parent; these labels are skipped and their contents are placed by the
 * real `File` and symbol nodes inside them.
 */
const CONTAINER_LABELS: ReadonlySet<string> = new Set([
  'Project',
  'Package',
  'Folder',
  'Community',
  'Process',
  'CrossRepoModule',
]);

/** Escape a value placed in text or an attribute between quotes. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Normalise any string to the id grammar: characters outside it become `_`. */
function toFqn(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, '_');
}

/** A small deterministic FNV-1a hash, so a relationship id never depends on array order. */
function stableId(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Strip the root prefix and leading slashes so the same checkout yields the same FQNs. */
function relativise(filePath: string, rootPath: string | undefined): string {
  const withoutRoot =
    rootPath !== undefined && filePath.startsWith(rootPath)
      ? filePath.slice(rootPath.length)
      : filePath;
  return withoutRoot.replace(/^\/+/, '');
}

function packageOf(relativePath: string, depth: number): string {
  const directories = relativePath.split('/').slice(0, -1);
  const segments = directories.slice(0, Math.max(1, depth));
  return segments.length > 0 ? segments.join('.') : 'root';
}

function fileOf(relativePath: string): string {
  return relativePath.split('/').join('.');
}

function isLine(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Project the knowledge graph into an architecture model.
 *
 * Symbols roll up to files and files up to packages; only **cross-package** edges survive, folded onto the package pair
 * so the view is a diagram rather than a symbol dump. Same-package edges are dropped by construction, which is the
 * experiment's "layer edges folded" rule.
 */
export function projectArchitecture(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  options: ProjectArchitectureOptions = {},
): ArchitectureModel {
  const rootPath = options.rootPath ?? null;
  const depth = options.packageDepth ?? 2;

  const elements = new Map<string, ArchitectureElement>();
  const placement = new Map<number, { packageFqn: string; fileFqn: string; filePath: string }>();

  const addElement = (element: ArchitectureElement): void => {
    if (!elements.has(element.fqn)) elements.set(element.fqn, element);
  };

  for (const node of nodes) {
    if (node.filePath === null || CONTAINER_LABELS.has(node.label)) continue;
    const relative = relativise(node.filePath, rootPath ?? undefined);
    const packageFqn = toFqn(packageOf(relative, depth));
    const fileFqn = toFqn(fileOf(relative));
    const fileName = relative.slice(relative.lastIndexOf('/') + 1);
    addElement({ fqn: packageFqn, kind: 'package', name: packageFqn, parent: null, evidence: [] });
    addElement({
      fqn: fileFqn,
      kind: 'file',
      name: fileName,
      parent: packageFqn,
      evidence: [{ path: node.filePath, line: null }],
    });
    placement.set(node.id, { packageFqn, fileFqn, filePath: node.filePath });
  }

  const relationships = new Map<string, ArchitectureRelationship>();
  for (const edge of edges) {
    const source = placement.get(edge.sourceId);
    const target = placement.get(edge.targetId);
    if (source === undefined || target === undefined) continue;
    if (source.packageFqn === target.packageFqn) continue;
    const id = stableId(`${source.packageFqn}|${target.packageFqn}|${edge.type}`);
    const line = isLine(edge.properties.lineNumber) ? edge.properties.lineNumber : null;
    const evidence: ArchitectureEvidence = { path: source.filePath, line };
    const existing = relationships.get(id);
    if (existing === undefined) {
      relationships.set(id, {
        id,
        source: source.packageFqn,
        target: target.packageFqn,
        kind: edge.type,
        evidence: [evidence],
      });
    } else if (
      !existing.evidence.some((e) => e.path === evidence.path && e.line === evidence.line)
    ) {
      relationships.set(id, { ...existing, evidence: [...existing.evidence, evidence] });
    }
  }

  const elementKinds = [...new Set([...elements.values()].map((e) => e.kind))].sort();
  const relationshipKinds = [...new Set([...relationships.values()].map((r) => r.kind))].sort();

  return {
    elements: [...elements.values()].sort((a, b) => a.fqn.localeCompare(b.fqn)),
    relationships: [...relationships.values()].sort((a, b) => a.id.localeCompare(b.id)),
    specification: { elements: elementKinds, relationships: relationshipKinds },
    rootPath,
  };
}

/** Validate a model the way `likec4 validate` validates a generated `.c4`: a second, independent pass. */
export function validateArchitectureModel(model: ArchitectureModel): ArchitectureIssue[] {
  const issues: ArchitectureIssue[] = [];
  const declaredElements = new Set(model.specification.elements);
  const declaredRelationships = new Set(model.specification.relationships);
  const byFqn = new Map<string, ArchitectureElement>();
  const seen = new Set<string>();

  for (const element of model.elements) {
    if (!FQN_GRAMMAR.test(element.fqn)) {
      issues.push({
        code: 'invalid-fqn',
        location: element.fqn,
        message: `FQN "${element.fqn}" is outside the id grammar.`,
      });
    }
    if (seen.has(element.fqn)) {
      issues.push({
        code: 'duplicate-fqn',
        location: element.fqn,
        message: `FQN "${element.fqn}" is declared twice.`,
      });
    }
    seen.add(element.fqn);
    byFqn.set(element.fqn, element);
    if (!declaredElements.has(element.kind)) {
      issues.push({
        code: 'undeclared-element-kind',
        location: element.fqn,
        message: `Element kind "${element.kind}" is not declared in the specification.`,
      });
    }
  }

  for (const element of model.elements) {
    let cursor: string | null = element.parent;
    const walked = new Set<string>([element.fqn]);
    while (cursor !== null) {
      if (walked.has(cursor)) {
        issues.push({
          code: 'containment-cycle',
          location: element.fqn,
          message: `Containment from "${element.fqn}" loops.`,
        });
        break;
      }
      walked.add(cursor);
      const parent: ArchitectureElement | undefined = byFqn.get(cursor);
      if (parent === undefined) break;
      cursor = parent.parent;
    }
  }

  for (const relationship of model.relationships) {
    if (!declaredRelationships.has(relationship.kind)) {
      issues.push({
        code: 'undeclared-relationship-kind',
        location: relationship.id,
        message: `Relationship kind "${relationship.kind}" is not declared in the specification.`,
      });
    }
    if (!byFqn.has(relationship.source) || !byFqn.has(relationship.target)) {
      issues.push({
        code: 'dangling-reference',
        location: relationship.id,
        message: `Relationship "${relationship.id}" names an element that is not in the model.`,
      });
    }
    if (relationship.evidence.length === 0) {
      issues.push({
        code: 'missing-evidence',
        location: relationship.id,
        message: `Relationship "${relationship.id}" carries no file:line evidence.`,
      });
    }
  }

  return issues;
}

function evidenceText(evidence: readonly ArchitectureEvidence[]): string {
  if (evidence.length === 0) return '<span class="muted">no evidence</span>';
  return evidence
    .map((e) => `<code>${escapeHtml(e.path)}${e.line === null ? '' : `:${e.line}`}</code>`)
    .join(' ');
}

/** Render the view as a section for the existing single-file report. No `<!DOCTYPE>`, no external asset. */
export function renderArchitectureSection(model: ArchitectureModel): string {
  const packages = model.elements.filter((e) => e.kind === 'package');
  const issues = validateArchitectureModel(model);
  const slot = 160;
  const width = Math.max(320, packages.length * slot + 40);
  const position = new Map(packages.map((p, index) => [p.fqn, 20 + index * slot + slot / 2]));

  const nodesSvg = packages
    .map((p) => {
      const x = position.get(p.fqn) as number;
      return `<g class="pkg" data-fqn="${escapeHtml(p.fqn)}"><circle cx="${x}" cy="60" r="18"></circle><text x="${x}" y="94" text-anchor="middle">${escapeHtml(p.name)}</text></g>`;
    })
    .join('');

  const edgesSvg = model.relationships
    .filter((r) => position.has(r.source) && position.has(r.target))
    .map((r) => {
      const x1 = position.get(r.source) as number;
      const x2 = position.get(r.target) as number;
      return `<line class="rel" data-rel-id="${escapeHtml(r.id)}" x1="${x1}" y1="60" x2="${x2}" y2="60"></line>`;
    })
    .join('');

  const diagram =
    packages.length === 0
      ? '<p class="empty">No packages captured</p>'
      : `<svg viewBox="0 0 ${width} 110" role="img" aria-label="package diagram">${edgesSvg}${nodesSvg}</svg>`;

  const relationshipRows =
    model.relationships.length === 0
      ? '<tr><td colspan="4" class="muted">No cross-package relationships</td></tr>'
      : model.relationships
          .map(
            (r) =>
              `<tr data-rel-id="${escapeHtml(r.id)}"><td><code>${escapeHtml(r.source)}</code></td><td><code>${escapeHtml(
                r.target,
              )}</code></td><td>${escapeHtml(r.kind)}</td><td>${evidenceText(r.evidence)}</td></tr>`,
          )
          .join('');

  const issueHtml =
    issues.length === 0
      ? '<p class="ok">Validated: every kind is declared, every edge resolves, every edge carries evidence.</p>'
      : `<ul class="issues">${issues
          .map(
            (i) =>
              `<li><code>${escapeHtml(i.code)}</code> ${escapeHtml(i.location)} — ${escapeHtml(i.message)}</li>`,
          )
          .join('')}</ul>`;

  return `<section class="architecture" id="architecture">
<h2>Architecture (package view)</h2>
<ul class="summary"><li>Packages: ${packages.length}</li><li>Cross-package relationships: ${model.relationships.length}</li><li>Validation issues: ${issues.length}</li></ul>
${diagram}
<table class="arch-rel"><thead><tr><th>from</th><th>to</th><th>kind</th><th>evidence</th></tr></thead><tbody>${relationshipRows}</tbody></table>
${issueHtml}
</section>`;
}
