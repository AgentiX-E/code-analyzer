import { describe, expect, it } from 'vitest';

import { layoutDiagram } from '../diagram/layout.js';
import { compileDiagram, type DiagramInput, type DiagramSpec } from '../diagram/spec.js';
import { THEMES, renderDiagramSvg } from '../diagram/svg.js';
import {
  VIEWER_ACTIONS,
  VIEWER_KEYS,
  VIEWER_KEY_HELP,
  VIEWER_SCRIPT_BUDGET,
  elementSteps,
  embedJson,
  renderDiagramViewer,
  viewerControlsHtml,
  viewerData,
  viewerKinds,
  viewerScript,
  viewerSideHtml,
  viewerStylesheet,
} from '../diagram/viewer.js';

function input(overrides: Partial<DiagramInput> = {}): DiagramInput {
  return {
    type: 'dependency',
    title: 'Order flow',
    nodes: [
      {
        id: 'a',
        label: 'gateway',
        kind: 'module',
        evidence: [{ filePath: 'src/gateway.ts', line: 3 }],
      },
      {
        id: 'b',
        label: 'orders <main>',
        kind: 'file',
        evidence: [
          { filePath: 'src/orders.ts', line: 7 },
          { filePath: 'src/orders.ts', line: 19 },
        ],
      },
      { id: 'c', label: 'billing', kind: 'file', evidence: [] },
    ],
    edges: [
      { from: 'a', to: 'b', kind: 'call', label: 'calls', evidence: [], count: 3 },
      { from: 'b', to: 'c', kind: 'call', evidence: [], count: 2 },
    ],
    ...overrides,
  };
}

function specOf(overrides: Partial<DiagramInput> = {}): DiagramSpec {
  return compileDiagram(input(overrides));
}

describe('viewer data', () => {
  it('records the first step each element appears in, first step wins', () => {
    const spec = specOf();
    const first = elementSteps(spec);
    expect(first['a']).toBe(1);
    expect(first['b']).toBeGreaterThan(1);
    // An edge appears on the first step where both of its endpoints are visible.
    expect(first['a->b:call']).toBe(first['b']);
    expect(first['c']).toBeGreaterThan(1);
    // An element listed again by a later cumulative step keeps its first step.
    const repeated = elementSteps({
      ...spec,
      steps: [
        { index: 1, title: 'one', nodeIds: ['a'], edgeIds: [], caption: 'a' },
        { index: 2, title: 'two', nodeIds: ['a', 'b'], edgeIds: ['a->b:call'], caption: 'a b' },
      ],
    });
    expect(repeated['a']).toBe(1);
    expect(repeated['b']).toBe(2);
  });

  it('builds nodes with their boxes and evidence, edges with their labels and both themes', () => {
    const spec = specOf();
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const data = viewerData(spec, layout);
    expect(data.title).toBe('Order flow');
    expect(data.type).toBe('dependency');
    expect(data.steps).toBe(spec.steps.length);
    expect(data.startStep).toBe(1);
    expect(data.theme).toBe('paper');
    expect(data.themes.paper).toEqual(THEMES.paper);
    expect(data.themes.ink).toEqual(THEMES.ink);
    expect(data.nodes.map((node) => node.label)).toEqual(['gateway', 'orders <main>', 'billing']);
    const orders = data.nodes.find((node) => node.id === 'b');
    expect(orders?.evidence).toEqual([
      { filePath: 'src/orders.ts', line: 7 },
      { filePath: 'src/orders.ts', line: 19 },
    ]);
    expect(orders?.width).toBe(140);
    expect(orders?.height).toBe(44);
    expect(data.nodes.find((node) => node.id === 'c')?.evidence).toEqual([]);
    expect(data.edges).toEqual([
      { id: 'a->b:call', from: 'a', to: 'b', kind: 'call', label: 'calls' },
      { id: 'b->c:call', from: 'b', to: 'c', kind: 'call', label: 'call ×2' },
    ]);
    expect(data.elementStep).toEqual(elementSteps(spec));
    expect(data.width).toBe(layout.width + 140 + 48);
    expect(data.height).toBe(layout.height + 44 + 48);
  });

  it('clamps the start step, accepts an explicit theme and an explicit element step map', () => {
    const spec = specOf();
    const layout = layoutDiagram(spec.nodes, spec.edges);
    expect(viewerData(spec, layout, { step: 0 }).startStep).toBe(1);
    expect(viewerData(spec, layout, { step: 99 }).startStep).toBe(spec.steps.length);
    expect(viewerData(spec, layout, { step: 2.9 }).startStep).toBe(2);
    expect(viewerData(spec, layout, { theme: 'ink' }).theme).toBe('ink');
    expect(viewerData(spec, layout, { elementStep: { a: 4 } }).elementStep).toEqual({ a: 4 });
  });

  it('names a single-kind edge after its kind and folds kind-less edges to the plain kind', () => {
    const spec = specOf({
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: [] }],
    });
    const layout = layoutDiagram(spec.nodes, spec.edges);
    expect(viewerData(spec, layout).edges[0]?.label).toBe('import');
  });

  it('lists the distinct kinds in first-seen order', () => {
    const spec = specOf();
    const data = viewerData(spec, layoutDiagram(spec.nodes, spec.edges));
    expect(viewerKinds(data)).toEqual(['module', 'file']);
  });
});

describe('viewer markup', () => {
  it('embeds JSON that cannot close the script element and escapes the line separators', () => {
    expect(embedJson({ a: '</script>' })).toBe('{"a":"\\u003c/script>"}');
    expect(embedJson('a\u2028b\u2029c')).toBe('"a\\u2028b\\u2029c"');
  });

  it('renders every declared action once, with the lens options and a live step status', () => {
    const spec = specOf();
    const data = viewerData(spec, layoutDiagram(spec.nodes, spec.edges));
    const html = viewerControlsHtml(data);
    const actions = [...html.matchAll(/data-viewer-action="([^"]+)"/gu)].map((match) => match[1]);
    expect(actions).toEqual([...VIEWER_ACTIONS]);
    expect(html).toContain('<option value="all">All kinds</option>');
    expect(html).toContain('<option value="module">module (1)</option>');
    expect(html).toContain('<option value="file">file (2)</option>');
    expect(html).toContain('Step 1 of ');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-viewer-lens-count');
    expect(html).toContain('data-viewer-route');
    expect(html).toContain('aria-label="Previous step"');
  });

  it('escapes labels and kinds in the minimap and the embedded payload', () => {
    const spec = specOf({
      nodes: [
        {
          id: 'a',
          label: '</script><x>',
          kind: 'mo"dule',
          evidence: [{ filePath: 'a.ts', line: 1 }],
        },
        { id: 'b', label: 'b', kind: 'file', evidence: [] },
      ],
      edges: [{ from: 'a', to: 'b', kind: 'call', evidence: [] }],
    });
    const data = viewerData(spec, layoutDiagram(spec.nodes, spec.edges));
    const html = viewerSideHtml(data);
    expect(html).toContain('data-map-id="a"');
    expect(html).not.toContain('</script><x>');
    expect(html).toContain('\\u003c/script>\\u003cx>');
    expect(
      html.replace(/<script type="application\/json" data-viewer-data>.*<\/script>/su, ''),
    ).not.toContain('<script');
    expect(html).toContain('data-viewer-passport');
    expect(html).toContain('data-viewer-export');
    expect(html).toContain('hidden');
    expect(html).toContain('data-viewer-view');
  });

  it('renders the viewer with the one SVG renderer, a caption and byte-identical output twice', () => {
    const spec = specOf();
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const first = renderDiagramViewer(spec, layout, { step: 2, theme: 'ink' });
    const again = renderDiagramViewer(spec, layout, { step: 2, theme: 'ink' });
    expect(first.html).toBe(again.html);
    expect(first.css).toBe(viewerStylesheet());
    expect(first.script).toBe(viewerScript());
    expect(first.data).toEqual(viewerData(spec, layout, { step: 2, theme: 'ink' }));
    expect(first.html).toContain('class="diagram-viewer"');
    expect(first.html).toContain('data-steps="');
    expect(first.html).toContain('data-step="2"');
    expect(first.html).toContain('data-theme="ink"');
    expect(first.html).toContain('data-motion="reveal"');
    expect(first.html).toContain('<title>Order flow</title>');
    expect(first.html).toContain(renderDiagramSvg(spec, layout, { theme: 'ink' }));
    expect(first.html).toContain('<figcaption>3 nodes and 2 edges · ');
    expect(first.html).toContain('click a node for its passport</figcaption>');
  });

  it('takes a custom caption and escapes it', () => {
    const spec = specOf();
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const rendered = renderDiagramViewer(spec, layout, {
      caption: 'a < b & c > d',
      step: 99,
    });
    expect(rendered.html).toContain('<figcaption>a &lt; b &amp; c &gt; d</figcaption>');
    expect(rendered.html).toContain(`data-step="${String(spec.steps.length)}"`);
    expect(rendered.html).toContain('data-motion="reveal"');
  });
});

describe('viewer stylesheet and script', () => {
  it('keeps the end frame for print and reduced motion and stills every animation under Still', () => {
    const css = viewerStylesheet();
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media print');
    expect(css).toContain('.diagram-viewer[data-still="true"] *');
    expect(css).toContain('opacity:1!important');
    expect(css).toContain('.viewer-stage .is-focus rect');
    expect(css).toContain('.viewer-map-view');
  });

  it('ships one inline script under budget with every action, every key and no network call', () => {
    const script = viewerScript();
    expect(script.length).toBeLessThanOrEqual(VIEWER_SCRIPT_BUDGET);
    expect(viewerScript()).toBe(script);
    for (const action of VIEWER_ACTIONS) {
      expect(script, action).toContain(`'${action}'`);
    }
    for (const key of VIEWER_KEYS) {
      expect(script, key).toContain(key);
    }
    expect(script).toContain('prefers-reduced-motion');
    expect(script).toContain('requestFullscreen');
    expect(script).toContain('toDataURL');
    expect(script).toContain('metadata');
    // The only URL is the SVG namespace identifier, which is not a request.
    expect(script.replace(/http:\/\/www\.w3\.org\/2000\/svg/gu, '')).not.toMatch(/https?:\/\//u);
    expect(script).not.toContain('fetch(');
    expect(script).not.toContain('XMLHttpRequest');
    expect(script).not.toContain('eval(');
    expect(script).not.toContain('import(');
    expect(VIEWER_KEY_HELP).toContain('Space play/pause');
    expect(VIEWER_KEY_HELP).toContain('T theme');
  });
});
