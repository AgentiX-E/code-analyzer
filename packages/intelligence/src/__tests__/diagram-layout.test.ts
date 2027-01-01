import { describe, expect, it } from 'vitest';

import {
  LAYOUT_COLUMN_GAP,
  LAYOUT_ROW_GAP,
  assignLayers,
  countCrossings,
  layoutDiagram,
  type LayoutPosition,
} from '../diagram/layout.js';

describe('layered layout', () => {
  it('uses declared levels as layers and lays columns left to right', () => {
    const result = layoutDiagram(
      [
        { id: 'a', level: 0 },
        { id: 'b', level: 2 },
        { id: 'c', level: 2 },
        { id: 'd', level: 1 },
      ],
      [{ from: 'a', to: 'd' }],
    );
    expect(result.positions['a']).toEqual({ x: 0, y: 0, layer: 0, order: 0 });
    expect(result.positions['d']).toEqual({ x: LAYOUT_COLUMN_GAP, y: 0, layer: 1, order: 0 });
    expect(result.positions['b']?.x).toBe(LAYOUT_COLUMN_GAP * 2);
    expect(result.positions['c']?.x).toBe(LAYOUT_COLUMN_GAP * 2);
    expect(result.width).toBe(LAYOUT_COLUMN_GAP * 2);
    expect(result.height).toBe(LAYOUT_ROW_GAP);
  });

  it('assigns layers from edge depth, ignoring edges with an unknown endpoint and tolerating cycles', () => {
    const layers = assignLayers(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'z' }],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'ghost' },
        { from: 'ghost', to: 'a' },
        { from: 'c', to: 'a' },
      ],
    );
    expect(layers.get('z')).toBe(0);
    expect(Number.isInteger(layers.get('a'))).toBe(true);
    const acyclic = assignLayers(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
    );
    expect([acyclic.get('a'), acyclic.get('b'), acyclic.get('c')]).toEqual([0, 1, 2]);
    const again = assignLayers(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'z' }],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'ghost' },
        { from: 'ghost', to: 'a' },
        { from: 'c', to: 'a' },
      ],
    );
    expect([...again.entries()]).toEqual([...layers.entries()]);
    const swept = layoutDiagram(
      [{ id: 'a' }, { id: 'b' }],
      [
        { from: 'ghost', to: 'a' },
        { from: 'a', to: 'b' },
      ],
    );
    expect(swept.positions['b']?.layer).toBe(1);
    const result = layoutDiagram([{ id: 'a' }, { id: 'b' }], [{ from: 'a', to: 'b' }]);
    expect(result.positions['b']?.layer).toBe(1);
  });

  it('orders a layer by barycentre, removing a crossing between two layers', () => {
    const result = layoutDiagram(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      [
        { from: 'a', to: 'd' },
        { from: 'b', to: 'c' },
      ],
    );
    expect(result.positions['a']?.order).toBe(0);
    expect(result.positions['b']?.order).toBe(1);
    expect(result.positions['d']?.order).toBe(0);
    expect(result.positions['c']?.order).toBe(1);
    expect(result.crossings).toBe(0);
  });

  it('keeps an isolated node in place during sweeps', () => {
    const result = layoutDiagram(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      [{ from: 'a', to: 'c' }],
    );
    expect(result.positions['b']?.order).toBe(1);
    expect(result.positions['d']?.order).toBe(2);
    expect(result.crossings).toBe(0);
  });

  it('counts crossings only for forward edges between the same pair of layers', () => {
    const positions: Record<string, LayoutPosition> = {
      a: { x: 0, y: 0, layer: 0, order: 0 },
      b: { x: 0, y: 1, layer: 0, order: 1 },
      c: { x: 1, y: 0, layer: 1, order: 1 },
      d: { x: 1, y: 1, layer: 1, order: 0 },
      e: { x: 2, y: 0, layer: 2, order: 0 },
    };
    const crossing = countCrossings(
      [
        { from: 'a', to: 'c' },
        { from: 'b', to: 'd' },
      ],
      positions,
    );
    expect(crossing).toBe(1);
    const none = countCrossings(
      [
        { from: 'a', to: 'd' },
        { from: 'b', to: 'c' },
        { from: 'c', to: 'a' },
        { from: 'a', to: 'ghost' },
        { from: 'd', to: 'e' },
        { from: 'a', to: 'c' },
      ],
      positions,
    );
    expect(none).toBe(0);
    const sameSource = countCrossings(
      [
        { from: 'a', to: 'c' },
        { from: 'a', to: 'd' },
      ],
      positions,
    );
    expect(sameSource).toBe(0);
  });
});
