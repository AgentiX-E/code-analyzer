// The workspace indexer hands its telemetry port and observer hooks to the pipeline it runs.
//
// `IndexOptions` gained optional `telemetry`/`hooks` so a host that indexes a multi-repo workspace with
// `pipeline: true` can observe those runs the same way it observes a single-repo pipeline. The assertion is
// that the options reach the orchestrator: the hook sees the run's lifecycle and the recording telemetry
// holds the run span, while the index result is unchanged.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RecordingTelemetry } from '@code-analyzer/core';
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { afterEach, describe, expect, it } from 'vitest';

import { CrossRepoIndexer } from '../cross-repo/cross-repo-indexer.js';
import { RepoGroupManager } from '../cross-repo/repo-group-manager.js';

import type { PipelineHooks } from '@code-analyzer/shared';

let roots: string[] = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function makeCheckout(): string {
  const root = mkdtempSync(join(tmpdir(), 'ca-index-observability-'));
  roots.push(root);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'src', 'helper.ts'),
    ['export function helper(): number {', '  return 1;', '}', ''].join('\n'),
    'utf-8',
  );
  return root;
}

describe('CrossRepoIndexer observability options', () => {
  it('forwards hooks and telemetry to the pipeline it runs', async () => {
    const store = new InMemoryGraphStore();
    const groups = new RepoGroupManager();
    groups.createGroup('g1', 'one-repo', 'a workspace of one');
    const indexer = new CrossRepoIndexer(store, groups);

    const events: string[] = [];
    const hooks: PipelineHooks = {
      onPipelineStart(e) {
        events.push(`start:${e.projectId}`);
      },
      onPipelineEnd(e) {
        events.push(`end:${e.status}`);
      },
    };
    const telemetry = new RecordingTelemetry();

    await indexer.indexSingleRepo('one-repo', makeCheckout(), {
      pipeline: true,
      hooks,
      telemetry,
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toBe('start:one-repo');
    expect(events[1]!.startsWith('end:')).toBe(true);
    const runSpan = telemetry.spans.find((span) => span.name === 'pipeline.run');
    expect(runSpan).toBeDefined();
    expect(runSpan?.attributes['project.id']).toBe('one-repo');

    // The index still holds the symbol the checkout declares.
    expect(store.getAllNodes().some((node) => node.name === 'helper')).toBe(true);
  });

  it('leaves the run untouched when no observability options are passed', async () => {
    const store = new InMemoryGraphStore();
    const groups = new RepoGroupManager();
    groups.createGroup('g2', 'no-hooks', 'a workspace of one');
    const indexer = new CrossRepoIndexer(store, groups);
    await indexer.indexSingleRepo('no-hooks', makeCheckout(), { pipeline: true });
    expect(store.getAllNodes().some((node) => node.name === 'helper')).toBe(true);
  });
});
