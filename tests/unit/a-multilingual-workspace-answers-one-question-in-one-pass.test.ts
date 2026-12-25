/**
 * **A multilingual workspace is one question and one scope, and a question that names a repository is answered about it**
 * (R-347, capability #28: a multilingual, multi-repository question is answered in one pass).
 *
 * The end-to-end case asks released checkouts in three languages. This unit suite holds the two decisions that make a
 * workspace answerable in one pass: `resolveScope` narrows a question to the one distinctive repository it names and
 * refuses to choose when the question names two (a comparison must reach both), and `askCodebase` reports that scope
 * beside blocks from the same store across Java, Kotlin and Python.
 */
import { describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  HybridSearchEngine,
  askCodebase,
  resolveScope,
} from '../../packages/intelligence/src/index.js';

import type { GraphNode } from '../../packages/shared/src/index.js';

function nodeOf(
  id: number,
  projectId: string,
  name: string,
  filePath: string,
  language: string,
  doc: string,
): GraphNode {
  return {
    id,
    projectId,
    label: 'Function',
    name,
    qualifiedName: `${projectId}:${filePath}:${name}`,
    filePath,
    startLine: id,
    endLine: id + 3,
    language,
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

function workspace(): { store: InMemoryGraphStore; search: HybridSearchEngine } {
  const store = new InMemoryGraphStore();
  store.insertNode(
    nodeOf(
      1,
      'acme/petclinic',
      'parseConfig',
      'src/main/java/Config.java',
      'java',
      'parses the yaml config into the petclinic settings',
    ),
  );
  store.insertNode(
    nodeOf(
      2,
      'acme/petclinic',
      'loadConfig',
      'src/main/kotlin/Config.kt',
      'kotlin',
      'loads the petclinic config from the application yaml file',
    ),
  );
  store.insertNode(
    nodeOf(
      3,
      'acme/flasky',
      'parse_config',
      'src/flasky/config.py',
      'python',
      'parses the config mapping for a flasky application',
    ),
  );
  store.insertNode(
    nodeOf(4, 'acme/flasky', 'make_app', 'src/flasky/app.py', 'python', 'creates the flasky app'),
  );
  const search = new HybridSearchEngine(store);
  search.initialize();
  return { store, search };
}

describe('a multilingual workspace answers one question in one pass', () => {
  it('names the one repository a question mentions, and refuses to pick between two', () => {
    expect(
      resolveScope('where does express mount middleware', ['pallets/flask', 'expressjs/express']),
    ).toEqual({ projectId: 'expressjs/express', name: 'express' });
    expect(
      resolveScope('how does flask session differ from werkzeug', [
        'pallets/flask',
        'pallets/werkzeug',
      ]),
    ).toBeNull();
    // **A generic repository name is the ordinary word**, so it scopes nothing.
    expect(resolveScope('where does the api cache responses', ['acme/api'])).toBeNull();
    expect(resolveScope('how does spring petclinic map routes', ['acme/spring-petclinic'])).toEqual(
      {
        projectId: 'acme/spring-petclinic',
        name: 'spring-petclinic',
      },
    );
  });

  it('answers a question naming one repository from that repository only, across its languages', async () => {
    const { store, search } = workspace();
    const answer = await askCodebase({
      question: 'how does petclinic parse the config yaml',
      store,
      search,
      options: { generate: false },
    });
    expect(answer.scope).toMatchObject({ projectId: 'acme/petclinic' });
    expect(answer.context.every((block) => block.qualifiedName.startsWith('acme/petclinic:'))).toBe(
      true,
    );
    expect(
      answer.context.some((block) => block.qualifiedName.includes('Config.java')) ||
        answer.context.some((block) => block.qualifiedName.includes('Config.kt')),
    ).toBe(true);
    expect(answer.context.some((block) => block.qualifiedName.startsWith('acme/flasky:'))).toBe(
      false,
    );
  });

  it('searches the whole workspace when the question names two repositories', async () => {
    const { store, search } = workspace();
    const answer = await askCodebase({
      question: 'how do petclinic and flasky parse the config',
      store,
      search,
      options: { generate: false },
    });
    expect(answer.scope).toBeNull();
    // **The pool is file paths, not qualified names**: both repositories' files must survive the collapse when
    // neither repository can be chosen, or the comparison the question asks for would be answered from one side.
    const files = new Set(answer.rankedPool.map((entry) => entry.filePath));
    expect(
      [...files].some((file) => file.endsWith('Config.java') || file.endsWith('Config.kt')),
    ).toBe(true);
    expect([...files].some((file) => file.endsWith('config.py') || file.endsWith('app.py'))).toBe(
      true,
    );
  });
});
