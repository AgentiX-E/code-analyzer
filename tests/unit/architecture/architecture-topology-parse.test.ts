// @code-analyzer — one topology parser for every surface (R-280)
//
// The CLI and the MCP tool both call `parseArchitectureTopologyValue`, so an edge one surface refuses cannot be
// admitted by the other. These cases pin the accepted shapes (bare `{ edges }` and the fixture envelope), the
// optional file lists, and every refusal message.

import { describe, expect, it } from 'vitest';

import { parseArchitectureTopologyValue } from '@code-analyzer/intelligence';

const edge = {
  consumerRepo: 'acme/web',
  providerRepo: 'acme/api',
  kind: 'http',
  symbols: ['GET /orders'],
};

describe('parseArchitectureTopologyValue', () => {
  it('accepts a bare { edges } document and preserves optional file lists', () => {
    const topology = parseArchitectureTopologyValue({
      edges: [
        { ...edge, consumerFiles: ['web/src/client.ts'], providerFiles: ['api/src/routes.ts'] },
      ],
    });
    expect(topology.edges).toEqual([
      {
        ...edge,
        consumerFiles: ['web/src/client.ts'],
        providerFiles: ['api/src/routes.ts'],
      },
    ]);
  });

  it('accepts the fixture envelope { topology: { edges } }', () => {
    const topology = parseArchitectureTopologyValue({ topology: { edges: [edge] } });
    expect(topology.edges).toHaveLength(1);
    expect(topology.edges[0]).toEqual(edge);
  });

  it('treats a non-object topology property as absent and reads the outer edges', () => {
    const topology = parseArchitectureTopologyValue({ topology: 42, edges: [edge] });
    expect(topology.edges).toHaveLength(1);
  });

  it('refuses a document or edge list that is not the accepted shape', () => {
    expect(() => parseArchitectureTopologyValue(null)).toThrow(
      'topology document must be a JSON object',
    );
    expect(() => parseArchitectureTopologyValue([])).toThrow(
      'topology document must be a JSON object',
    );
    expect(() => parseArchitectureTopologyValue({})).toThrow(
      'topology must contain an "edges" array',
    );
  });

  it('names the exact edge field that is malformed', () => {
    expect(() => parseArchitectureTopologyValue({ edges: [null] })).toThrow(
      'topology.edges[0]: must be an object',
    );
    expect(() =>
      parseArchitectureTopologyValue({ edges: [{ ...edge, consumerRepo: ' ' }] }),
    ).toThrow('topology.edges[0]: "consumerRepo" must be a non-empty string');
    expect(() => parseArchitectureTopologyValue({ edges: [{ ...edge, providerRepo: 7 }] })).toThrow(
      'topology.edges[0]: "providerRepo" must be a non-empty string',
    );
    expect(() =>
      parseArchitectureTopologyValue({ edges: [{ ...edge, kind: 'carrier-pigeon' }] }),
    ).toThrow('topology.edges[0]: "kind" must be one of import, call, http, event, schema');
    expect(() =>
      parseArchitectureTopologyValue({ edges: [{ ...edge, symbols: 'GET /orders' }] }),
    ).toThrow('topology.edges[0]: "symbols" must be an array of strings');
    expect(() =>
      parseArchitectureTopologyValue({ edges: [{ ...edge, consumerFiles: ['ok', 3] }] }),
    ).toThrow('topology.edges[0]: "consumerFiles" must be an array of strings');
    expect(() =>
      parseArchitectureTopologyValue({ edges: [{ ...edge, providerFiles: 'api/src/routes.ts' }] }),
    ).toThrow('topology.edges[0]: "providerFiles" must be an array of strings');
  });
});
