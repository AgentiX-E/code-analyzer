// @code-analyzer/mcp — ToolContext Tests

import { describe, it, expect } from 'vitest';
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { ToolContextImpl } from '../tools/tool-context.js';

import type { GraphNode } from '@code-analyzer/shared';

describe('ToolContextImpl', () => {
  // -------------------------------------------------------------------------
  // Static helpers
  // -------------------------------------------------------------------------

  describe('isToolContext', () => {
    it('should return true for ToolContextImpl instances', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      expect(ToolContextImpl.isToolContext(ctx)).toBe(true);
    });

    it('should return false for non-object values', () => {
      expect(ToolContextImpl.isToolContext(null)).toBe(false);
      expect(ToolContextImpl.isToolContext(undefined)).toBe(false);
      expect(ToolContextImpl.isToolContext(42)).toBe(false);
      expect(ToolContextImpl.isToolContext('string')).toBe(false);
    });

    it('should return false for objects without store/getSearchEngine', () => {
      expect(ToolContextImpl.isToolContext({})).toBe(false);
      expect(ToolContextImpl.isToolContext({ store: 'fake' })).toBe(false);
    });

    it('should return false when getSearchEngine is not a function', () => {
      expect(
        ToolContextImpl.isToolContext({
          store: {},
          getSearchEngine: 'not-a-function',
        }),
      ).toBe(false);
    });
  });

  describe('getStore', () => {
    it('should return store when passed InMemoryGraphStore directly', () => {
      const store = new InMemoryGraphStore();
      expect(ToolContextImpl.getStore(store)).toBe(store);
    });

    it('should return store from ToolContext', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      expect(ToolContextImpl.getStore(ctx)).toBe(store);
    });

    it('should return null for unknown values', () => {
      expect(ToolContextImpl.getStore(null)).toBeNull();
      expect(ToolContextImpl.getStore(undefined)).toBeNull();
      expect(ToolContextImpl.getStore({})).toBeNull();
      expect(ToolContextImpl.getStore(42)).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Graph stats
  // -------------------------------------------------------------------------

  describe('getGraphStats', () => {
    it('should return stats with label and edge distributions', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const stats = ctx.getGraphStats('empty-project');
      expect(stats.projectId).toBe('empty-project');
      expect(stats.nodeCount).toBe(0);
      expect(stats.edgeCount).toBe(0);
      expect(stats.fileCount).toBe(0);
      expect(stats.labelDistribution).toEqual([]);
      expect(stats.relationshipDistribution).toEqual([]);
    });

    it('counts files by path: distinct files, not nodes and not labels', () => {
      const store = new InMemoryGraphStore();
      const make = (
        id: number,
        filePath: string | null,
        label: GraphNode['label'] = 'Function',
      ): GraphNode => ({
        id,
        projectId: 'p1',
        label,
        name: `n${id}`,
        qualifiedName: `q${id}`,
        filePath,
        startLine: 1,
        endLine: 2,
        language: 'typescript',
        properties: {},
        signature: null,
        docstring: null,
        complexity: 1,
        isExported: false,
        fingerprint: null,
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      });
      store.insertNode(make(1, '/src/a.ts'));
      store.insertNode(make(2, '/src/a.ts', 'Class'));
      store.insertNode(make(3, '/src/b.ts'));
      // A node with no path, or an empty one, is not a file; a node in another project is not this project's file.
      store.insertNode(make(4, null));
      store.insertNode(make(5, ''));
      store.insertNode({ ...make(6, '/src/c.ts'), projectId: 'p2' });

      const stats = new ToolContextImpl(store).getGraphStats('p1');
      expect(stats.nodeCount).toBe(5);
      expect(stats.fileCount).toBe(2);
    });
  });

  // -------------------------------------------------------------------------
  // File symbols
  // -------------------------------------------------------------------------

  describe('getFileSymbols', () => {
    it('should return empty array for non-existent project/file', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const symbols = ctx.getFileSymbols('unknown', '/nonexistent.ts');
      expect(symbols).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Find references
  // -------------------------------------------------------------------------

  describe('findReferences', () => {
    it('should return empty array for non-existent symbol', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const refs = ctx.findReferences('test', 'nonexistent.Symbol');
      expect(refs).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Dependency tree
  // -------------------------------------------------------------------------

  describe('getDependencyTree', () => {
    it('should return null for non-existent symbol', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const tree = ctx.getDependencyTree('test', 'nonexistent.Symbol');
      expect(tree).toBeNull();
    });

    it('should build a depth-annotated tree rooted at the queried symbol', () => {
      const store = new InMemoryGraphStore();
      const projectId = 'org/repo-a';
      const timestamp = '2026-01-01T00:00:00.000Z';
      const nodeBase = {
        projectId,
        // `as const` keeps the literal so the store's `NodeLabel` union still accepts it.
        label: 'Method' as const,
        filePath: 'src/a.ts',
        startLine: 1,
        endLine: 2,
        language: 'typescript',
        properties: {},
        signature: 'fn()',
        docstring: '',
        complexity: 1,
        isExported: true,
        fingerprint: 'fp',
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      // pkg.root -> pkg.child -> pkg.grandchild, plus a second direct child.
      // The store assigns its own node ids on insert, starting at 1.
      const ids = new Map<string, number>();
      for (const qualifiedName of ['pkg.root', 'pkg.child', 'pkg.grandchild', 'pkg.other']) {
        ids.set(
          qualifiedName,
          store.insertNode({
            ...nodeBase,
            name: qualifiedName,
            qualifiedName,
            // `NodeProperties.name` is required; the node's own name is the value it means.
            properties: { name: qualifiedName },
          }),
        );
      }

      const edge = (sourceId: number, targetId: number) => ({
        id: 0,
        projectId,
        sourceId,
        targetId,
        type: 'CALLS' as const,
        properties: {},
        weight: 1,
        createdAt: timestamp,
      });
      store.insertEdges([
        edge(ids.get('pkg.root')!, ids.get('pkg.child')!),
        edge(ids.get('pkg.child')!, ids.get('pkg.grandchild')!),
        edge(ids.get('pkg.root')!, ids.get('pkg.other')!),
      ]);

      const ctx = new ToolContextImpl(store);
      const tree = ctx.getDependencyTree(projectId, 'pkg.root', 3);

      // The queried symbol is the root — not whichever node BFS happened to visit last.
      expect(tree).not.toBeNull();
      expect(tree!.node.qualifiedName).toBe('pkg.root');
      expect(tree!.depth).toBe(0);

      // Depth is the BFS path length: root 0, direct callee 1, transitive callee 2.
      expect(tree!.children.map((c) => [c.node.qualifiedName, c.depth])).toEqual([
        ['pkg.child', 1],
        ['pkg.other', 1],
      ]);

      // Edges link source -> target, so the grandchild hangs off pkg.child only.
      expect(tree!.children[0]!.children.map((c) => [c.node.qualifiedName, c.depth])).toEqual([
        ['pkg.grandchild', 2],
      ]);
      expect(tree!.children[1]!.children).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Lazy initialization getters
  // -------------------------------------------------------------------------

  describe('lazy getters', () => {
    it('should lazily initialize search engine', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const engine = ctx.getSearchEngine();
      expect(engine).toBeDefined();
      // Second call returns cached instance
      expect(ctx.getSearchEngine()).toBe(engine);
    });

    it('should lazily initialize review engine', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const engine = ctx.getReviewEngine();
      expect(engine).toBeDefined();
      expect(ctx.getReviewEngine()).toBe(engine);
    });

    it('should lazily initialize PR review engine', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const engine = ctx.getPRReviewEngine();
      expect(engine).toBeDefined();
    });

    it('should lazily initialize impact analyzer', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const analyzer = ctx.getImpactAnalyzer();
      expect(analyzer).toBeDefined();
    });

    it('should lazily initialize repo group manager', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const manager = ctx.getRepoGroupManager();
      expect(manager).toBeDefined();
      expect(ctx.getRepoGroupManager()).toBe(manager);
    });

    it('should lazily initialize federated search', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const search = ctx.getFederatedSearch();
      expect(search).toBeDefined();
    });

    it('should lazily initialize cross-repo indexer', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const indexer = ctx.getCrossRepoIndexer();
      expect(indexer).toBeDefined();
    });

    it('should lazily initialize cross-repo PR review engine', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const engine = ctx.getCrossRepoPRReviewEngine();
      expect(engine).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // currentAnalysis property
  // -------------------------------------------------------------------------

  describe('currentAnalysis', () => {
    it('should be undefined by default', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      expect(ctx.currentAnalysis).toBeUndefined();
    });

    it('should be assignable', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      const mockResult = { success: true, duration: 100 } as any;
      ctx.currentAnalysis = mockResult;
      expect(ctx.currentAnalysis).toBe(mockResult);
    });
  });

  // -------------------------------------------------------------------------
  // store property
  // -------------------------------------------------------------------------

  describe('store property', () => {
    it('should expose the store passed to constructor', () => {
      const store = new InMemoryGraphStore();
      const ctx = new ToolContextImpl(store);
      expect(ctx.store).toBe(store);
    });
  });
});
