// @code-analyzer/server — Architecture route tests

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  assertValidArchitectureModel,
  compileArchitectureDocument,
  registerArchitectureRoutes,
} from '../routes/architecture.js';
import { resolveConfig } from '../server-config.js';

import type { ArchitectureExplorer } from '@code-analyzer/intelligence';
import type { FastifyInstance } from 'fastify';

const TOPOLOGY = {
  edges: [
    {
      consumerRepo: 'acme/web',
      providerRepo: 'acme/api',
      kind: 'http',
      symbols: ['fetchOrder'],
      consumerFiles: ['src/client.ts'],
      providerFiles: ['src/orders.ts'],
    },
  ],
};

describe('architecture explorer route', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerArchitectureRoutes(app, resolveConfig());
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('compiles an inline topology into explorer HTML and a counted summary', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: {
        topology: TOPOLOGY,
        title: 'Acme map',
        systemName: 'acme',
        commit: '0123456789abcdef0123456789abcdef01234567',
      },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      html: string;
      summary: {
        title: string;
        root: string;
        commit: string | null;
        nodes: number;
        relations: number;
        scopes: number;
        levels: number;
        issues: number;
        rootChildren: number;
      };
    }>();
    expect(body.summary.title).toBe('Acme map');
    expect(body.summary.root).toBe('system.acme');
    expect(body.summary.commit).toBe('0123456789abcdef0123456789abcdef01234567');
    expect(body.summary.relations).toBe(1);
    expect(body.summary.nodes).toBeGreaterThan(5);
    expect(body.summary.scopes).toBe(body.summary.nodes);
    expect(body.summary.levels).toBe(5);
    expect(body.summary.issues).toBe(0);
    expect(body.summary.rootChildren).toBe(2);
    expect(body.html).toContain('<!DOCTYPE html>');
    expect(body.html).toContain('const DATA =');
    expect(body.html).toContain('Acme map');
  });

  it('accepts the fixture envelope with topology nested and omits optional fields', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: { topology: { topology: TOPOLOGY } },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ summary: { title: string; commit: string | null } }>();
    expect(body.summary.title).toBe('workspace architecture');
    expect(body.summary.commit).toBeNull();
  });

  it('refuses a non-object body', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: [],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'INVALID_TOPOLOGY',
      message: 'request body must be a JSON object',
    });
  });

  it('refuses a body without a topology field', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'INVALID_TOPOLOGY',
      message: 'request body must include a "topology" field',
    });
  });

  it('refuses a malformed edge with the parser message', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: {
        topology: {
          edges: [
            { consumerRepo: 'acme/web', providerRepo: 'acme/api', kind: 'bogus', symbols: [] },
          ],
        },
      },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json<{ error: string; message: string }>();
    expect(body.error).toBe('INVALID_TOPOLOGY');
    expect(body.message).toContain('"kind" must be one of');
  });

  it('refuses a blank or non-string override', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: { topology: TOPOLOGY, title: '' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      message: '"title" must be a non-empty string',
    });

    const numeric = await app.inject({
      method: 'POST',
      url: '/api/v1/architecture/explore',
      payload: { topology: TOPOLOGY, systemName: 4 },
    });
    expect(numeric.statusCode).toBe(400);
    expect(numeric.json()).toMatchObject({
      message: '"systemName" must be a non-empty string',
    });
  });

  it('turns an unexpected non-Error throw into a message', () => {
    expect(() => compileArchitectureDocument(null)).toThrow(/request body must be a JSON object/);
  });

  it('fails closed when the validation pass reports an issue', () => {
    const explorer = {
      version: '1.0',
      title: 'broken',
      root: 'system.root',
      nodes: [
        {
          id: 'bad',
          fqn: 'bad fqn',
          name: 'root',
          kind: 'system',
          level: 'system',
          parent: null,
          children: [],
          evidence: [],
        },
      ],
      relations: [],
      specification: {
        levels: ['system'],
        nodeKinds: ['system'],
        relationKinds: [],
      },
      commit: null,
    } as unknown as ArchitectureExplorer;
    expect(() => assertValidArchitectureModel(explorer)).toThrow(
      /^architecture model failed validation: invalid-fqn@/,
    );
  });
});
