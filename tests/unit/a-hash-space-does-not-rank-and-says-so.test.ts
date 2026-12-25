// **A hash space is not a semantic arm, and the tool says so instead of fusing it.**
//
// The end-to-end case `hash-space-does-not-rank` measures the product's ranking on the frozen corpus against the
// lexical ranking alone. The unit half is the guard in the tool context: an index whose vectors are a hash of each
// text (`deterministic`) answers `semantic: false` with a reason before any embedder is loaded, an index that names no
// space at all likewise, and `hasSimilaritySpace` is the one rule both the embed phase and the search read.

import { describe, expect, it } from 'vitest';

import { hasSimilaritySpace } from '@code-analyzer/analyzer';
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { ToolContextImpl } from '../../packages/mcp/src/tools/tool-context.js';

function nodeWith(properties: Record<string, unknown>) {
  return {
    id: 1,
    projectId: 'space-fixture',
    label: 'Function' as const,
    name: 'withinLimit',
    qualifiedName: 'space-fixture:src/limit.ts:withinLimit',
    filePath: 'src/limit.ts',
    startLine: 1,
    endLine: 4,
    language: 'typescript',
    properties,
    signature: 'function withinLimit(total: number): boolean',
    docstring: null,
    complexity: 1,
    isExported: true,
    fingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('hasSimilaritySpace is the rule a space either ranks or it does not', () => {
  it('accepts the two model spaces and refuses the hash space', () => {
    expect(hasSimilaritySpace('onnx')).toBe(true);
    expect(hasSimilaritySpace('api')).toBe(true);
    expect(hasSimilaritySpace('deterministic')).toBe(false);
  });
});

describe('the search wiring declines a hash space before loading any embedder', () => {
  it('answers semantic false with the reason for deterministic vectors', async () => {
    const store = new InMemoryGraphStore();
    store.insertNode(nodeWith({ embedding: [0.1, 0.2, 0.3], embeddingBackend: 'deterministic' }));
    const wiring = await new ToolContextImpl(store).getSemanticSearchEngine();
    expect(wiring.backend).toBe('deterministic');
    expect(wiring.semantic).toBe(false);
    expect(wiring.embed).toBeNull();
    expect(wiring.reason).toContain('a cosine between two of them is a draw');
  });

  it('answers semantic false for vectors that name no space', async () => {
    const store = new InMemoryGraphStore();
    store.insertNode(nodeWith({ embedding: [0.1, 0.2, 0.3] }));
    const wiring = await new ToolContextImpl(store).getSemanticSearchEngine();
    expect(wiring.backend).toBe('none');
    expect(wiring.semantic).toBe(false);
    expect(wiring.reason).toContain('names no space');
  });

  it('answers semantic false with no reason for an index that holds no vectors at all', async () => {
    const wiring = await new ToolContextImpl(new InMemoryGraphStore()).getSemanticSearchEngine();
    expect(wiring.backend).toBe('none');
    expect(wiring.semantic).toBe(false);
    expect(wiring.embed).toBeNull();
    expect(wiring.reason).toBeNull();
  });
});
