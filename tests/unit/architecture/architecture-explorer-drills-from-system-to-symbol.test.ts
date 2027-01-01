// @code-analyzer — progressive architecture explorer (R-277)
//
// A multi-repository topology becomes one deterministic architecture tree: system -> repository (service) -> module
// -> file -> symbol. Each level has a drill-down view, semantic upstream/downstream roles, file-level evidence and a
// deterministic ID, and the rendered HTML is a self-contained clickable SPA that walks the same levels.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_EXPLORER_HTML_BUDGET,
  ARCHITECTURE_LEVELS,
  ARCHITECTURE_LEVEL_LABELS,
  buildArchitectureExplorer,
  decodeArchitecturePayload,
  layoutArchitectureView,
  renderArchitectureExplorerHtml,
  validateArchitectureExplorer,
  viewArchitecture,
  type ArchitectureExplorer,
  type ArchitectureExplorerPayload,
  type ArchitectureNode,
  type CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const fixture = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json'), 'utf8'),
) as { topology: CrossRepoTopologyLike };

function built(): ArchitectureExplorer {
  return buildArchitectureExplorer(fixture.topology, {
    systemName: 'pallets',
    title: 'Pallets workspace architecture',
    commit: '0123456789abcdef0123456789abcdef01234567',
  });
}

function nodeNamed(model: ArchitectureExplorer, name: string): ArchitectureNode {
  const found = model.nodes.find((node) => node.name === name);
  if (found === undefined) throw new Error(`no architecture node named ${name}`);
  return found;
}

function childNamed(model: ArchitectureExplorer, parent: string, name: string): ArchitectureNode {
  const parentNode = model.nodes.find((node) => node.fqn === parent);
  if (parentNode === undefined) throw new Error(`no parent ${parent}`);
  const found = parentNode.children
    .map((fqn) => model.nodes.find((node) => node.fqn === fqn))
    .find((node) => node?.name === name);
  if (found === undefined) throw new Error(`no child ${name} under ${parent}`);
  return found;
}

describe('the architecture tree spans all five levels from the pinned two-repository topology', () => {
  it('places the two real repositories under one system root', () => {
    const model = built();
    const root = model.nodes.find((node) => node.fqn === model.root);
    expect(root?.level).toBe('system');
    expect(root?.name).toBe('pallets');
    expect(root?.children.map((fqn) => model.nodes.find((n) => n.fqn === fqn)?.name)).toEqual([
      'pallets/flask',
      'pallets/werkzeug',
    ]);
    expect(ARCHITECTURE_LEVELS).toEqual(['system', 'repository', 'package', 'file', 'symbol']);
    expect(ARCHITECTURE_LEVEL_LABELS[0]).toBe('System');
  });

  it('keeps module, file and symbol levels reachable from the root', () => {
    const model = built();
    const flask = nodeNamed(model, 'pallets/flask');
    expect(flask.level).toBe('repository');
    expect(flask.children.length).toBeGreaterThan(0);

    const packageNode = childNamed(model, flask.fqn, 'src/flask');
    expect(packageNode.level).toBe('package');
    expect(packageNode.children.length).toBeGreaterThan(0);

    const app = childNamed(model, packageNode.fqn, 'app.py');
    expect(app.level).toBe('file');
    expect(app.children.length).toBeGreaterThan(0);

    const symbol = childNamed(model, app.fqn, 'Headers');
    expect(symbol.level).toBe('symbol');
    expect(symbol.children).toEqual([]);
  });

  it('every node is reachable exactly once from the root', () => {
    const model = built();
    const seen = new Set<string>();
    const stack = [model.root];
    while (stack.length > 0) {
      const fqn = stack.pop() as string;
      expect(seen.has(fqn)).toBe(false);
      seen.add(fqn);
      const node = model.nodes.find((entry) => entry.fqn === fqn);
      expect(node).toBeDefined();
      for (const child of node?.children ?? []) stack.push(child);
    }
    expect(seen.size).toBe(model.nodes.length);
  });

  it('carries file evidence on every fact and validates without an issue', () => {
    const model = built();
    expect(model.relations.length).toBeGreaterThanOrEqual(49);
    for (const relation of model.relations) {
      expect(relation.evidence.length).toBeGreaterThanOrEqual(2);
      expect(relation.evidence.every((entry) => entry.path.length > 0)).toBe(true);
    }
    expect(validateArchitectureExplorer(model)).toEqual([]);
    expect(model.commit).toBe('0123456789abcdef0123456789abcdef01234567');
  });

  it('is order independent and deterministic in IDs', () => {
    const forward = buildArchitectureExplorer(fixture.topology, { systemName: 'pallets' });
    const reversed = buildArchitectureExplorer(
      { edges: [...fixture.topology.edges].reverse() },
      { systemName: 'pallets' },
    );
    expect(reversed).toEqual(forward);
    const ids = forward.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^n[0-9a-f]{16}$/.test(id))).toBe(true);
    expect(forward.relations.every((r) => /^e[0-9a-f]{16}$/.test(r.id))).toBe(true);
  });
});

describe('a drill-down view keeps the semantic direction: consumers depend on upstream providers', () => {
  it('shows repositories first with upstream/downstream roles and a semantic edge', () => {
    const model = built();
    const view = viewArchitecture(model);
    expect(view.levelLabel).toBe('System');
    expect(view.nextLevelLabel).toBe('Repositories / services');
    expect(view.nodes.map((node) => node.name).sort()).toEqual([
      'pallets/flask',
      'pallets/werkzeug',
    ]);
    expect(view.edges).toHaveLength(1);
    const edge = view.edges[0];
    if (edge === undefined) throw new Error('expected a repository edge');
    expect(edge.kind).toBe('import');
    expect(edge.label).toBe('imports');
    expect(edge.count).toBeGreaterThanOrEqual(49);
    expect(edge.evidence.length).toBeGreaterThanOrEqual(30);
    expect(edge.external).toBe(false);

    const flask = view.nodes.find((node) => node.name === 'pallets/flask');
    const werkzeug = view.nodes.find((node) => node.name === 'pallets/werkzeug');
    expect(flask?.dependsOn).toEqual(['pallets/werkzeug']);
    expect(werkzeug?.consumedBy).toEqual(['pallets/flask']);
    expect(view.upstream).toEqual([
      { repo: 'pallets/werkzeug', kinds: ['import'], count: expect.any(Number) },
    ]);
    expect(view.downstream).toEqual([
      { repo: 'pallets/flask', kinds: ['import'], count: expect.any(Number) },
    ]);
  });

  it('drills into a repository, then a module, then a file and keeps external boundary context', () => {
    const model = built();
    const flask = nodeNamed(model, 'pallets/flask');
    const repoView = viewArchitecture(model, flask.fqn);
    expect(repoView.levelLabel).toBe('Repositories / services');
    expect(repoView.breadcrumb.map((entry) => entry.name)).toEqual(['pallets', 'pallets/flask']);
    expect(repoView.nodes.some((node) => node.name === 'src/flask')).toBe(true);
    const external = repoView.nodes.find((node) => node.external);
    expect(external?.name).toBe('pallets/werkzeug');
    expect(repoView.edges.some((edge) => edge.external)).toBe(true);
    expect(repoView.upstream.map((entry) => entry.repo)).toContain('pallets/werkzeug');

    const packageNode = childNamed(model, flask.fqn, 'src/flask');
    const packageView = viewArchitecture(model, packageNode.fqn);
    expect(packageView.levelLabel).toBe('Modules / packages');
    expect(packageView.nodes.map((node) => node.name)).toContain('app.py');

    const app = childNamed(model, packageNode.fqn, 'app.py');
    const fileView = viewArchitecture(model, app.fqn);
    expect(fileView.levelLabel).toBe('Files');
    expect(fileView.nodes.map((node) => node.name)).toContain('Headers');
    expect(fileView.nodes.find((node) => node.name === 'Headers')?.expandable).toBe(false);
  });

  it('shows a symbol leaf with its upstream incident facts', () => {
    const model = built();
    const flask = nodeNamed(model, 'pallets/flask');
    const packageNode = childNamed(model, flask.fqn, 'src/flask');
    const app = childNamed(model, packageNode.fqn, 'app.py');
    const symbol = childNamed(model, app.fqn, 'Headers');
    const leaf = viewArchitecture(model, symbol.fqn);
    expect(leaf.levelLabel).toBe('Symbols');
    expect(leaf.nextLevelLabel).toBeNull();
    expect(leaf.nodes).toEqual([]);
    expect(leaf.edges).toEqual([]);
    expect(leaf.incident.length).toBeGreaterThan(0);
    expect(leaf.incident.every((entry) => entry.direction === 'upstream')).toBe(true);
    expect(leaf.incident[0]?.label).toBe('imports');
    expect(leaf.incident[0]?.evidence.length).toBeGreaterThanOrEqual(2);
  });

  it('labels call, http, event and schema relationships semantically on a synthetic topology', () => {
    const model = buildArchitectureExplorer(
      {
        edges: [
          {
            consumerRepo: 'shop/web',
            providerRepo: 'shop/checkout',
            kind: 'http',
            symbols: ['POST /orders'],
            consumerFiles: ['src/client.ts'],
            providerFiles: ['src/routes.ts'],
          },
          {
            consumerRepo: 'shop/checkout',
            providerRepo: 'shop/events',
            kind: 'event',
            symbols: ['order.created'],
            consumerFiles: ['src/publish.ts'],
            providerFiles: ['src/topics.ts'],
          },
          {
            consumerRepo: 'shop/checkout',
            providerRepo: 'shop/payments',
            kind: 'call',
            symbols: ['charge'],
            consumerFiles: ['src/pay.ts'],
            providerFiles: ['src/charge.ts'],
          },
          {
            consumerRepo: 'shop/checkout',
            providerRepo: 'shop/contracts',
            kind: 'schema',
            symbols: ['Order'],
            consumerFiles: ['src/pay.ts'],
            providerFiles: ['schema/order.json'],
          },
        ],
      },
      { systemName: 'shop' },
    );
    const view = viewArchitecture(model);
    const labels = view.edges.map(
      (edge) =>
        `${edge.source.split('.').slice(-2).join('.')} ${edge.label} ${edge.target.split('.').slice(-2).join('.')}`,
    );
    expect(view.edges.filter((edge) => edge.kind === 'http')[0]?.label).toBe('HTTP request');
    expect(view.edges.filter((edge) => edge.kind === 'event')[0]?.label).toBe(
      'subscribes to events',
    );
    expect(view.edges.filter((edge) => edge.kind === 'call')[0]?.label).toBe('calls');
    expect(view.edges.filter((edge) => edge.kind === 'schema')[0]?.label).toBe('validates schema');
    expect(labels.length).toBe(4);
    expect(validateArchitectureExplorer(model)).toEqual([]);

    const checkout = nodeNamed(model, 'shop/checkout');
    const checkoutView = viewArchitecture(model, checkout.fqn);
    expect(checkoutView.upstream.map((entry) => entry.repo).sort()).toEqual([
      'shop/contracts',
      'shop/events',
      'shop/payments',
    ]);
    expect(checkoutView.downstream.map((entry) => entry.repo)).toEqual(['shop/web']);
  });

  it('refuses an unknown scope rather than inventing one', () => {
    const model = built();
    expect(() => viewArchitecture(model, 'system.none')).toThrow(/unknown architecture scope/);
  });
});

describe('validation refuses a broken model instead of rendering it', () => {
  type MutableNode = { -readonly [K in keyof ArchitectureNode]: ArchitectureNode[K] };
  function broken(
    mutate: (
      nodes: MutableNode[],
      model: {
        relations: {
          id: string;
          source: string;
          target: string;
          kind: string;
          evidence: unknown[];
        }[];
      },
    ) => void,
  ): string[] {
    const source = built();
    const nodes = structuredClone(source.nodes) as MutableNode[];
    const relations = structuredClone(source.relations) as unknown as {
      id: string;
      source: string;
      target: string;
      kind: string;
      evidence: unknown[];
    }[];
    mutate(nodes, { relations });
    const corrupted = { ...source, nodes, relations } as unknown as ArchitectureExplorer;
    return validateArchitectureExplorer(corrupted).map((issue) => issue.code);
  }

  it.each([
    [
      'invalid-fqn',
      (nodes: MutableNode[]) => {
        (nodes[0] as { fqn: string }).fqn = 'not a valid fqn';
      },
    ],
    [
      'duplicate-fqn',
      (nodes: MutableNode[]) => {
        nodes.push({ ...nodes[0]! });
      },
    ],
    [
      'duplicate-id',
      (nodes: MutableNode[]) => {
        (nodes[1] as { id: string }).id = nodes[0]!.id;
      },
    ],
    [
      'id-mismatch',
      (nodes: MutableNode[]) => {
        (nodes[1] as { id: string }).id = 'n0000000000000000';
      },
    ],
    [
      'undeclared-kind',
      (nodes: MutableNode[]) => {
        (nodes[1] as { kind: string }).kind = 'database';
      },
    ],
    [
      'dangling-parent',
      (nodes: MutableNode[]) => {
        (nodes[1] as { parent: string | null }).parent = 'system.missing';
      },
    ],
    [
      'containment-cycle',
      (nodes: MutableNode[]) => {
        (nodes[0] as { parent: string | null }).parent = nodes[1]!.fqn;
      },
    ],
    [
      'invalid-level',
      (nodes: MutableNode[]) => {
        (nodes[1] as { level: string }).level = 'symbol';
      },
    ],
  ])('reports %s for a corrupted node', (code, mutateNodes) => {
    expect(broken((nodes) => mutateNodes(nodes))).toContain(code);
  });

  it.each([
    [
      'undeclared-relation-kind',
      (_nodes: MutableNode[], model: { relations: { kind: string }[] }) => {
        model.relations[0]!.kind = 'ftp';
      },
    ],
    [
      'dangling-relation',
      (_nodes: MutableNode[], model: { relations: { source: string }[] }) => {
        model.relations[0]!.source = 'system.none';
      },
    ],
    [
      'missing-evidence',
      (_nodes: MutableNode[], model: { relations: { evidence: unknown[] }[] }) => {
        model.relations[0]!.evidence = [];
      },
    ],
    [
      'id-mismatch',
      (_nodes: MutableNode[], model: { relations: { id: string }[] }) => {
        model.relations[0]!.id = 'e000000000000000';
      },
    ],
  ])('reports %s for a corrupted relation', (code, mutateRelation) => {
    expect(broken((nodes, model) => mutateRelation(nodes, model))).toContain(code);
  });
});

describe('layout is deterministic and keeps nodes of a view inside the canvas', () => {
  it('lays repositories in dependency columns without overlap', () => {
    const model = buildArchitectureExplorer(
      {
        edges: [
          {
            consumerRepo: 'shop/web',
            providerRepo: 'shop/checkout',
            kind: 'http',
            symbols: ['checkout'],
            consumerFiles: ['src/app.ts'],
            providerFiles: ['src/api.ts'],
          },
          {
            consumerRepo: 'shop/checkout',
            providerRepo: 'shop/db',
            kind: 'call',
            symbols: ['query'],
            consumerFiles: ['src/api.ts'],
            providerFiles: ['src/db.ts'],
          },
        ],
      },
      { systemName: 'shop' },
    );
    const view = viewArchitecture(model);
    const layout = layoutArchitectureView(view);
    expect(layout).toEqual(layoutArchitectureView(view));
    expect(layout.columns).toBe(3);
    expect(layout.width).toBeGreaterThan(0);
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    for (const left of layout.nodes) {
      for (const right of layout.nodes) {
        if (left.fqn === right.fqn) continue;
        const overlaps =
          left.x < right.x + right.width &&
          left.x + left.width > right.x &&
          left.y < right.y + right.height &&
          left.y + left.height > right.y;
        expect(overlaps).toBe(false);
      }
    }
    const provider = layout.nodes.find((node) => node.fqn.includes('shop.db'));
    const consumer = layout.nodes.find((node) => node.fqn.includes('shop.web'));
    expect(provider?.column).toBe(0);
    expect(consumer?.column).toBeGreaterThan(provider?.column ?? -1);
  });

  it('terminates on a dependency cycle and still bounds the canvas', () => {
    const model = buildArchitectureExplorer(
      {
        edges: [
          {
            consumerRepo: 'a/x',
            providerRepo: 'a/y',
            kind: 'call',
            symbols: ['one'],
            consumerFiles: ['src/a.ts'],
            providerFiles: ['src/b.ts'],
          },
          {
            consumerRepo: 'a/y',
            providerRepo: 'a/x',
            kind: 'call',
            symbols: ['two'],
            consumerFiles: ['src/b.ts'],
            providerFiles: ['src/a.ts'],
          },
        ],
      },
      { systemName: 'a' },
    );
    const layout = layoutArchitectureView(viewArchitecture(model));
    expect(layout.nodes).toHaveLength(2);
    expect(layout.columns).toBeLessThanOrEqual(2);
    expect(Number.isFinite(layout.width)).toBe(true);
  });
});

describe('the rendered SPA is one self-contained clickable document with every drill-down view', () => {
  it('embeds every scope view and carries no external resource reference', () => {
    const model = built();
    const html = renderArchitectureExplorerHtml(model);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    // The only URL in the page is the SVG namespace identifier; strip it before asserting self-containment.
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).toContain('const DATA =');
    const match = /const DATA = (.*?);\n/s.exec(html);
    if (match === null) throw new Error('expected embedded data');
    const data = decodeArchitecturePayload(
      JSON.parse(match[1] as string) as ArchitectureExplorerPayload,
    );
    expect(data.explorer.title).toBe('Pallets workspace architecture');
    expect(data.explorer.validationIssues).toBe(0);
    for (const node of model.nodes) {
      expect(data.views[node.fqn]).toBeDefined();
    }
    expect(data.views[model.root]?.view.scope).toBe(model.root);
    expect(data.views[model.root]?.view.edges[0]?.evidence.length).toBeGreaterThan(0);
    expect(html).toContain('Architecture explorer');
    expect(html).toContain('data-drill');
    expect(html).toContain('Upstream');
    expect(html).toContain('Downstream');
    // The page carries the walkthrough: a five-stage panorama and the interactive viewer over the system view.
    expect(html).toContain('data-panorama');
    expect(html).toContain('data-panorama-stage="4"');
    expect(html).toContain('data-viewer');
    expect(html).toContain('data-viewer-action="next"');
    expect(html).toContain('data-viewer-action="export-svg"');
  });

  it('escapes hostile titles and names so no script can break out of the data block', () => {
    const model = built();
    const html = renderArchitectureExplorerHtml(model, {
      title: 'A </script><script>alert(1)</script> title',
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('\\u003c/script>');
    expect(html).toContain('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('renders an explicit title option and reports validation issues in the payload', () => {
    const model = built();
    const html = renderArchitectureExplorerHtml(model, { title: 'Custom title' });
    expect(html).toContain('<title>Custom title</title>');
    expect(html).toContain('Custom title');
    // Script bodies are JavaScript (`typeof x === 'undefined'`), so check the markup before the first script only.
    const firstScript = html.indexOf('<script');
    expect(firstScript).toBeGreaterThan(0);
    expect(html.slice(0, firstScript)).not.toContain('undefined');
  });

  it('ships the five-stage panorama and the interactive viewer inside the 400 KB page budget', () => {
    const model = built();
    const html = renderArchitectureExplorerHtml(model, { title: 'Walkthrough page' });
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThanOrEqual(ARCHITECTURE_EXPLORER_HTML_BUDGET);
    expect(html).toContain('data-panorama');
    expect(html).toContain('data-stages="5"');
    expect(html).toContain('Panorama — the same workspace in five stages');
    expect(html.match(/data-panorama-stage=/g) ?? []).toHaveLength(5);
    expect(html).toContain('data-viewer');
    expect(html.match(/data-viewer-action=/g) ?? []).toHaveLength(14);
    expect(html).toContain('The workspace as an interactive diagram');
    const withoutWalkthrough = renderArchitectureExplorerHtml(model, {
      title: 'Walkthrough page',
      walkthrough: false,
    });
    expect(Buffer.byteLength(withoutWalkthrough, 'utf8')).toBeLessThan(
      Buffer.byteLength(html, 'utf8'),
    );
    expect(withoutWalkthrough).not.toContain('data-panorama');
    expect(withoutWalkthrough).not.toContain('data-viewer');
    expect(withoutWalkthrough).not.toContain('Panorama — the same workspace');
  });
});

describe('edge-case topology inputs stay deterministic and covered', () => {
  it('sanitizes hostile segments, falls back on missing files/symbols, and tolerates same-repo edges', () => {
    const topology: CrossRepoTopologyLike = {
      edges: [
        {
          consumerRepo: '9-svc/under_score',
          providerRepo: 'x/y',
          kind: 'http',
          symbols: [''],
          consumerFiles: [],
          providerFiles: [],
        },
        {
          consumerRepo: '9-svc/under_score',
          providerRepo: 'x/y',
          kind: 'http',
          symbols: [''],
          consumerFiles: [],
          providerFiles: [],
        },
        {
          consumerRepo: 'x/y',
          providerRepo: 'x/y',
          kind: 'call',
          symbols: [],
          consumerFiles: ['root-file.txt'],
          providerFiles: ['/root-file.txt'],
        },
        {
          consumerRepo: 'x/',
          providerRepo: 'x/y',
          kind: 'call',
          symbols: ['fn'],
          consumerFiles: ['src/entry.ts'],
          providerFiles: ['src/lib.ts'],
        },
      ],
    };
    const model = buildArchitectureExplorer(topology);
    expect(model.title).toBe('workspace architecture');
    expect(validateArchitectureExplorer(model)).toEqual([]);
    const fqns = model.nodes.map((node) => node.fqn);
    expect(fqns.every((fqn) => /^[A-Za-z0-9_.-]+$/.test(fqn))).toBe(true);
    expect(fqns.some((fqn) => fqn.includes('repo.s9-svc.under_5f_score'))).toBe(true);
    expect(model.relations.every((relation) => relation.symbols.length > 0)).toBe(true);
    expect(model.relations.filter((relation) => relation.symbols[0] === '(module)').length).toBe(2);
    expect(model.relations.some((relation) => relation.evidence.length === 1)).toBe(true);
    expect(fqns.some((fqn) => fqn.includes('repo.x.unnamed'))).toBe(true);
    const view = viewArchitecture(model);
    expect(view.edges.every((edge) => edge.source !== edge.target)).toBe(true);
    const sameRepo = model.nodes.find((node) => node.fqn.endsWith('repo.x.y'));
    expect(sameRepo).toBeDefined();
  });

  it('reports an undeclared level and renders a model with issues instead of hiding them', () => {
    const model = built();
    const corrupted = {
      ...model,
      nodes: model.nodes.map((node, index) =>
        index === 1 ? ({ ...node, level: 'bogus' } as unknown as ArchitectureNode) : node,
      ),
    } as unknown as ArchitectureExplorer;
    expect(validateArchitectureExplorer(corrupted).map((issue) => issue.code)).toContain(
      'invalid-level',
    );
    const withIssue = {
      ...model,
      relations: model.relations.map((relation, index) =>
        index === 0 ? { ...relation, evidence: [] } : relation,
      ),
    } as unknown as ArchitectureExplorer;
    const html = renderArchitectureExplorerHtml(withIssue);
    expect(html).toContain('1 issues');
  });

  it('shows a provider-side symbol leaf with downstream incident facts', () => {
    const model = built();
    const werkzeug = nodeNamed(model, 'pallets/werkzeug');
    const repoView = viewArchitecture(model, werkzeug.fqn);
    const external = repoView.nodes.find((node) => node.name === 'pallets/flask');
    expect(external?.external).toBe(true);
    expect(repoView.downstream.map((entry) => entry.repo)).toContain('pallets/flask');
    const symbols = model.nodes.filter(
      (node) => node.kind === 'symbol' && node.fqn.includes('repo.pallets.werkzeug'),
    );
    expect(symbols.length).toBeGreaterThan(0);
    const leaf = viewArchitecture(model, symbols[0]!.fqn);
    expect(leaf.incident.some((entry) => entry.direction === 'downstream')).toBe(true);
  });
});
