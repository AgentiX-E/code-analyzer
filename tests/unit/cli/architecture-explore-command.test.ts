// @code-analyzer — `architecture explore` command module (R-277)
//
// Covers both topology document shapes, every refused option and malformed edge field, the fail-closed validation
// gate, nested output directory creation and the optional explorer JSON, and the human summary line.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  assertValidArchitectureExplorer,
  executeArchitectureExploreCommand,
  formatArchitectureExploreSummary,
  parseArchitectureTopology,
  runArchitectureExplore,
} from '../../../packages/cli/src/commands/architecture-explore.js';
import { buildArchitectureExplorer, viewArchitecture } from '@code-analyzer/intelligence';

const fixturePath = resolve(
  process.cwd(),
  'tests',
  'fixtures',
  'cross-repo-coordination-real.json',
);
const fixtureText = readFileSync(fixturePath, 'utf8');
const scratch = mkdtempSync(join(tmpdir(), 'architecture-explore-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function writeScratch(name: string, contents: string): string {
  const path = join(scratch, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

const singleEdge = JSON.stringify({
  edges: [
    {
      consumerRepo: 'acme/web',
      providerRepo: 'acme/api',
      kind: 'http',
      symbols: ['GET /orders'],
      consumerFiles: ['web/src/client.ts'],
      providerFiles: ['api/src/routes.ts'],
    },
  ],
});

describe('parseArchitectureTopology', () => {
  it('accepts a bare { edges } document and preserves optional file lists', () => {
    const topology = parseArchitectureTopology(singleEdge);
    expect(topology.edges).toHaveLength(1);
    expect(topology.edges[0]).toMatchObject({
      consumerRepo: 'acme/web',
      providerRepo: 'acme/api',
      kind: 'http',
      symbols: ['GET /orders'],
      consumerFiles: ['web/src/client.ts'],
      providerFiles: ['api/src/routes.ts'],
    });
  });

  it('accepts the fixture envelope { topology: { edges } }', () => {
    const topology = parseArchitectureTopology(fixtureText);
    expect(topology.edges.length).toBeGreaterThan(0);
    expect(topology.edges[0]?.consumerRepo).toBeTypeOf('string');
  });

  it('treats a non-object topology property as absent and reads the outer edges', () => {
    const topology = parseArchitectureTopology(
      JSON.stringify({
        topology: 42,
        edges: [{ consumerRepo: 'a/b', providerRepo: 'c/d', kind: 'import', symbols: [] }],
      }),
    );
    expect(topology.edges).toHaveLength(1);
    expect(topology.edges[0]?.consumerFiles).toBeUndefined();
    expect(topology.edges[0]?.providerFiles).toBeUndefined();
  });

  it('refuses invalid JSON with the parser message', () => {
    expect(() => parseArchitectureTopology('{not json')).toThrow(/^topology is not valid JSON: /);
  });

  it('refuses a non-object document', () => {
    expect(() => parseArchitectureTopology('[]')).toThrow(
      'topology document must be a JSON object',
    );
    expect(() => parseArchitectureTopology('null')).toThrow(
      'topology document must be a JSON object',
    );
  });

  it('refuses a document without an edges array', () => {
    expect(() => parseArchitectureTopology('{}')).toThrow('topology must contain an "edges" array');
  });

  it('refuses a non-object edge', () => {
    expect(() => parseArchitectureTopology('{"edges":[null]}')).toThrow(
      'topology.edges[0]: must be an object',
    );
  });

  it.each([
    ['consumerRepo', 'missing "consumerRepo"'],
    ['providerRepo', 'missing "providerRepo"'],
  ] as const)('refuses an edge with an invalid %s', (field, message) => {
    const edge: Record<string, unknown> = {
      consumerRepo: 'a/b',
      providerRepo: 'c/d',
      kind: 'import',
      symbols: [],
    };
    edge[field] = '   ';
    expect(() => parseArchitectureTopology(JSON.stringify({ edges: [edge] }))).toThrow(
      `topology.edges[0]: "${field}" must be a non-empty string`,
    );
    expect(message.length).toBeGreaterThan(0);
  });

  it('refuses a missing required field entirely', () => {
    expect(() =>
      parseArchitectureTopology(
        JSON.stringify({
          edges: [{ providerRepo: 'c/d', kind: 'import', symbols: [] }],
        }),
      ),
    ).toThrow('topology.edges[0]: "consumerRepo" must be a non-empty string');
  });

  it.each([['unknown'], [7], [null]])('refuses dependency kind %s', (kind) => {
    expect(() =>
      parseArchitectureTopology(
        JSON.stringify({
          edges: [{ consumerRepo: 'a/b', providerRepo: 'c/d', kind, symbols: [] }],
        }),
      ),
    ).toThrow('topology.edges[0]: "kind" must be one of import, call, http, event, schema');
  });

  it.each([[['ok', 3]], ['not-an-array'], [undefined]] as const)(
    'refuses malformed symbols %s',
    (symbols) => {
      const edge: Record<string, unknown> = {
        consumerRepo: 'a/b',
        providerRepo: 'c/d',
        kind: 'import',
      };
      if (symbols !== undefined) edge['symbols'] = symbols;
      expect(() => parseArchitectureTopology(JSON.stringify({ edges: [edge] }))).toThrow(
        'topology.edges[0]: "symbols" must be an array of strings',
      );
    },
  );

  it.each([['consumerFiles'], ['providerFiles']] as const)(
    'refuses a non-string-list %s',
    (field) => {
      const edge: Record<string, unknown> = {
        consumerRepo: 'a/b',
        providerRepo: 'c/d',
        kind: 'import',
        symbols: [],
        [field]: 'not-a-list',
      };
      expect(() => parseArchitectureTopology(JSON.stringify({ edges: [edge] }))).toThrow(
        `topology.edges[0]: "${field}" must be an array of strings`,
      );
      edge[field] = [1];
      expect(() => parseArchitectureTopology(JSON.stringify({ edges: [edge] }))).toThrow(
        `topology.edges[0]: "${field}" must be an array of strings`,
      );
    },
  );
});

describe('assertValidArchitectureExplorer', () => {
  it('passes a model built by buildArchitectureExplorer', () => {
    const explorer = buildArchitectureExplorer({
      edges: [
        {
          consumerRepo: 'acme/web',
          providerRepo: 'acme/api',
          kind: 'http',
          symbols: ['GET /orders'],
        },
      ],
    });
    expect(() => assertValidArchitectureExplorer(explorer)).not.toThrow();
  });

  it('fails closed with every issue code and location', () => {
    const explorer = buildArchitectureExplorer({
      edges: [
        {
          consumerRepo: 'acme/web',
          providerRepo: 'acme/api',
          kind: 'http',
          symbols: ['GET /orders'],
        },
      ],
    });
    const first = explorer.nodes[0];
    if (first === undefined) throw new Error('fixture model has no nodes');
    const broken = { ...explorer, nodes: [...explorer.nodes, { ...first, evidence: [] }] };
    expect(() => assertValidArchitectureExplorer(broken)).toThrow(
      /^architecture model failed validation: duplicate-fqn@/,
    );
  });
});

describe('runArchitectureExplore', () => {
  it('writes the HTML into a nested directory and reports exact summary counts', () => {
    const topologyFile = writeScratch('topology.json', singleEdge);
    const outputFile = join(scratch, 'nested', 'deep', 'explorer.html');
    const result = runArchitectureExplore({ topologyFile, outputFile });
    const html = readFileSync(outputFile, 'utf8');
    expect(html).toBe(result.html);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('data-drill');
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(result.summary).toEqual({
      nodes: result.explorer.nodes.length,
      relations: result.explorer.relations.length,
      scopes: result.explorer.nodes.length,
      levels: 5,
      issues: 0,
      rootChildren: viewArchitecture(result.explorer).nodes.length,
    });
    expect(result.summary.nodes).toBeGreaterThan(0);
    expect(result.summary.relations).toBe(1);
    expect(result.summary.rootChildren).toBe(2);
  });

  it('writes the optional explorer JSON and carries title, system name and commit', () => {
    const topologyFile = writeScratch('topology-options.json', fixtureText);
    const outputFile = join(scratch, 'options', 'explorer.html');
    const jsonFile = join(scratch, 'options', 'nested', 'explorer.json');
    const result = runArchitectureExplore({
      topologyFile,
      outputFile,
      jsonFile,
      title: 'Acme architecture',
      systemName: 'acme',
      commit: 'abc1234',
    });
    const serialized = JSON.parse(readFileSync(jsonFile, 'utf8')) as Record<string, unknown>;
    expect(serialized).toEqual(result.explorer);
    expect(result.explorer.title).toBe('Acme architecture');
    expect(result.explorer.commit).toBe('abc1234');
    expect(result.explorer.root).toBe('system.acme');
    expect(readFileSync(outputFile, 'utf8')).toContain('Acme architecture');
  });
});

describe('formatArchitectureExploreSummary', () => {
  it('formats one deterministic line ending in a newline', () => {
    const topologyFile = writeScratch('topology-summary.json', singleEdge);
    const result = runArchitectureExplore({
      topologyFile,
      outputFile: join(scratch, 'summary.html'),
    });
    const line = formatArchitectureExploreSummary(result);
    expect(line).toBe(
      `Architecture explorer: ${String(result.summary.nodes)} nodes, 1 facts, ${String(result.summary.nodes)} drill-down scopes, 2 top-level repositories across 5 levels; validation 0 issue(s)\n`,
    );
  });
});

describe('executeArchitectureExploreCommand', () => {
  it('returns streams and exit code 0 on success', async () => {
    const topologyFile = writeScratch('topology-exec.json', singleEdge);
    const outputFile = join(scratch, 'exec', 'explorer.html');
    const outcome = await executeArchitectureExploreCommand({
      topology: topologyFile,
      output: outputFile,
      title: 'Acme map',
      systemName: 'acme',
      commit: 'deadbeef',
      json: join(scratch, 'exec', 'explorer.json'),
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr).toBe(`Wrote ${outputFile}\n`);
    expect(outcome.stdout).toContain('Architecture explorer:');
    expect(outcome.stdout).toContain('validation 0 issue(s)');
  });

  it('requires --topology or --workspace', async () => {
    const outcome = await executeArchitectureExploreCommand({ output: join(scratch, 'x.html') });
    expect(outcome).toEqual({
      stdout: '',
      stderr:
        '[code-analyzer] one of --topology <file> or --workspace <repo>=<directory> is required\n',
      exitCode: 2,
    });
  });

  it('requires --output', async () => {
    const outcome = await executeArchitectureExploreCommand({ topology: fixturePath });
    expect(outcome).toEqual({
      stdout: '',
      stderr: '[code-analyzer] --output <file> is required\n',
      exitCode: 2,
    });
  });

  it.each([
    ['topology', 5],
    ['output', true],
    ['title', ''],
    ['systemName', '   '],
    ['commit', 0],
    ['json', ' '],
  ] as const)('refuses a malformed --%s option', async (key, value) => {
    const outcome = await executeArchitectureExploreCommand({
      topology: fixturePath,
      output: join(scratch, 'never.html'),
      [key]: value,
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stdout).toBe('');
    expect(outcome.stderr).toBe(`[code-analyzer] --${key} must be a non-empty string\n`);
  });

  it('reports missing topology files through the same error channel', async () => {
    const outcome = await executeArchitectureExploreCommand({
      topology: join(scratch, 'absent.json'),
      output: join(scratch, 'never.html'),
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toMatch(/^\[code-analyzer\] ENOENT: no such file or directory/);
  });

  it('stringifies a non-Error thrown while reading an option', async () => {
    const raw: Record<string, unknown> = { output: join(scratch, 'never.html') };
    Object.defineProperty(raw, 'topology', {
      enumerable: true,
      get(): string {
        throw 'raw failure';
      },
    });
    const outcome = await executeArchitectureExploreCommand(raw);
    expect(outcome).toEqual({
      stdout: '',
      stderr: '[code-analyzer] raw failure\n',
      exitCode: 2,
    });
  });
});
