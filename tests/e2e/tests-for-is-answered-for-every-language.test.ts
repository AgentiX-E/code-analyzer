// @code-analyzer — `tests_for` over a repository that holds more than one language, end to end through HTTP.
//
// **A user's story:** "One checkout holds a TypeScript module and a Python module, each with its own test file. I
// open the project, ask which tests cover a symbol, and get the test file back for either language." Nothing is
// simulated: the pipeline indexes a real directory, the tool reads the graph the server holds, and the route is
// called the way the browser calls it.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

const SCRATCH = fixedScratch('code-analyzer-tests-for-languages');
const REPO = join(SCRATCH, 'repo');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFixture(): void {
  mkdirSync(join(REPO, 'src'), { recursive: true });
  mkdirSync(join(REPO, 'tests'), { recursive: true });
  writeFileSync(
    join(REPO, 'src', 'ledger.ts'),
    'export function sumUp(values: number[]): number {\n  return values.reduce((a, b) => a + b, 0);\n}\n',
    'utf8',
  );
  writeFileSync(
    join(REPO, 'src', 'ledger.test.ts'),
    "import { sumUp } from './ledger';\n\ntest('sumUp', () => {\n  expect(sumUp([1, 2])).toBe(3);\n});\n",
    'utf8',
  );
  writeFileSync(
    join(REPO, 'src', 'ledger.py'),
    'def total(values):\n    """Add the values."""\n    return sum(values)\n',
    'utf8',
  );
  writeFileSync(join(REPO, 'tests', '__init__.py'), '', 'utf8');
  writeFileSync(
    join(REPO, 'tests', 'test_ledger.py'),
    'from ledger import total\n\n\ndef test_total():\n    assert total([1, 2]) == 3\n',
    'utf8',
  );
}

describe('tests_for answers for a TypeScript module and a Python module alike', () => {
  it('returns the covering test file for a symbol in either language', async () => {
    writeFixture();
    const store = new InMemoryGraphStore();
    const registry = createToolRegistry();
    const indexed = await registry.execute(
      'analyze_repository',
      { path: REPO, projectId: 'ledgers' },
      new ToolContextImpl(store),
    );
    expect(indexed.isError).not.toBe(true);
    expect(store.getAllNodes().length).toBeGreaterThan(0);

    const server = await createServer({
      registry,
      graphStore: store,
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    try {
      const ask = async (symbol: string): Promise<Record<string, unknown>> => {
        const response = await server.app.inject({
          method: 'POST',
          url: '/api/v1/tools/call',
          payload: { tool: 'tests_for', args: { projectId: 'ledgers', symbol } },
        });
        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body) as {
          success: boolean;
          content: Array<{ text?: string }>;
        };
        expect(body.success).toBe(true);
        return JSON.parse(body.content[0]?.text ?? '{}') as Record<string, unknown>;
      };

      const typescript = await ask('sumUp');
      expect(typescript['found']).toBe(true);
      expect(typescript['tested']).toBe(true);
      expect(
        (typescript['tests'] as Array<{ filePath: string }>).some((test) =>
          test.filePath.endsWith('ledger.test.ts'),
        ),
      ).toBe(true);

      const python = await ask('total');
      expect(python['found']).toBe(true);
      expect(python['tested']).toBe(true);
      expect(
        (python['tests'] as Array<{ filePath: string }>).some((test) =>
          test.filePath.endsWith('test_ledger.py'),
        ),
      ).toBe(true);
    } finally {
      await server.stop();
    }
  });
});
