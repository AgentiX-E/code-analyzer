// **Index a checkout, then ask a question about it: the answer is blocks from the graph, in the question's order.**
//
// The end-to-end case `index-then-ask` runs the pipeline over a checkout and asks through the MCP surface. The unit
// half is the retrieval contract without a model: `askCodebase` with `generate: false` answers from the store's own
// nodes, names the block whose text the question asks about first, leaves an unrelated declaration out, and abstains
// with `no-provider` rather than inventing a sentence no block supports.

import { describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  HybridSearchEngine,
  askCodebase,
  nodesForFiles,
} from '../../packages/intelligence/src/index.js';

import type { GraphNode } from '../../packages/shared/src/index.js';

function nodeOf(id: number, name: string, filePath: string, doc: string): GraphNode {
  return {
    id,
    projectId: 'ask-fixture',
    label: 'Function',
    name,
    qualifiedName: `ask-fixture:${filePath}:${name}`,
    filePath,
    startLine: id,
    endLine: id + 3,
    language: 'typescript',
    properties: { body: doc },
    signature: `function ${name}()`,
    docstring: doc,
    complexity: 1,
    isExported: true,
    fingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function indexedStore(): { store: InMemoryGraphStore; search: HybridSearchEngine } {
  const store = new InMemoryGraphStore();
  store.insertNode(
    nodeOf(
      1,
      'canRetry',
      'src/retry.ts',
      'returns true while the attempt count is below the retry budget',
    ),
  );
  store.insertNode(
    nodeOf(2, 'spendBudget', 'src/retry.ts', 'decrements the retry budget when an attempt fails'),
  );
  store.insertNode(nodeOf(3, 'parseYaml', 'src/yaml.ts', 'parses a yaml document into a map'));
  const search = new HybridSearchEngine(store);
  search.initialize();
  return { store, search };
}

describe('a question is answered from the indexed nodes', () => {
  it('returns the blocks the question is about and leaves the unrelated file out', async () => {
    const { store, search } = indexedStore();
    const answer = await askCodebase({
      question: 'where is the retry budget checked',
      store,
      search,
      options: { generate: false },
    });
    expect(answer.retrievedFiles).toEqual(['src/retry.ts']);
    const blocks = answer.context.map((block) => block.qualifiedName);
    expect(blocks).toContain('ask-fixture:src/retry.ts:canRetry');
    expect(blocks).toContain('ask-fixture:src/retry.ts:spendBudget');
    expect(blocks.some((block) => block.includes('parseYaml'))).toBe(false);
  });

  it('abstains with no-provider and writes no sentence when no model is asked', async () => {
    const { store, search } = indexedStore();
    const answer = await askCodebase({
      question: 'where is the retry budget checked',
      store,
      search,
      options: { generate: false },
    });
    expect(answer.abstained).toBe('no-provider');
    expect(answer.answer).toBe('');
    expect(answer.citations).toEqual([]);
  });

  it('answers a question about another file with that file first', async () => {
    const { store, search } = indexedStore();
    const answer = await askCodebase({
      question: 'which function parses a yaml document into a map',
      store,
      search,
      options: { generate: false },
    });
    expect(answer.retrievedFiles[0]).toBe('src/yaml.ts');
    expect(answer.context.map((block) => block.qualifiedName)).toContain(
      'ask-fixture:src/yaml.ts:parseYaml',
    );
  });

  it('lists the declarations of one file for the answer to cite', () => {
    const { store } = indexedStore();
    const names = nodesForFiles(store, [store.getAllNodes()[0]!.filePath ?? 'src/retry.ts']).map(
      (node) => node.name,
    );
    expect(names).toContain('canRetry');
  });
});
