// @code-analyzer — panorama scene and fragment (R-395)
//
// The panorama is one scene with five stages (system, repositories, modules, files, symbols) that share one
// coordinate space and one set of node ids; the camera moves over that scene, autoplay and the rail step it, and
// `#stage=` survives a reload. These tests pin the units as facts derived from the architecture model, the row and
// node budgets, the deterministic build, and the self-contained fragment (no network, script under budget).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  PANORAMA_CAMERA_EASE,
  PANORAMA_CAMERA_MS,
  PANORAMA_DWELL_MS,
  PANORAMA_ELEMENT_BUDGET,
  PANORAMA_NODE_BUDGET,
  PANORAMA_ROW_LIMIT,
  PANORAMA_SCRIPT_BUDGET,
  PANORAMA_STAGE_COUNT,
  PANORAMA_STAGE_LABELS,
  buildArchitectureExplorer,
  buildPanorama,
  panoramaScript,
  panoramaStylesheet,
  renderDiagramPanorama,
  viewArchitecture,
  type ArchitectureExplorer,
  type ArchitectureNode,
  type ArchitectureRelation,
  type CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const fixture = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json'), 'utf8'),
) as { topology: CrossRepoTopologyLike };

function workspace(): ArchitectureExplorer {
  return buildArchitectureExplorer(fixture.topology, {
    systemName: 'pallets',
    title: 'Pallets workspace architecture',
    commit: '0123456789abcdef0123456789abcdef01234567',
  });
}

function syntheticRepositories(count: number): ArchitectureExplorer {
  const edges = Array.from({ length: count }, (_, i) => ({
    consumerRepo: `org/app${String(i)}`,
    providerRepo: `org/lib${String(i)}`,
    kind: 'import' as const,
    symbols: [`sym${String(i)}`],
    consumerFiles: [`src/a${String(i)}.ts`],
    providerFiles: [`src/b${String(i)}.ts`],
  }));
  return buildArchitectureExplorer({ edges }, { systemName: 'org', title: 'Synthetic workspace' });
}

function embeddedData(html: string): unknown {
  const match = /<script type="application\/json" data-panorama-data>([\s\S]*?)<\/script>/.exec(
    html,
  );
  if (match === null) throw new Error('no embedded panorama data');
  return JSON.parse(match[1] as string) as unknown;
}

describe('the panorama scene', () => {
  it('lays five stages over the real two-repository workspace from system to one symbol', () => {
    const model = workspace();
    const panorama = buildPanorama(model);
    expect(panorama.stages).toHaveLength(PANORAMA_STAGE_COUNT);
    expect(panorama.stages.map((stage) => stage.label)).toEqual([...PANORAMA_STAGE_LABELS]);
    expect(panorama.stages.map((stage) => stage.index)).toEqual([0, 1, 2, 3, 4]);
    expect(panorama.stages.map((stage) => stage.level)).toEqual([
      'system',
      'repository',
      'package',
      'file',
      'symbol',
    ]);
    expect(panorama.focusPath).toHaveLength(PANORAMA_STAGE_COUNT);
    const byFqn = new Map(model.nodes.map((node) => [node.fqn, node]));
    for (let i = 1; i < panorama.focusPath.length; i += 1) {
      const child = byFqn.get(panorama.focusPath[i] as string);
      expect(child?.parent).toBe(panorama.focusPath[i - 1]);
    }
    const byId = new Map(panorama.nodes.map((node) => [node.id, node]));
    expect(byId.size).toBe(panorama.nodes.length);
    expect(panorama.nodes.length).toBeLessThanOrEqual(PANORAMA_NODE_BUDGET);
    for (const node of panorama.nodes) {
      expect(node.stage).toBeGreaterThanOrEqual(0);
      expect(node.stage).toBeLessThanOrEqual(PANORAMA_STAGE_COUNT - 1);
      expect(node.width).toBeGreaterThan(0);
      expect(node.height).toBeGreaterThan(0);
    }
    for (const edge of panorama.edges) {
      expect(byId.has(edge.from)).toBe(true);
      expect(byId.has(edge.to)).toBe(true);
      expect(edge.stage).toBeGreaterThanOrEqual(0);
      expect(edge.stage).toBeLessThanOrEqual(PANORAMA_STAGE_COUNT - 1);
      expect(edge.stage).toBe(
        Math.min(
          PANORAMA_STAGE_COUNT - 1,
          Math.max(
            byId.get(edge.from)?.stage ?? 0,
            byId.get(edge.to)?.stage ?? 0,
            edge.containment ? 0 : edge.stage,
          ),
        ),
      );
    }
    for (let index = 1; index < panorama.stages.length; index += 1) {
      expect(panorama.stages[index]?.nodes).toBeGreaterThanOrEqual(
        panorama.stages[index - 1]?.nodes ?? 0,
      );
      expect(panorama.stages[index]?.edges).toBeGreaterThanOrEqual(
        panorama.stages[index - 1]?.edges ?? 0,
      );
    }
    expect(panorama.stages[0]?.caption).toBe(
      '2 repositories · 77 relations · 1 cross-repository edge',
    );
    expect(panorama.stages[0]?.facts).toEqual(['2 repositories', '77 relations', '1 edge']);
    expect(panorama.stages[1]?.caption).toBe('pallets/flask holds 6 modules · 6 relations');
    expect(panorama.stages[2]?.caption).toBe(
      'examples/tutorial/flaskr holds 2 files · 2 relations',
    );
    expect(panorama.stages[3]?.caption).toBe('auth.py holds 2 symbols · 2 relations');
    expect(panorama.stages[4]?.caption).toBe(
      'check_password_hash calls security.py/check_password_hash',
    );
    expect(panorama.stages[4]?.facts).toEqual(['1 relation', '1 out · 0 in']);
  });

  it('keeps every camera inside the scene and moving toward what the stage reveals', () => {
    const panorama = buildPanorama(workspace());
    for (const stage of panorama.stages) {
      expect(stage.camera.x).toBeGreaterThanOrEqual(0);
      expect(stage.camera.y).toBeGreaterThanOrEqual(0);
      expect(stage.camera.width).toBeGreaterThan(0);
      expect(stage.camera.height).toBeGreaterThan(0);
      expect(stage.camera.x + stage.camera.width).toBeLessThanOrEqual(panorama.width);
      expect(stage.camera.y + stage.camera.height).toBeLessThanOrEqual(panorama.height);
    }
    const last = panorama.stages[4];
    const first = panorama.stages[0];
    expect(last?.camera.width).toBeGreaterThanOrEqual(first?.camera.width ?? 0);
    expect(last?.camera.height).toBeGreaterThanOrEqual(first?.camera.height ?? 0);
  });

  it('is deterministic and carries the camera, dwell and theme constants without asking a model', () => {
    const model = workspace();
    const one = buildPanorama(model);
    const two = buildPanorama(model);
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
    expect(one.title).toBe('Pallets workspace architecture — panorama');
    expect(one.cameraMs).toBe(PANORAMA_CAMERA_MS);
    expect(one.cameraEase).toBe(PANORAMA_CAMERA_EASE);
    expect(one.dwellMs).toBe(PANORAMA_DWELL_MS);
    expect(one.theme).toBe('paper');
    expect(one.hash).toBe(true);
    expect(Object.keys(one.themes).sort()).toEqual(['ink', 'paper']);
    const custom = buildPanorama(model, { title: 'Custom', theme: 'ink', hash: false });
    expect(custom.title).toBe('Custom');
    expect(custom.theme).toBe('ink');
    expect(custom.hash).toBe(false);
  });

  it('focuses any node by fqn and falls back to the spine for an unknown one', () => {
    const model = workspace();
    const defaultPath = buildPanorama(model).focusPath;
    const file = model.nodes.find(
      (node) => node.level === 'file' && node.children.length > 0,
    ) as ArchitectureNode;
    const focused = buildPanorama(model, { focus: file.fqn });
    expect(focused.focusPath).toHaveLength(4);
    expect(focused.focusPath[focused.focusPath.length - 1]).toBe(file.fqn);
    expect(focused.stages[4]?.caption).toContain('has no deeper level — this is a leaf file');
    expect(focused.stages[4]?.facts).toEqual(['leaf file']);
    const unknown = buildPanorama(model, { focus: 'system.nowhere' });
    expect(unknown.focusPath).toEqual(defaultPath);
    const rootOnly = buildPanorama(model, { focus: model.root });
    expect(rootOnly.focusPath).toEqual([model.root]);
  });

  it('keeps the scene bounded: a long row collapses to eight and the whole scene to 48 nodes', () => {
    expect(PANORAMA_ROW_LIMIT * (PANORAMA_STAGE_COUNT + 1)).toBe(PANORAMA_NODE_BUDGET);
    const panorama = buildPanorama(syntheticRepositories(12));
    expect(panorama.nodes.length).toBeLessThanOrEqual(PANORAMA_NODE_BUDGET);
    const clusters = panorama.nodes.filter((node) => node.kind === 'cluster');
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.label).toBe('+17 more');
    expect(panorama.stages[0]?.caption).toBe(
      '24 repositories · 12 relations · 12 cross-repository edges',
    );
    expect(panorama.nodes.filter((node) => node.depth === 1)).toHaveLength(PANORAMA_ROW_LIMIT);
    expect(panorama.nodes.filter((node) => node.onPath)).toHaveLength(5);
  });

  it('says a leaf has no deeper level instead of inventing a box', () => {
    const model = workspace();
    const root = model.nodes.find((node) => node.fqn === model.root) as ArchitectureNode;
    const repo = model.nodes.find((node) => node.parent === root.fqn) as ArchitectureNode;
    const truncated: ArchitectureExplorer = {
      ...model,
      nodes: [
        { ...root, children: [repo.fqn] },
        { ...repo, children: [] },
      ],
    };
    const panorama = buildPanorama(truncated, { focus: repo.fqn });
    expect(panorama.focusPath).toEqual([root.fqn, repo.fqn]);
    expect(panorama.stages[1]?.caption).toBe(
      'pallets/flask has no deeper level — this is a leaf repository',
    );
    expect(panorama.stages[1]?.facts).toEqual(['0 modules', '0 relations']);
    expect(panorama.stages[2]?.caption).toBe(
      'pallets/flask has no deeper level — this is a leaf repository',
    );
    expect(panorama.stages[4]?.caption).toBe('pallets/flask has no recorded relations');
    expect(panorama.stages[4]?.facts).toEqual(['0 relations']);
  });

  it('survives a malformed model: an unreadable view leaves the stage empty, a missing root every stage', () => {
    const model = workspace();
    const root = model.nodes.find((node) => node.fqn === model.root) as ArchitectureNode;
    const ghost = { ...model, nodes: [{ ...root, children: ['ghost'] }] } as ArchitectureExplorer;
    const ghosted = buildPanorama(ghost);
    expect(ghosted.stages[0]?.nodes).toBe(1);
    expect(ghosted.stages[0]?.edges).toBe(0);
    expect(ghosted.stages[0]?.caption).toBe(
      '1 repository · 77 relations · 0 cross-repository edges',
    );

    const empty = { ...model, root: 'missing', nodes: [], relations: [] } as ArchitectureExplorer;
    const missing = buildPanorama(empty);
    expect(missing.nodes).toHaveLength(0);
    expect(missing.edges).toHaveLength(0);
    expect(missing.focusPath).toEqual([]);
    expect(missing.stages.map((stage) => stage.caption)).toEqual(
      Array.from({ length: PANORAMA_STAGE_COUNT }, () => 'No scope at this stage'),
    );
    expect(missing.stages.map((stage) => stage.facts[0])).toEqual([
      'stage 1 of 5',
      'stage 2 of 5',
      'stage 3 of 5',
      'stage 4 of 5',
      'stage 5 of 5',
    ]);
    expect(missing.stages[0]?.camera).toEqual({
      x: 0,
      y: 0,
      width: missing.width,
      height: missing.height,
    });
  });

  it('keeps a numeric evidence line and defaults a missing one to line one', () => {
    const model = workspace();
    const root = model.nodes.find((node) => node.fqn === model.root) as ArchitectureNode;
    const withLines: ArchitectureExplorer = {
      ...model,
      nodes: [
        {
          ...root,
          evidence: [
            { repo: 'pallets/flask', path: 'src/flask/app.py' },
            { repo: 'pallets/flask', path: 'src/flask/cli.py', line: 7 },
          ],
        },
      ],
    };
    const panorama = buildPanorama(withLines, { focus: model.root });
    expect(panorama.nodes[0]?.evidence).toEqual([
      { filePath: 'pallets/flask:src/flask/app.py', line: 1 },
      { filePath: 'pallets/flask:src/flask/cli.py', line: 7 },
    ]);
  });

  it('picks a child deterministically when two siblings share a name', () => {
    const model = workspace();
    const root = model.nodes.find((node) => node.fqn === model.root) as ArchitectureNode;
    const sibling = (fqn: string, name: string): ArchitectureNode => ({
      ...root,
      id: fqn,
      fqn,
      name,
      kind: 'repository',
      level: 'repository',
      parent: root.fqn,
      children: [],
      evidence: [],
    });
    const crafted: ArchitectureExplorer = {
      ...model,
      nodes: [
        { ...root, children: ['system.x.b', 'system.x.a'] },
        sibling('system.x.a', 'same'),
        sibling('system.x.b', 'same'),
      ],
      relations: [],
    };
    const panorama = buildPanorama(crafted);
    expect(panorama.focusPath).toEqual([root.fqn, 'system.x.a']);
  });

  it('draws a leaf relation to a sibling symbol once and names its downstream callers', () => {
    const model = workspace();
    const leaf = model.nodes.find(
      (node) => node.fqn === buildPanorama(model).focusPath[4],
    ) as ArchitectureNode;
    const siblings = (
      model.nodes.find((node) => node.fqn === leaf.parent) as ArchitectureNode
    ).children
      .map((fqn) => model.nodes.find((node) => node.fqn === fqn) as ArchitectureNode)
      .filter((node) => node.fqn !== leaf.fqn);
    expect(siblings.length).toBeGreaterThan(0);
    const sibling = siblings[0] as ArchitectureNode;
    const template = model.relations[0] as ArchitectureRelation;
    const siblingRelation = {
      ...template,
      id: 'relation:sibling',
      source: leaf.fqn,
      target: sibling.fqn,
      symbols: [leaf.name],
    };
    const withRelation: ArchitectureExplorer = {
      ...model,
      relations: [...model.relations, siblingRelation],
    };
    const panorama = buildPanorama(withRelation);
    expect(panorama.nodes.filter((node) => node.id === sibling.fqn)).toHaveLength(1);
    expect(
      panorama.edges.filter((edge) => edge.from === leaf.fqn && edge.to === sibling.fqn),
    ).toHaveLength(1);

    const provider = model.nodes.find(
      (node) =>
        node.level === 'symbol' &&
        viewArchitecture(model, node.fqn).incident.some(
          (entry) => entry.direction === 'downstream' && entry.other !== node.fqn,
        ),
    ) as ArchitectureNode;
    const downstream = buildPanorama(model, { focus: provider.fqn });
    expect(downstream.stages[4]?.caption).toContain(`${provider.name} is called by `);
    expect(downstream.stages[4]?.facts[1]).toContain(' in');
  });

  it('qualifies the other side when the two symbols share a name, and leaves different names alone', () => {
    const model = workspace();
    const leaf = model.nodes.find(
      (node) => node.fqn === buildPanorama(model).focusPath[4],
    ) as ArchitectureNode;
    const relation = model.relations.find(
      (entry) => entry.source === leaf.fqn || entry.target === leaf.fqn,
    );
    expect(relation).toBeDefined();
    if (relation === undefined) return;
    const otherFqn = relation.source === leaf.fqn ? relation.target : relation.source;
    const renamed: ArchitectureExplorer = {
      ...model,
      nodes: model.nodes.map((node) =>
        node.fqn === otherFqn ? { ...node, name: 'another_symbol' } : node,
      ),
    };
    const panorama = buildPanorama(renamed);
    expect(panorama.stages[4]?.caption).toContain('another_symbol');
    expect(panorama.stages[4]?.caption).not.toContain(`/${'another_symbol'}`);
  });

  it('survives a relation to itself and a broken relation elsewhere in the model', () => {
    const model = workspace();
    const leaf = model.nodes.find(
      (node) => node.fqn === buildPanorama(model).focusPath[4],
    ) as ArchitectureNode;
    const template = model.relations[0] as ArchitectureRelation;
    const selfRelation = { ...template, id: 'relation:self', source: leaf.fqn, target: leaf.fqn };
    const selfModel: ArchitectureExplorer = {
      ...model,
      relations: [...model.relations, selfRelation],
    };
    const selfPanorama = buildPanorama(selfModel);
    expect(selfPanorama.stages[4]?.facts[1]).toBe('1 out · 0 in');

    const brokenRoot = { ...model, nodes: [] as readonly ArchitectureNode[] };
    const broken: ArchitectureExplorer = {
      ...model,
      nodes: model.nodes.map((node) =>
        node.parent === null ? { ...node, children: [...node.children, 'ghost'] } : node,
      ),
    };
    const brokenPanorama = buildPanorama(broken);
    expect(brokenPanorama.stages[0]?.nodes).toBe(3);
    expect(brokenPanorama.stages[0]?.edges).toBe(2);
    expect(buildPanorama(brokenRoot).stages).toHaveLength(PANORAMA_STAGE_COUNT);
  });

  it('falls back to no recorded relations when the leaf view cannot be read', () => {
    const model = workspace();
    const leaf = model.nodes.find(
      (node) => node.fqn === buildPanorama(model).focusPath[4],
    ) as ArchitectureNode;
    const broken: ArchitectureExplorer = {
      ...model,
      nodes: model.nodes.map((node) =>
        node.level === 'repository' ? { ...node, children: [...node.children, 'ghost'] } : node,
      ),
    };
    const panorama = buildPanorama(broken);
    expect(panorama.stages[4]?.caption).toBe(`${leaf.name} has no recorded relations`);
  });

  it('names both directions of a symbol relation and qualified names when the other end shares the name', () => {
    const model = workspace();
    const panorama = buildPanorama(model);
    const leaf = model.nodes.find((node) => node.fqn === panorama.focusPath[4]) as ArchitectureNode;
    const view = viewArchitecture(model, leaf.fqn);
    const upstream = view.incident.filter(
      (entry) => entry.direction === 'upstream' && entry.other !== leaf.fqn,
    );
    const downstream = view.incident.filter(
      (entry) => entry.direction === 'downstream' && entry.other !== leaf.fqn,
    );
    expect(upstream.length).toBeGreaterThan(0);
    expect(panorama.stages[4]?.caption).toContain(`${leaf.name} calls `);
    if (downstream.length > 0) {
      expect(panorama.stages[4]?.caption).toContain(`${leaf.name} is called by `);
    }
  });
});

describe('the panorama fragment', () => {
  it('renders the rail, controls, caption, scene and embedded data in one self-contained figure', () => {
    const model = workspace();
    const rendered = renderDiagramPanorama(model);
    expect(rendered.script).toBe(panoramaScript());
    expect(rendered.css).toBe(panoramaStylesheet());
    expect(rendered.html).toContain('data-panorama');
    expect(rendered.html).toContain('data-stages="5"');
    expect(rendered.html).toContain('tabindex="0"');
    expect(rendered.html).toContain('aria-label="Panorama stages"');
    for (let index = 0; index < PANORAMA_STAGE_COUNT; index += 1) {
      expect(rendered.html).toContain(`data-panorama-stage="${String(index)}"`);
      expect(rendered.html).toContain(`L${String(index)} ${PANORAMA_STAGE_LABELS[index]}`);
    }
    expect(rendered.html).toContain('data-panorama-action="prev"');
    expect(rendered.html).toContain('data-panorama-action="next"');
    expect(rendered.html).toContain('data-panorama-action="play"');
    expect(rendered.html).toContain('data-panorama-caption aria-live="polite"');
    expect(rendered.html).toContain('data-panorama-facts');
    expect(rendered.html).toContain('data-panorama-svg');
    expect(rendered.html).toContain('data-panorama-camera');
    expect(rendered.html).toContain('role="img"');
    expect(rendered.html).toContain('class="panorama-fact"');
    expect(rendered.html).toContain('aria-current="step"');
    expect(rendered.html).toContain('viewBox="0 0 ' + String(rendered.data.width));
    const data = embeddedData(rendered.html) as typeof rendered.data;
    expect(data).toEqual(rendered.data);
    expect(data.stages).toHaveLength(PANORAMA_STAGE_COUNT);
    const stripped = rendered.html.replaceAll('http://www.w3.org/2000/svg', '');
    expect(stripped).not.toMatch(/https?:\/\//);
    expect(rendered.html).not.toContain('<link');
    expect(rendered.html).not.toContain('<script src');
    const svgElements = (rendered.html.match(/<(?:rect|text|path|g|svg)\b/g) ?? []).length;
    expect(svgElements).toBeLessThanOrEqual(PANORAMA_ELEMENT_BUDGET);
  });

  it('keeps the inline script under budget and free of network, evaluation and imports', () => {
    const script = panoramaScript();
    const css = panoramaStylesheet();
    expect(script.length).toBeLessThanOrEqual(PANORAMA_SCRIPT_BUDGET);
    expect(script).not.toMatch(/https?:\/\//);
    expect(script).not.toMatch(/fetch\s*\(|XMLHttpRequest|eval\s*\(|\bimport\s*\(/);
    expect(script).toContain('hashchange');
    expect(script).toContain("'stage'");
    expect(script).toContain('ArrowLeft');
    expect(script).toContain('ArrowRight');
    expect(script).toContain('Pause');
    expect(script).toContain('prefers-reduced-motion');
    expect(script).toContain('setInterval');
    expect(css).toContain(
      `transition:transform ${String(PANORAMA_CAMERA_MS)}ms ${PANORAMA_CAMERA_EASE}`,
    );
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain('data-still="true"');
    expect(css).toContain('@media print');
    expect(css).not.toMatch(/https?:\/\//);
  });

  it('honours caption, theme, hash and label truncation options', () => {
    const model = syntheticRepositories(1);
    const long = {
      ...model,
      nodes: model.nodes.map((node) =>
        node.fqn === model.root
          ? { ...node, name: 'a-very-long-workspace-name-that-needs-truncation' }
          : node,
      ),
    };
    const rendered = renderDiagramPanorama(long, {
      caption: 'Read me first',
      theme: 'ink',
      hash: false,
    });
    expect(rendered.html).toContain('<figcaption>Read me first</figcaption>');
    expect(rendered.html).toContain('data-theme="ink"');
    expect(rendered.html).toContain('--paper:');
    expect(rendered.html).toContain('…');
    expect(rendered.html).toMatch(/>a-very-long-workspac…<\/text>/);
    const data = embeddedData(rendered.html) as typeof rendered.data;
    expect(data.hash).toBe(false);
    expect(data.theme).toBe('ink');
  });
});
