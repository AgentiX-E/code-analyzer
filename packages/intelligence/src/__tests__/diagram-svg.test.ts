import { describe, expect, it } from 'vitest';

import { layoutDiagram } from '../diagram/layout.js';
import { compileDiagram, type DiagramInput } from '../diagram/spec.js';
import {
  TEXT_PAIRS,
  THEMES,
  contrastRatio,
  escapeXml,
  relativeLuminance,
  renderDiagramSvg,
} from '../diagram/svg.js';

function input(overrides: Partial<DiagramInput> = {}): DiagramInput {
  return {
    type: 'dependency',
    title: 'Order flow',
    nodes: [
      { id: 'a', label: 'gateway', kind: 'module', evidence: [] },
      { id: 'b', label: 'orders', kind: 'file', evidence: [] },
      { id: 'c', label: 'billing', kind: 'file', evidence: [] },
    ],
    edges: [
      { from: 'a', to: 'b', kind: 'call', label: 'calls', evidence: [], count: 3 },
      { from: 'b', to: 'c', kind: 'call', evidence: [], count: 2 },
    ],
    ...overrides,
  };
}

describe('theme tokens and contrast', () => {
  it('has paper-matching relative luminance at the extremes', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('meets 4.5:1 for every text pair and 3:1 for every boundary in both themes', () => {
    for (const theme of ['paper', 'ink'] as const) {
      const tokens = THEMES[theme];
      for (const [foreground, background] of TEXT_PAIRS) {
        const ratio = contrastRatio(tokens[foreground], tokens[background]);
        expect(ratio, `${theme}:${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(tokens.line, tokens.paper)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(tokens.line, tokens.surface)).toBeGreaterThanOrEqual(3);
    }
  });

  it('escapes the five XML significant characters', () => {
    expect(escapeXml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&apos;');
    expect(escapeXml('plain')).toBe('plain');
  });
});

describe('SVG renderer', () => {
  it('renders a deterministic end frame with title, description, nodes, edges and no script', () => {
    const spec = compileDiagram(input());
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const svg = renderDiagramSvg(spec, layout);
    const again = renderDiagramSvg(spec, layout);
    expect(svg).toBe(again);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('<title>Order flow</title>');
    expect(svg).toContain(
      'dependency diagram &quot;Order flow&quot; with 3 nodes and 2 edges; step 3 of 3',
    );
    expect(svg).toContain('data-theme="paper"');
    expect(svg).toContain('data-motion="reveal"');
    expect(svg).not.toContain('<script');
    expect(svg).toContain('data-id="a"');
    expect(svg).toContain('data-id="a-&gt;b:call"');
    expect(svg).toContain('class="node kind-module"');
    expect(svg).toContain('>gateway</text>');
    expect(svg).toContain('>calls</text>');
    expect(svg).toContain('>call ×2</text>');
    expect(svg).toContain('marker-end="url(#arrow)"');
  });

  it('hides nodes and edges not yet revealed by the requested step', () => {
    const spec = compileDiagram(input());
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const first = renderDiagramSvg(spec, layout, { step: 1 });
    expect(first).toContain(
      'data-id="a" data-kind="module" data-layer="0" data-order="0" style="opacity:1"',
    );
    expect(first).toContain(
      'data-id="b" data-kind="file" data-layer="1" data-order="0" style="opacity:0"',
    );
    expect(first).toContain(
      'data-id="a-&gt;b:call" data-from="a" data-to="b" data-kind="call" data-step="3" style="opacity:0"',
    );
    const clampedLow = renderDiagramSvg(spec, layout, { step: 0 });
    expect(clampedLow).toBe(first);
    const clampedHigh = renderDiagramSvg(spec, layout, { step: 99 });
    expect(clampedHigh).toBe(renderDiagramSvg(spec, layout));
    const middle = renderDiagramSvg(spec, layout, { step: 2 });
    expect(middle).toContain(
      'data-id="b" data-kind="file" data-layer="1" data-order="0" style="opacity:1"',
    );
    expect(middle).toContain(
      'data-id="b-&gt;c:call" data-from="b" data-to="c" data-kind="call" data-step="3" style="opacity:0"',
    );
  });

  it('switches to the ink palette and keeps labels legible when a label is long or a kind has spaces', () => {
    const spec = compileDiagram(
      input({
        nodes: [
          {
            id: 'a',
            label: 'a very long service name that must be shortened',
            kind: 'data source',
            evidence: [],
          },
        ],
        edges: [],
        motion: 'trace',
      }),
    );
    const layout = layoutDiagram(spec.nodes, spec.edges);
    const svg = renderDiagramSvg(spec, layout, { theme: 'ink' });
    expect(svg).toContain('data-theme="ink"');
    expect(svg).toContain(`--paper:${THEMES.ink.paper}`);
    expect(svg).toContain('class="node kind-datasource"');
    expect(svg).toContain('a very long service…');
    expect(svg).toContain('data-motion="trace"');
    expect(svg).toContain('1 nodes and 0 edges; step 1 of 1');
  });

  it('routes an edge between nodes in the same layer above the boxes', () => {
    const spec = compileDiagram(
      input({
        nodes: [
          { id: 'a', label: 'a', kind: 'file', level: 0, evidence: [] },
          { id: 'b', label: 'b', kind: 'file', level: 0, evidence: [] },
        ],
        edges: [{ from: 'a', to: 'b', kind: 'uses', evidence: [] }],
      }),
    );
    const layout = layoutDiagram(spec.nodes, spec.edges);
    expect(layout.positions['a']?.layer).toBe(0);
    expect(layout.positions['b']?.layer).toBe(0);
    const svg = renderDiagramSvg(spec, layout);
    expect(svg).toContain('M 94 24 C 94 10, 94 10, 94 108');
    expect(svg).toContain('>uses</text>');
  });
});
