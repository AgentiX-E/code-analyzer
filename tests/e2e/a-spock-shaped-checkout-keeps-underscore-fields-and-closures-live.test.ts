// @code-analyzer — a Spock-shaped checkout whose Java and Groovy files exposed three defects in the
// resolver, the reachability pass and the Groovy text reader.
//
// **The user story.** "I index spock-core as my second Groovy corpus. Its `Specification.java` declares
// `public static final Object _ = Wildcard.INSTANCE;`, its `GroovyUtil.groovy` passes a closure to
// `findAll`, and its `SourceToAstNodeAndSourceTranspiler.groovy` says `//Override class file version` in a
// comment. Indexing must not throw, the underscore field must exist as a member, and none of the three
// spellings may appear in the dead-code report."
//
// **What the pipeline had to be taught.** tree-sitter-java parses `_` as an `underscore_pattern`, which the
// resolver did not read (it crashed when the initializer was not a bare identifier and filed the
// initializer's name when it was); a Groovy closure literal is a synthetic `closure_<line>` function
// definition with no call site by construction and is not a dead named declaration; and the parser-less
// Groovy reader scanned raw text, so a comment declaring `class file` became a class symbol.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-spock-core');
const JAVA = join(
  SCRATCH,
  'spock-core',
  'src',
  'main',
  'java',
  'spock',
  'lang',
  'Specification.java',
);
const GROOVY = join(
  SCRATCH,
  'spock-core',
  'src',
  'main',
  'groovy',
  'org',
  'spockframework',
  'util',
  'GroovyUtil.groovy',
);
const TRANSPILER = join(
  SCRATCH,
  'spock-core',
  'src',
  'main',
  'groovy',
  'spock',
  'util',
  'SourceToAstNodeAndSourceTranspiler.groovy',
);

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const SOURCES: Record<string, string> = {
  [JAVA]: [
    'package spock.lang;',
    '',
    'public class Specification {',
    '  public static final Object _ = Wildcard.INSTANCE;',
    '  private final Object context = null;',
    '  public Object getSpecificationContext() { return context; }',
    '}',
    '',
  ].join('\n'),
  [GROOVY]: [
    'package org.spockframework.util',
    '',
    'class GroovyUtil {',
    '  static void tryAll(Closure... blocks) {',
    '    Exception exception = null',
    '    for (block in blocks) {',
    '      try {',
    '        block()',
    '      } catch (Exception e) {',
    '        if (!exception) {',
    '          exception = e',
    '        }',
    '      }',
    '    }',
    '    if (exception) throw exception',
    '  }',
    '',
    '  static Map filterNullValues(Map input) {',
    '    input.findAll { key, value -> value != null }',
    '  }',
    '}',
    '',
  ].join('\n'),
  [TRANSPILER]: [
    'package spock.util',
    '',
    'class SourceToAstNodeAndSourceTranspiler {',
    '  void visit(int version) {',
    '    //Override class file version to Java 8 as a default, because otherwise different',
    '    // Groovy/Java combinations will create different outputs.',
    '    version = 52',
    '  }',
    '}',
    '',
  ].join('\n'),
};

describe('a Spock-shaped checkout', () => {
  it('indexes the underscore field without a crash and reports no synthetic or comment symbol as dead', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    for (const [path, content] of Object.entries(SOURCES)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }

    const ctx = {
      projectId: 'spock-core-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const pipeline = await new PipelineOrchestrator(createAllPhases()).execute(ctx);
    expect(pipeline.errors.filter((error) => error.phaseId !== 'tools')).toEqual([]);
    const { graph } = pipeline;
    const report = computeReachability(graph);
    const dead = report.dead.map((symbol) => symbol.name);

    // **The underscore field is a member of the Java class.** tree-sitter-java parses `_` as an
    // `underscore_pattern`; the resolver read only `identifier`, crashed on the qualified initializer and
    // would have filed `INSTANCE` as the field name.
    const underscore = [...graph.nodes.values()].find(
      (node) => node.name === '_' && node.filePath === JAVA,
    );
    expect(underscore, 'the `_` field should be a graph node').toBeDefined();

    // **No closure literal, no comment symbol, and nothing else in this checkout is dead.** Every
    // declaration here is either published or reached.
    expect(dead).toEqual([]);
    expect(dead.some((name) => name.startsWith('closure_'))).toBe(false);
    expect(dead).not.toContain('file');

    // **The comment did not create a class named `file`.** The real class names are the only ones filed
    // from the transpiler file.
    const classesInTranspiler = [...graph.nodes.values()]
      .filter((node) => node.filePath === TRANSPILER && node.label === 'Class')
      .map((node) => node.name);
    expect(classesInTranspiler).toEqual(['SourceToAstNodeAndSourceTranspiler']);
  });
});
