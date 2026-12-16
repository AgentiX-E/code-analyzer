// @code-analyzer/intelligence — dual projection of the architecture explorer (R-282)
//
// These cases pin the deterministic LikeC4 and Archify projections of the five-level explorer, the fail-closed
// structural validators that mirror the two upstream contracts, and the edge cases of identifier sanitisation,
// hierarchy mapping, connection aggregation and portable output paths.

import { describe, expect, it } from 'vitest';

import {
  buildArchitectureExplorer,
  projectArchitectureToArchify,
  projectArchitectureToLikeC4,
  sanitizeLikeC4Identifier,
  validateArchifyArchitecture,
  validateLikeC4Projection,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureExplorer,
  ArchifyArchitectureDiagram,
  CrossRepoTopologyLike,
  LikeC4Projection,
} from '@code-analyzer/intelligence';

const C4_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function topology(): CrossRepoTopologyLike {
  return {
    edges: [
      {
        consumerRepo: 'orders',
        providerRepo: 'ledger',
        kind: 'import',
        symbols: ['postEntry', 'postBatch'],
        consumerFiles: ['src/orders.ts'],
        providerFiles: ['src/ledger.ts'],
      },
      {
        consumerRepo: 'orders',
        providerRepo: 'ledger',
        kind: 'http',
        symbols: ['fetchRates'],
        consumerFiles: ['src/client.ts'],
        providerFiles: ['src/api.ts'],
      },
      {
        consumerRepo: 'ledger',
        providerRepo: 'audit',
        kind: 'event',
        symbols: ['publishAudit'],
        consumerFiles: ['src/events.ts'],
        providerFiles: ['src/sink.ts'],
      },
      {
        consumerRepo: 'audit',
        providerRepo: 'orders',
        kind: 'schema',
        symbols: ['OrderSchema'],
        consumerFiles: ['src/schema.ts'],
        providerFiles: ['src/types.ts'],
      },
      {
        consumerRepo: 'orders',
        providerRepo: 'audit',
        kind: 'call',
        symbols: ['record'],
        consumerFiles: ['src/root.ts'],
        providerFiles: ['src/root.ts'],
      },
    ],
  };
}

function model(): ArchitectureExplorer {
  return buildArchitectureExplorer(topology(), { systemName: 'commerce', title: 'Commerce map' });
}

function likeC4Projection(overrides: Partial<LikeC4Projection> = {}): LikeC4Projection {
  const base = projectArchitectureToLikeC4(model());
  return { ...base, ...overrides };
}

function diagram(): ArchifyArchitectureDiagram {
  return projectArchitectureToArchify(model());
}

function codes(issues: readonly { code: string }[]): string[] {
  return issues.map((issue) => issue.code).sort();
}

describe('sanitizeLikeC4Identifier', () => {
  it('keeps valid identifiers and replaces non-identifier characters', () => {
    expect(sanitizeLikeC4Identifier('ledger')).toBe('ledger');
    expect(sanitizeLikeC4Identifier('a.b/c')).toBe('a_b_c');
    expect(sanitizeLikeC4Identifier('')).toBe('unnamed');
  });

  it('prefixes non-letter starts so upstream FQN resolution accepts the segment', () => {
    expect(sanitizeLikeC4Identifier('9lives')).toBe('x_9lives');
    expect(sanitizeLikeC4Identifier('_hidden')).toBe('x_hidden');
  });

  it('escapes reserved words case-insensitively', () => {
    expect(sanitizeLikeC4Identifier('model')).toBe('model_');
    expect(sanitizeLikeC4Identifier('Order')).toBe('Order_');
    for (const value of ['model', '9lives', '_hidden', 'view', 'a b']) {
      expect(C4_IDENTIFIER.test(sanitizeLikeC4Identifier(value))).toBe(true);
    }
  });
});

describe('projectArchitectureToLikeC4', () => {
  it('emits spec, model and views with one nested element per explorer node', () => {
    const source = model();
    const projection = projectArchitectureToLikeC4(source);
    expect(projection.format).toBe('likec4');
    expect(projection.elementCount).toBe(source.nodes.length);
    expect(projection.views).toBe(1);
    expect(projection.files['spec.c4']).toContain('element system');
    expect(projection.files['spec.c4']).toContain('relationship event');
    expect(projection.files['model.c4']).toContain('commerce = system');
    expect(projection.files['model.c4']).toContain('// evidence: ');
    expect(projection.files['model.c4']).toContain('-[imports]->');
    expect(projection.files['model.c4']).toContain('-[http]->');
    expect(projection.files['model.c4']).toContain('-[event]->');
    expect(projection.files['model.c4']).toContain('-[schema]->');
    expect(projection.files['model.c4']).toContain('-[calls]->');
    expect(projection.files['views.c4']).toContain("title 'Commerce map'");
    expect(projection.files['views.c4']).toContain('autoLayout LeftRight');
  });

  it('is deterministic to the byte', () => {
    const source = model();
    expect(JSON.stringify(projectArchitectureToLikeC4(source))).toBe(
      JSON.stringify(projectArchitectureToLikeC4(source)),
    );
  });

  it('turns file nodes with symbol children into containers so nesting stays legal', () => {
    const projection = projectArchitectureToLikeC4(model());
    const lines = projection.files['model.c4'].split('\n');
    const fileLine = lines.find((line) => line.includes("= container 'orders.ts'"));
    expect(fileLine).toBeDefined();
    expect(lines.some((line) => line.includes("= component 'postEntry'"))).toBe(true);
  });

  it('escapes titles for the DSL and suffixes colliding sibling identifiers', () => {
    const base = model();
    const root = base.nodes.find(
      (node) => node.parent === null,
    ) as ArchitectureExplorer['nodes'][number];
    const synthetic = {
      ...base,
      title: "It's a\nmap",
      relations: [],
      nodes: [
        { ...root, name: "It's a\nsystem" },
        {
          id: 'dupe-1',
          fqn: 'system.x.repo.dup.collide',
          name: 'First',
          kind: 'repository',
          level: 'repository',
          parent: root.fqn,
          children: [],
          evidence: [],
        },
        {
          id: 'dupe-2',
          fqn: 'system.x.repo.dup.collide',
          name: 'Second',
          kind: 'repository',
          level: 'repository',
          parent: root.fqn,
          children: [],
          evidence: [],
        },
      ],
    } as ArchitectureExplorer;
    const projection = projectArchitectureToLikeC4(synthetic);
    expect(projection.files['views.c4']).toContain("title 'It\\'s a map'");
    expect(projection.files['model.c4']).toContain("'It\\'s a system'");
    expect(projection.files['model.c4']).toContain('collide_2 = container');
  });

  it('refuses an unknown relation kind and a relation outside the model', () => {
    const base = model();
    const unknown = {
      ...base,
      relations: [
        { ...(base.relations[0] as ArchitectureExplorer['relations'][number]), kind: 'bogus' },
      ],
    } as unknown as ArchitectureExplorer;
    expect(() => projectArchitectureToLikeC4(unknown)).toThrow(/unsupported kind bogus/);
    const dangling = {
      ...base,
      relations: [
        {
          ...(base.relations[0] as ArchitectureExplorer['relations'][number]),
          source: 'system.missing',
        },
      ],
    } as unknown as ArchitectureExplorer;
    expect(() => projectArchitectureToLikeC4(dangling)).toThrow(/outside the model/);
  });

  it('skips self, ancestor and descendant relations and counts only emitted ones', () => {
    const base = model();
    const root = base.nodes.find(
      (node) => node.parent === null,
    ) as ArchitectureExplorer['nodes'][number];
    const synthetic = {
      ...base,
      relations: [
        {
          id: 'e-self',
          source: root.fqn,
          target: root.fqn,
          kind: 'call',
          label: 'self',
          symbols: ['x'],
          evidence: [],
        },
        {
          id: 'e-ancestor',
          source: root.fqn,
          target: (base.relations[0] as ArchitectureExplorer['relations'][number]).target,
          kind: 'call',
          label: 'up',
          symbols: ['x'],
          evidence: [],
        },
      ],
    } as ArchitectureExplorer;
    const projection = projectArchitectureToLikeC4(synthetic);
    expect(projection.relationshipCount).toBe(0);
  });
});

describe('validateLikeC4Projection', () => {
  it('accepts the emitted projection', () => {
    expect(validateLikeC4Projection(likeC4Projection())).toEqual([]);
  });

  it('reports missing declarations in the specification', () => {
    const projection = likeC4Projection({
      files: { ...likeC4Projection().files, 'spec.c4': 'specification {\n}\n' },
    });
    expect(codes(validateLikeC4Projection(projection))).toEqual(
      expect.arrayContaining(['missing-element-kind', 'missing-relationship-kind']),
    );
  });

  it('reports malformed model lines, undeclared kinds and unclosed blocks', () => {
    const base = likeC4Projection();
    const spec = base.files['spec.c4'];
    const views = base.files['views.c4'];
    const cases: [string, string[], string][] = [
      ['unexpected-line', [`stray line`, 'model {', '}'], 'unexpected-line'],
      ['unparsed-line', ['model {', 'this is not c4', '}'], 'unparsed-line'],
      ['unclosed-model', ['model {'], 'unclosed-model'],
      [
        'undeclared-element-kind',
        ['model {', "  a = database 'A' {", '  }', '}'],
        'undeclared-element-kind',
      ],
      [
        'invalid-nesting-component',
        ['model {', "  a = component 'A' {", "    b = component 'B' {", '    }', '  }', '}'],
        'invalid-nesting',
      ],
      [
        'duplicate-element',
        ['model {', "  a = component 'A' {", '  }', "  a = component 'A' {", '  }', '}'],
        'duplicate-element',
      ],
      [
        'relation-inside-element',
        ['model {', "  a = container 'A' {", '    a.b -> a', '  }', '}'],
        'relation-inside-element',
      ],
      [
        'relation-inside-element-labeled',
        ['model {', "  a = container 'A' {", '    a.b -[calls]-> a', '  }', '}'],
        'relation-inside-element',
      ],
    ];
    for (const [, modelLines, expected] of cases) {
      const projection: LikeC4Projection = {
        format: 'likec4',
        files: {
          'spec.c4': spec,
          'model.c4': `${modelLines.join('\n')}\n`,
          'views.c4': views,
        },
        elementCount: 0,
        relationshipCount: 0,
        views: 1,
      };
      expect(codes(validateLikeC4Projection(projection))).toContain(expected);
    }
  });

  it('reports invalid relationship kinds, dangling targets and nested relationships', () => {
    const base = likeC4Projection();
    const modelHeader = "model {\n  a = container 'A' {\n    b = component 'B' {\n    }\n  }\n";
    const cases: [string, string][] = [
      ['undeclared-relationship-kind', '  a.b -[bogus]-> a.b'],
      ['dangling-relationship', '  a.b -[calls]-> x.y'],
      ['nested-relationship', '  a -[calls]-> a.b'],
      ['nested-relationship-self', '  a.b -> a.b'],
    ];
    for (const [label, relation] of cases) {
      const projection: LikeC4Projection = {
        format: 'likec4',
        files: {
          'spec.c4': base.files['spec.c4'],
          'model.c4': `${modelHeader}${relation}\n}\n`,
          'views.c4': base.files['views.c4'],
        },
        elementCount: 2,
        relationshipCount: 1,
        views: 1,
      };
      const expected = label === 'nested-relationship-self' ? 'nested-relationship' : label;
      expect(codes(validateLikeC4Projection(projection))).toContain(expected);
    }
  });

  it('accepts shorthand arrows and labeled relations without a trailing label', () => {
    const base = likeC4Projection();
    const projection: LikeC4Projection = {
      format: 'likec4',
      files: {
        'spec.c4': base.files['spec.c4'],
        'model.c4': [
          'model {',
          "  a = container 'A' {",
          "    x = component 'X' {",
          '    }',
          "    y = component 'Y' {",
          '    }',
          '  }',
          '  // ignored comment',
          '',
          '  a.x -> a.y',
          '  a.y -[calls]-> a.x',
          "  a.x -[imports]-> a.y 'it\\'s fine'",
          '}',
          '',
        ].join('\n'),
        'views.c4': base.files['views.c4'],
      },
      elementCount: 3,
      relationshipCount: 3,
      views: 1,
    };
    expect(validateLikeC4Projection(projection)).toEqual([]);
  });

  it('reports count mismatches and missing views', () => {
    const base = likeC4Projection();
    const mismatch = validateLikeC4Projection({
      ...base,
      elementCount: base.elementCount + 1,
      relationshipCount: base.relationshipCount + 1,
    });
    expect(codes(mismatch)).toEqual(
      expect.arrayContaining(['element-count-mismatch', 'relationship-count-mismatch']),
    );
    const noView = validateLikeC4Projection({
      ...base,
      files: { ...base.files, 'views.c4': 'views {\n}\n' },
    });
    expect(codes(noView)).toContain('missing-view');
  });
});

describe('projectArchitectureToArchify', () => {
  it('emits components, repository boundaries and aggregated connections', () => {
    const result = projectArchitectureToArchify(model());
    expect(result.schema_version).toBe(1);
    expect(result.diagram_type).toBe('architecture');
    expect(result.meta).toEqual({ title: 'Commerce map', output: 'architecture.html' });
    expect(result.layout).toEqual({ mode: 'auto' });
    expect(result.components.length).toBeGreaterThan(0);
    expect(result.boundaries).toHaveLength(3);
    expect(result.connections.length).toBeGreaterThan(0);
    expect(validateArchifyArchitecture(result)).toEqual([]);
  });

  it('aggregates duplicate relations into one connection with a count suffix', () => {
    const result = projectArchitectureToArchify(model());
    expect(result.connections.some((connection) => connection.label === 'imports (2)')).toBe(true);
    expect(result.connections.some((connection) => connection.label === 'HTTP request')).toBe(true);
  });

  it('keeps only cross-component connections and skips dangling endpoints', () => {
    const base = model();
    const first = base.relations[0] as ArchitectureExplorer['relations'][number];
    const synthetic = {
      ...base,
      relations: [
        ...base.relations,
        {
          ...first,
          id: 'e-dangling',
          target: 'system.unknown',
        },
      ],
    } as ArchitectureExplorer;
    const result = projectArchitectureToArchify(synthetic);
    expect(result.connections).toHaveLength(projectArchitectureToArchify(base).connections.length);
  });

  it('uses a repository fallback when the model has no packages and a root fallback otherwise', () => {
    const base = model();
    const repoOnly = {
      ...base,
      nodes: base.nodes.filter((node) => node.level === 'system' || node.level === 'repository'),
      relations: [],
    } as ArchitectureExplorer;
    const repoProjection = projectArchitectureToArchify(repoOnly);
    expect(repoProjection.components.every((component) => component.sublabel === undefined)).toBe(
      true,
    );
    expect(repoProjection.boundaries).toHaveLength(3);

    const rootOnly = {
      ...base,
      nodes: base.nodes.filter((node) => node.level === 'system'),
      relations: [],
    } as ArchitectureExplorer;
    const rootProjection = projectArchitectureToArchify(rootOnly);
    expect(rootProjection.components).toHaveLength(1);
    expect(rootProjection.boundaries).toEqual([]);

    expect(() =>
      projectArchitectureToArchify({ ...base, nodes: [], relations: [] } as ArchitectureExplorer),
    ).toThrow(/no nodes to project/);
  });

  it('honours the repository level option', () => {
    const result = projectArchitectureToArchify(model(), { level: 'repository' });
    expect(result.components).toHaveLength(3);
    expect(result.boundaries).toHaveLength(3);
  });

  it('derives package labels, sublabels and bounded source references from evidence', () => {
    const base = model();
    let attachedId = '';
    const synthetic = {
      ...base,
      nodes: base.nodes.map((node) => {
        if (node.kind === 'system') return { ...node, name: '' };
        if (node.kind === 'repository') return { ...node, name: '' };
        if (node.kind === 'package' && attachedId === '') {
          attachedId = node.id;
          return {
            ...node,
            evidence: [
              { repo: 'aa', path: 'z.ts', line: 4 },
              { repo: 'aa', path: 'a.ts', line: 2 },
              { repo: 'aa', path: 'b.ts' },
              { repo: 'aa', path: 'c.ts' },
              { repo: 'aa', path: '' },
              { repo: 'aa', path: 'x'.repeat(241) },
              { repo: 'aa', path: 'a.ts', line: 2 },
            ],
          };
        }
        return node;
      }),
    } as ArchitectureExplorer;
    const result = projectArchitectureToArchify(synthetic);
    expect(result.meta.title).toBe('Commerce map');
    expect(result.components.some((component) => component.sublabel === '')).toBe(true);
    const withSources = result.components.find((component) => component.id === attachedId);
    expect(withSources?.sources?.length).toBe(3);
    expect(withSources?.sources?.[0]).toEqual({ path: 'a.ts', line: 2 });
    expect(result.boundaries.some((boundary) => boundary.label === 'repository')).toBe(true);
  });

  it('falls back to the system title when a root-only model has no name', () => {
    const base = model();
    const root = base.nodes.find(
      (node) => node.level === 'system',
    ) as ArchitectureExplorer['nodes'][number];
    const rootOnly = {
      ...base,
      nodes: [{ ...root, name: '' }],
      relations: [],
    } as ArchitectureExplorer;
    const result = projectArchitectureToArchify(rootOnly);
    expect(result.components[0]?.label).toBe(root.fqn);
  });

  it('uses an unknown relation kind verbatim in the connection label', () => {
    const base = model();
    const first = base.relations[0] as ArchitectureExplorer['relations'][number];
    const synthetic = {
      ...base,
      relations: [{ ...first, kind: 'custom' }],
    } as unknown as ArchitectureExplorer;
    const result = projectArchitectureToArchify(synthetic);
    expect(result.connections[0]?.label).toBe('custom');
  });

  it('includes subtitle and accepts a nested portable output path', () => {
    const result = projectArchitectureToArchify(model(), {
      output: 'maps/architecture.html',
      subtitle: 'All services',
    });
    expect(result.meta).toEqual({
      title: 'Commerce map',
      output: 'maps/architecture.html',
      subtitle: 'All services',
    });
  });

  it('refuses non-portable output paths', () => {
    const invalid = [
      '',
      '/abs.html',
      'page.txt',
      'a//b.html',
      'a/../b.html',
      'a/./b.html',
      'a./b.html',
      'a /b.html',
      'a\\b.html',
      'a:b.html',
      'a'.repeat(256) + '.html',
      `${'a/'.repeat(520)}b.html`,
    ];
    for (const output of invalid) {
      expect(() => projectArchitectureToArchify(model(), { output })).toThrow(/portable HTML/);
    }
  });
});

describe('validateArchifyArchitecture', () => {
  it('accepts the emitted diagram and minimal variants', () => {
    const base = diagram();
    expect(validateArchifyArchitecture({ ...base, boundaries: undefined })).toEqual([]);
    expect(
      validateArchifyArchitecture({
        schema_version: 1,
        diagram_type: 'architecture',
        meta: { title: 'T', output: 'a.html', subtitle: 'S' },
        components: [
          {
            id: 'a',
            type: 'backend',
            label: 'A',
            sublabel: 's',
            sources: [{ path: 'p', line: 1 }],
          },
        ],
      }),
    ).toEqual([]);
    expect(
      validateArchifyArchitecture({
        schema_version: 1,
        diagram_type: 'architecture',
        meta: { title: 'T', output: 'a.html' },
        layout: { mode: 'grid' },
        components: [{ id: 'a', type: 'backend', label: 'A' }],
        boundaries: [{ kind: 'security-group', label: 'G', wraps: ['a'] }],
        connections: [{ id: 'e1', from: 'a', to: 'b' }],
      }),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'connection-to' })]));
  });

  it('rejects non-objects and wrong document headers', () => {
    expect(codes(validateArchifyArchitecture(null))).toEqual(['invalid-document']);
    expect(codes(validateArchifyArchitecture([]))).toEqual(['invalid-document']);
    const base = diagram();
    expect(codes(validateArchifyArchitecture({ ...base, schema_version: 2 }))).toContain(
      'schema-version',
    );
    expect(codes(validateArchifyArchitecture({ ...base, diagram_type: 'flow' }))).toContain(
      'diagram-type',
    );
  });

  it('validates meta and layout', () => {
    const base = diagram() as unknown as Record<string, unknown>;
    const cases: [Record<string, unknown>, string][] = [
      [{ ...base, meta: 'x' }, 'meta'],
      [{ ...base, meta: { title: '', output: 'a.html' } }, 'meta-title'],
      [{ ...base, meta: { title: 'T', output: '/a.html' } }, 'meta-output'],
      [{ ...base, meta: { title: 'T', output: 'a.html', subtitle: 3 } }, 'meta-subtitle'],
      [{ ...base, layout: 'auto' }, 'layout'],
      [{ ...base, layout: { mode: 'grid', cols: 2 } }, 'layout'],
      [{ ...base, layout: { mode: 'bad' } }, 'layout'],
    ];
    for (const [candidate, code] of cases) {
      expect(codes(validateArchifyArchitecture(candidate))).toContain(code);
    }
  });

  it('validates components and their source references', () => {
    const base = diagram() as unknown as Record<string, unknown>;
    const component = { id: 'c1', type: 'backend', label: 'C' };
    const withComponents = (components: unknown): Record<string, unknown> => ({
      ...base,
      boundaries: undefined,
      connections: undefined,
      components,
    });
    expect(codes(validateArchifyArchitecture(withComponents([])))).toContain('components');
    expect(codes(validateArchifyArchitecture(withComponents('x')))).toContain('components');
    expect(codes(validateArchifyArchitecture(withComponents([null])))).toContain('component');
    const cases: [unknown[], string][] = [
      [[{ ...component, id: '1bad' }], 'component-id'],
      [[component, component], 'duplicate-component-id'],
      [[{ ...component, type: 'nope' }], 'component-type'],
      [[{ ...component, label: '' }], 'component-label'],
      [[{ ...component, sublabel: 3 }], 'component-sublabel'],
      [[{ ...component, sources: [] }], 'component-sources'],
      [[{ ...component, sources: [1, 2, 3, 4] }], 'component-sources'],
      [[{ ...component, sources: [null] }], 'source-reference'],
      [[{ ...component, sources: [{ path: '' }] }], 'source-path'],
      [[{ ...component, sources: [{ path: 'x'.repeat(241) }] }], 'source-path'],
      [[{ ...component, sources: [{ path: 'a', line: 0 }] }], 'source-line'],
      [[{ ...component, sources: [{ path: 'a', line: 1.5 }] }], 'source-line'],
      [[{ ...component, row: 1 }], 'component-extra-property'],
    ];
    for (const [components, code] of cases) {
      expect(codes(validateArchifyArchitecture(withComponents(components)))).toContain(code);
    }
  });

  it('validates boundaries', () => {
    const base = diagram() as unknown as Record<string, unknown>;
    const component = { id: 'c1', type: 'backend', label: 'C' };
    const withBoundaries = (boundaries: unknown): Record<string, unknown> => ({
      ...base,
      components: [component],
      connections: undefined,
      boundaries,
    });
    expect(codes(validateArchifyArchitecture(withBoundaries('x')))).toContain('boundaries');
    expect(codes(validateArchifyArchitecture(withBoundaries([null])))).toContain('boundary');
    const cases: [unknown[], string][] = [
      [[{ kind: 'zone', label: 'G', wraps: ['c1'] }], 'boundary-kind'],
      [[{ kind: 'region', label: '', wraps: ['c1'] }], 'boundary-label'],
      [[{ kind: 'region', label: 'G', wraps: [] }], 'boundary-wraps'],
      [[{ kind: 'region', label: 'G', wraps: ['missing'] }], 'boundary-dangling-wrap'],
    ];
    for (const [boundaries, code] of cases) {
      expect(codes(validateArchifyArchitecture(withBoundaries(boundaries)))).toContain(code);
    }
  });

  it('validates connections', () => {
    const base = diagram() as unknown as Record<string, unknown>;
    const component = { id: 'c1', type: 'backend', label: 'C' };
    const withConnections = (connections: unknown): Record<string, unknown> => ({
      ...base,
      boundaries: undefined,
      components: [component],
      connections,
    });
    expect(codes(validateArchifyArchitecture(withConnections('x')))).toContain('connections');
    expect(codes(validateArchifyArchitecture(withConnections([null])))).toContain('connection');
    const cases: [unknown[], string][] = [
      [[{ from: 'missing', to: 'c1' }], 'connection-from'],
      [[{ from: 'c1', to: 'missing' }], 'connection-to'],
      [[{ from: 'c1', to: 'c1' }], 'connection-self'],
      [[{ id: '1bad', from: 'c1', to: 'c1' }], 'connection-id'],
      [
        [
          { id: 'e1', from: 'c1', to: 'c1' },
          { id: 'e1', from: 'c1', to: 'c1' },
        ],
        'duplicate-connection-id',
      ],
      [[{ from: 'c1', to: 'c1', label: 3 }], 'connection-label'],
      [[{ from: 'c1', to: 'c1', route: 'auto' }], 'connection-extra-property'],
    ];
    for (const [connections, code] of cases) {
      expect(codes(validateArchifyArchitecture(withConnections(connections)))).toContain(code);
    }
  });
});
