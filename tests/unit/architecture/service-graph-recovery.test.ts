// @code-analyzer/intelligence — service-level architecture recovery (R-287)
//
// Synthetic polyglot workspaces pin the deterministic recovery rules: manifest environment bindings name sibling
// services by URL, host:port or bare `<SERVICE>_HOST`, and source files reference those variables or literals with
// file/line markers. The real PolyEats corpus is measured separately by `scripts/architecture-polyeats.ts`.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { recoverServiceGraph, summarizeServiceGraph } from '@code-analyzer/intelligence';

const scratch = mkdtempSync(join(tmpdir(), 'service-graph-recovery-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function write(root: string, relative: string, contents: string): void {
  const absolute = join(root, relative);
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, contents, 'utf8');
}

describe('service graph recovery', () => {
  const root = join(scratch, 'workspace');
  const compose = join(root, 'docker-compose.yml');
  write(
    root,
    'services/web/src/client.ts',
    'const url = `http://api:8080/orders`;\nconst auth = process.env.AUTH_URL;\nconst self = process.env.SELF_URL;\nconst dup = "http://api/x http://api/x http://web:8080 localhost:9999 web:8080";\nconst other = "http://github.com/x";\n',
  );
  write(root, 'services/web/src/extra.ts', 'const api = process.env.API_ADDR;\n');
  write(root, 'services/web/Makefile', 'all:\n\techo hi\n');
  symlinkSync('src/client.ts', join(root, 'services/web/link.ts'));
  write(root, 'services/web/node_modules/ignored.js', 'const api = "http://api:8080";\n');
  write(
    root,
    'services/api/src/main.py',
    'MENU = os.environ["MENU_URL"]\nDB = os.getenv("POSTGRES_URL")\n# api:9090 self\n',
  );
  write(root, 'services/api/notes.txt', 'http://web:8080\n');
  write(root, 'services/menu/app.go', 'target := "api:9090"\n');
  write(
    root,
    'services/worker/main.java',
    'GRPC("worker-state"); // WORKER_STATE_HOST read elsewhere\n',
  );
  mkdirSync(join(root, 'services/auth'), { recursive: true });
  mkdirSync(join(root, 'services/worker-state'), { recursive: true });
  write(
    root,
    'docker-compose.yml',
    [
      'x-shared: &shared',
      '  AUTH_URL: http://auth:8080/.well-known/jwks.json',
      '  POSTGRES_URL: jdbc:postgresql://postgres:5432/api',
      'services:',
      '  web:',
      '    environment:',
      '      <<: *shared',
      '      MENU_URL: "http://menu:8080"',
      '  api:',
      '    environment:',
      '      - MENU_URL=http://menu:8080',
      '      - AUTH_HOST=auth',
      '      - UNKNOWN_URL=http://elsewhere:9000',
      '      - SELF_URL=http://web:8080',
      '  worker:',
      '    environment:',
      '      WORKER_STATE_HOST: worker-state',
      '      WORKER_STATE_BARE: worker-state',
      '      API_ADDR: api:9090',
    ].join('\n'),
  );

  const services = new Map([
    ['web', join(root, 'services/web')],
    ['api', join(root, 'services/api')],
    ['menu', join(root, 'services/menu')],
    ['auth', join(root, 'services/auth')],
    ['worker', join(root, 'services/worker')],
    ['worker-state', join(root, 'services/worker-state')],
  ]);
  const recovery = recoverServiceGraph({ serviceRoots: services, manifests: [compose] });

  it('parses manifest bindings and ignores unknown or non-service values', () => {
    expect(recovery.bindings).toEqual([
      { variable: 'API_ADDR', callees: ['api'] },
      { variable: 'AUTH_HOST', callees: ['auth'] },
      { variable: 'AUTH_URL', callees: ['auth'] },
      { variable: 'MENU_URL', callees: ['menu'] },
      { variable: 'SELF_URL', callees: ['web'] },
      { variable: 'WORKER_STATE_HOST', callees: ['worker-state'] },
    ]);
    expect(recovery.services).toEqual(['api', 'auth', 'menu', 'web', 'worker', 'worker-state']);
  });

  it('recovers edges from environment references and literals with markers', () => {
    const webApi = recovery.edges.find((edge) => edge.caller === 'web' && edge.callee === 'api');
    expect(webApi?.markers).toEqual([
      { kind: 'literal-url', path: 'src/client.ts', line: 1, probe: 'http://api' },
      { kind: 'literal-url', path: 'src/client.ts', line: 4, probe: 'http://api' },
      { kind: 'manifest-env', path: 'src/extra.ts', line: 1, probe: 'API_ADDR' },
    ]);
    const webAuth = recovery.edges.find((edge) => edge.caller === 'web' && edge.callee === 'auth');
    expect(webAuth?.markers).toEqual([
      { kind: 'manifest-env', path: 'src/client.ts', line: 2, probe: 'AUTH_URL' },
    ]);
    const apiMenu = recovery.edges.find((edge) => edge.caller === 'api' && edge.callee === 'menu');
    expect(apiMenu?.markers).toEqual([
      { kind: 'manifest-env', path: 'src/main.py', line: 1, probe: 'MENU_URL' },
    ]);
    const menuApi = recovery.edges.find((edge) => edge.caller === 'menu' && edge.callee === 'api');
    expect(menuApi?.markers).toEqual([
      { kind: 'literal-host-port', path: 'app.go', line: 1, probe: 'api:9090' },
    ]);
  });

  it('never emits self edges and ignores skipped directories and non-source files', () => {
    expect(recovery.edges.every((edge) => edge.caller !== edge.callee)).toBe(true);
    // node_modules is skipped, so web never gains a second marker for api and api never gains a host-port marker.
    const webApi = recovery.edges.find((edge) => edge.caller === 'web' && edge.callee === 'api');
    expect(webApi?.markers).toHaveLength(3);
    const apiWeb = recovery.edges.find((edge) => edge.caller === 'api' && edge.callee === 'web');
    expect(apiWeb).toBeUndefined();
    expect(recovery.edges.some((edge) => edge.caller === 'api' && edge.callee === 'api')).toBe(
      false,
    );
  });

  it('recovers bare _HOST bindings and excludes underscore-prefixed bare values', () => {
    const workerState = recovery.edges.find(
      (edge) => edge.caller === 'worker' && edge.callee === 'worker-state',
    );
    expect(workerState?.markers[0]?.probe).toBe('WORKER_STATE_HOST');
    expect(recovery.bindings.some((binding) => binding.variable === 'WORKER_STATE_BARE')).toBe(
      false,
    );
  });

  it('is deterministic and summarizes marker counts', () => {
    const again = recoverServiceGraph({ serviceRoots: services, manifests: [compose] });
    expect(JSON.stringify(again)).toBe(JSON.stringify(recovery));
    expect(summarizeServiceGraph(recovery)).toContain('6 services, 5 edges');
    expect(summarizeServiceGraph(recovery)).toContain('manifest-env');
  });

  it('handles a workspace without manifests or edges', () => {
    mkdirSync(join(scratch, 'solo'), { recursive: true });
    const empty = recoverServiceGraph({
      serviceRoots: new Map([['solo', join(scratch, 'solo')]]),
    });
    expect(empty.edges).toEqual([]);
    expect(empty.bindings).toEqual([]);
    expect(summarizeServiceGraph(empty)).toContain('1 services, 0 edges');
    const emptyRoot = join(scratch, 'empty-service');
    mkdirSync(emptyRoot, { recursive: true });
    writeFileSync(join(emptyRoot, 'readme.txt'), 'nothing', 'utf8');
    const scanned = recoverServiceGraph({
      serviceRoots: new Map([['empty', emptyRoot]]),
      manifests: [],
    });
    expect(scanned.edges).toEqual([]);
  });
});
