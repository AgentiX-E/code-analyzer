// `pipeline.files.processed` counts every file the parse phase processed, by language and outcome.
//
// **A single total cannot answer the two questions an operator asks**: which language is failing, and whether a file
// was parsed, failed, or had no parser at all. The counter is emitted by the orchestrator from the records the scan
// and parse phases already keep, so its sums always equal the phase's own totals - including the paths a capped
// artifact never named, which are attributed to `unknown` rather than dropped.

import { RecordingTelemetry } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import { PipelineOrchestrator } from '../orchestrator.js';

import type { ExecutablePhase, PhaseExecutionResult } from '../phase-helpers.js';
import type { PipelineContext, PipelinePhaseId } from '@code-analyzer/shared';

function phase(
  id: PipelinePhaseId,
  dependencies: PipelinePhaseId[],
  execute: (ctx: PipelineContext) => PhaseExecutionResult,
): ExecutablePhase {
  return {
    id,
    dependencies,
    description: `test phase ${id}`,
    parallelizable: false,
    execute: async (ctx) => execute(ctx),
  };
}

function contextWith(): PipelineContext {
  return {
    projectId: 'files-processed',
    rootPath: '/repo',
    config: {
      projectId: 'files-processed',
      rootPath: '/repo',
      ignorePaths: [],
      excludePatterns: [],
      includePatterns: [],
      maxFileSize: 1024,
      maxFiles: 100,
      parseWorkers: 1,
    },
    phaseData: new Map(),
  };
}

function filesProcessed(telemetry: RecordingTelemetry) {
  return telemetry.points
    .filter((point) => point.name === 'code_analyzer.pipeline.files.processed')
    .map((point) => ({
      language: point.attributes['language'],
      status: point.attributes['status'],
      value: point.value,
    }));
}

describe('pipeline.files.processed', () => {
  it('counts parsed files by language and attributes failures and unsupported files', async () => {
    const telemetry = new RecordingTelemetry();
    const scan = phase('scan', [], (ctx) => {
      ctx.phaseData.set('scan', {
        files: [
          { filePath: '/repo/a.ts', language: 'typescript' },
          { filePath: '/repo/b.py', language: 'python' },
          { filePath: '/repo/c.md', language: 'markdown' },
          { filePath: '/repo/d.hbs', language: null },
        ],
      });
      return { phaseId: 'scan', status: 'success' };
    });
    const parse = phase('parse', ['scan'], (ctx) => {
      ctx.phaseData.set('parse', {
        parsedFiles: [
          { filePath: '/repo/a.ts', language: 'typescript' },
          { filePath: '/repo/e.ts', language: 'typescript' },
        ],
        filesFailed: 2,
        failurePaths: [{ filePath: '/repo/b.py' }],
        filesUnsupported: 1,
        unsupportedPaths: [{ filePath: '/repo/c.md' }],
      });
      return { phaseId: 'parse', status: 'success' };
    });
    const result = await new PipelineOrchestrator([scan, parse], {
      telemetry,
      runId: 'files-processed',
    }).execute(contextWith());
    expect(result.status).toBe('complete');
    expect(filesProcessed(telemetry)).toEqual(
      expect.arrayContaining([
        { language: 'typescript', status: 'parsed', value: 1 },
        { language: 'python', status: 'failed', value: 1 },
        { language: 'unknown', status: 'failed', value: 1 },
        { language: 'markdown', status: 'unsupported', value: 1 },
      ]),
    );
    const total = filesProcessed(telemetry).reduce((sum, entry) => sum + entry.value, 0);
    // 2 parsed + 2 failed + 1 unsupported: every file the phases reported, no double count.
    expect(total).toBe(5);
  });

  it('records nothing when the parse phase never ran', async () => {
    const telemetry = new RecordingTelemetry();
    const scan = phase('scan', [], () => ({ phaseId: 'scan', status: 'success' }));
    await new PipelineOrchestrator([scan], { telemetry }).execute(contextWith());
    expect(filesProcessed(telemetry)).toEqual([]);
  });

  it('attributes non-string records and truncated path lists to unknown without losing the total', async () => {
    const telemetry = new RecordingTelemetry();
    const scan = phase('scan', [], (ctx) => {
      ctx.phaseData.set('scan', {
        files: [
          { filePath: 42, language: 'typescript' },
          { filePath: '/repo/z.py', language: 'python' },
          { filePath: '/repo/x.ts', language: null },
        ],
      });
      return { phaseId: 'scan', status: 'success' };
    });
    const parse = phase('parse', ['scan'], (ctx) => {
      ctx.phaseData.set('parse', {
        parsedFiles: [
          { filePath: '/repo/z.py', language: 'python' },
          { filePath: '/repo/z.py' },
          { filePath: 7 },
        ],
        filesFailed: 3,
        failurePaths: [
          { filePath: 9 },
          { filePath: '/repo/missing.ts' },
          { filePath: '/repo/z.py' },
        ],
        filesUnsupported: 5,
        unsupportedPaths: [
          { language: 'python' },
          { filePath: '/repo/z.py' },
          { filePath: '/repo/missing.ts' },
          { filePath: 5 },
        ],
      });
      return { phaseId: 'parse', status: 'success' };
    });
    const result = await new PipelineOrchestrator([scan, parse], {
      telemetry,
      runId: 'files-processed-unknown',
    }).execute(contextWith());
    expect(result.status).toBe('complete');
    const records = filesProcessed(telemetry);
    const totals = new Map<string, number>();
    for (const record of records) {
      const key = `${record.language}/${record.status}`;
      totals.set(key, (totals.get(key) ?? 0) + record.value);
    }
    expect(Object.fromEntries(totals)).toEqual({
      'python/parsed': 2,
      'unknown/parsed': 1,
      'unknown/failed': 2,
      'python/failed': 1,
      'python/unsupported': 2,
      'unknown/unsupported': 3,
    });
    // 3 parsed + 3 failed + 4 named unsupported + 1 unattributed remainder = 11.
    expect(records.reduce((sum, entry) => sum + entry.value, 0)).toBe(11);
  });
});
