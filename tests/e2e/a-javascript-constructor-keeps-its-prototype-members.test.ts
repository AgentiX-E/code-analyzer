// @code-analyzer — a published constructor written as a `function`, and the prototype methods it exposes.
//
// **Why this file exists.** `BaseComponent.prototype.setState = function (state) { ... }` is how a JavaScript library
// declares a method on a constructor that is a `function`, not a `class`. On `preactjs/preact@10.25.4` the product
// reported those methods as dead because the reachability pass only accepted `Class` nodes as member owners and the
// JavaScript provider recorded only `assignedTo`, never `enclosingClass`. **A user story, not a package's:** "I
// indexed a library whose exported component is a function constructor; it exposes `setState` and `forceUpdate` on
// the prototype, and the dead-code report should not tell me the library's own API is dead."
//
// **What would make this pass for the wrong reason.** An untouched copy of the constructor's class expression name in
// a second file would have collided on the qualified name; the fixture declares a class expression too, because that
// was the other real defect the Preact checkout exposed. And a private prototype method remains dead, because an edge
// that exempts every prototype assignment would pass the first assertions and mean the opposite of what it claims.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-js-prototype-members');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const COMPONENT_JS = [
  'export function BaseComponent(props) {',
  '  this.props = props;',
  '}',
  '',
  'BaseComponent.prototype.setState = function setState(state) {',
  '  this.state = state;',
  '};',
  '',
  'BaseComponent.prototype.forceUpdate = function forceUpdate(cb) {',
  '  if (cb) cb();',
  '};',
  '',
  'BaseComponent.prototype._internal = function internal() {',
  '  return 1;',
  '};',
  '',
].join('\n');

const INDEX_JS = ["export { BaseComponent as Component } from './component.js';", ''].join('\n');

const THROW_JS = [
  'const ThrowErr = class { render() { return null; } };',
  '',
  'function orphan() {',
  '  return 2;',
  '}',
  '',
  'export { ThrowErr };',
  '',
].join('\n');

describe('a published function constructor keeps its prototype members', () => {
  it('does not report the exported API as dead, and still reports a private prototype method', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(join(SCRATCH, 'src'), { recursive: true });
    writeFileSync(join(SCRATCH, 'src', 'component.js'), COMPONENT_JS);
    writeFileSync(join(SCRATCH, 'src', 'index.js'), INDEX_JS);
    writeFileSync(join(SCRATCH, 'src', 'throw.js'), THROW_JS);

    const ctx = {
      projectId: 'js-prototype-members-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const { graph } = await new PipelineOrchestrator(createAllPhases()).execute(ctx);

    const nodesNamed = (name: string) =>
      [...graph.nodes.values()].filter((node) => node.name === name && node.label !== 'File');
    expect(nodesNamed('BaseComponent').length).toBeGreaterThan(0);
    expect(nodesNamed('setState').length).toBeGreaterThan(0);
    expect(nodesNamed('forceUpdate').length).toBeGreaterThan(0);

    // **The capture the JavaScript provider had to record.** `enclosingClass` is the membership fact; the qualified
    // name is not rewritten, so two files' class expressions cannot collide on it.
    const setState = nodesNamed('setState')[0]!;
    expect(setState.properties['enclosingClass']).toBe('BaseComponent');
    expect(String(setState.qualifiedName)).not.toContain('BaseComponent.setState');

    const report = computeReachability(graph);
    const dead = report.dead.map((symbol) => symbol.name);
    expect(dead).not.toContain('setState');
    expect(dead).not.toContain('forceUpdate');

    const published = report.published.map((symbol) => symbol.name);
    expect(published).toContain('setState');
    expect(published).toContain('forceUpdate');
    expect(report.published.find((symbol) => symbol.name === 'setState')?.because).toContain(
      'public member of the published class `BaseComponent`',
    );

    // **The decoy in each direction.** `_internal` is on the same prototype but is not public API, and `orphan` is
    // exported but never called or re-exported by the entry — both stay findings, so the fix is not a blanket
    // exemption for prototype assignments or for exported names.
    expect(dead).toContain('_internal');
    expect(dead).toContain('orphan');
  });
});
