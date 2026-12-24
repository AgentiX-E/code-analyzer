// **The EMSE 2025 architecture-recovery bar, recomputed from a synthetic package.**
//
// The instrument reads the paper's textual DFD ground truth and the seven tools' processed item records; this suite
// builds a two-application package that exercises every line shape the package uses (TP/FN/`/` items, `TP(n)` and
// `FP(n)` endpoint counts, an `FP` block with and without its colon, `FP a -> b` connection lines and the
// attack-graph-generator ` - ` edge spelling), checks every parse and score by hand, and tampers with the committed
// reading one identity at a time to prove the assertions bite.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertEmseArchitectureReading,
  CORPUS_COMMIT,
  CORPUS_DOI,
  CORPUS_REPO,
  CORPUS_TARBALL_SHA256,
  emseArchitectureReading,
  parseGroundTruth,
  parseGroundTruthItems,
  parseProcessedResults,
  READING_VERSION,
  TOOLS,
} from '../../../scripts/emse-architecture-reading.mjs';
import type { EmseArchitectureReading } from '../../../scripts/emse-architecture-reading.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const COMMITTED = join(ROOT, 'benchmarks', 'emse-architecture-reading.json');
const committed = () => JSON.parse(readFileSync(COMMITTED, 'utf8')) as EmseArchitectureReading;

function write(root: string, relative: string, lines: readonly string[]): void {
  const parts = relative.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    mkdirSync(directory, { recursive: true });
  }
  writeFileSync(
    join(directory, parts[parts.length - 1] as string),
    `${lines.join('\n')}\n`,
    'utf8',
  );
}

/** **A two-application, seven-tool package** whose totals are small enough to check by hand. */
function syntheticPackage(): string {
  const root = mkdtempSync(join(tmpdir(), 'emse-reading-'));
  write(root, 'tool_comparison/groundtruth_textual/alpha.txt', [
    'Components:',
    'api',
    'db',
    'queue',
    'worker',
    '',
    'Connections:',
    'api -> db',
    'api -> worker',
    'worker -> queue',
    '',
    'Endpoints:',
    'api: "/orders", "/orders/{id}"',
  ]);
  write(root, 'tool_comparison/groundtruth_textual/beta.txt', [
    'Components:',
    'web',
    'store',
    '',
    'Connections:',
    'web -> store',
    '',
    'Endpoints:',
    'web: "/"',
  ]);
  const dir = 'tool_comparison/results/recovery_correctness/processed_results';
  write(root, `${dir}/code2DFD/alpha-code2DFD-processed.txt`, [
    'Components:',
    'TP api (api)',
    'TP db (db)',
    'FN queue',
    'TP worker (worker)',
    'Connections:',
    'TP api -> db',
    'FN api -> worker',
    'TP worker -> queue',
    'Endpoints:',
    'TP(1) api: "/orders"',
    'FN(1) api: "/orders/{id}"',
    'FP(1) api: "/health"',
  ]);
  write(root, `${dir}/code2DFD/beta-code2DFD-processed.txt`, [
    'Components:',
    'TP web',
    'TP store',
    'Connections:',
    'TP web -> store',
    'Endpoints:',
    'TP(1) web: "/"',
  ]);
  write(root, `${dir}/Prophet/alpha-Prophet-processed.txt`, [
    'Components:',
    'TP api',
    'FN db',
    'FN queue',
    'FN worker',
    'Connections:',
    'FN api -> db',
    '/ api -> worker',
    'FN worker -> queue',
    'FP:',
    'ghost',
    'ghost -> api',
  ]);
  write(root, `${dir}/Prophet/beta-Prophet-processed.txt`, [
    'Components:',
    'TP web',
    'TP store',
    'Connections:',
    'TP web -> store',
  ]);
  write(root, `${dir}/RAD-source/alpha-RAD-source-processed.txt`, [
    'Components:',
    '/ api',
    '/ db',
    '/ queue',
    '/ worker',
    'Connections:',
    'TP api -> db',
    'FN api -> worker',
    'FN worker -> queue',
    'Endpoints:',
    'TP(1) api: "/orders"',
    'FN(1) api: "/orders/{id}"',
    'FP(1) api: "/health"',
  ]);
  write(root, `${dir}/RAD-source/beta-RAD-source-processed.txt`, [
    'Components:',
    '/ web',
    '/ store',
    'Connections:',
    'TP web -> store',
    'Endpoints:',
    'TP(1) web: "/"',
  ]);
  write(root, `${dir}/RAD/alpha-RAD-processed.txt`, [
    'Components:',
    '/ api',
    '/ db',
    '/ queue',
    '/ worker',
    'Connections:',
    'FN api -> db',
    'FN api -> worker',
    'FN worker -> queue',
    'Endpoints:',
    'TP(1) api: "/orders"',
    'FN(1) api: "/orders/{id}"',
    'FP(2) api: "/x", "/y"',
  ]);
  write(root, `${dir}/MicroDepGraph/alpha-MicroDepGraph-processed.txt`, [
    'Components:',
    'TP api',
    'TP db',
    'TP queue',
    'TP worker',
    'Connections:',
    'TP api -> db',
    'TP api -> worker',
    'TP worker -> queue',
    'FP:',
    'extra',
    'extra -> db',
  ]);
  write(root, `${dir}/attack-graph-generator/alpha-attack-graph-generator-processed.txt`, [
    'Components:',
    'TP api (x/api)',
    'FN db',
    'TP queue (x/queue)',
    'FN worker',
    'Connections:',
    'TP api -> db',
    'TP api -> worker',
    'FN worker -> queue',
    'FP',
    'outside',
    'x-queue',
    'outside - x/api',
    'x/queue - outside',
    'ghost -> api',
  ]);
  write(root, `${dir}/microMiner/alpha-microMiner-processed.txt`, [
    'Components:',
    'TP api',
    'TP db',
    'FN queue',
    'FN worker',
    'FP:',
    'extra',
  ]);
  return root;
}

describe('the EMSE 2025 architecture-recovery bar is recomputed from its replication package', () => {
  it('parses the three ground-truth sections and refuses a malformed line', () => {
    expect(
      parseGroundTruth(
        [
          'Components:',
          'a',
          'b ',
          '',
          'Connections:',
          'a -> b',
          '',
          'Endpoints:',
          'a: "/x", "/y"',
          'b: "/"',
        ].join('\n'),
      ),
    ).toEqual({ components: 2, connections: 1, endpoints: 3 });
    expect(() => parseGroundTruth('Components:\na\nConnections:\na b\n')).toThrow(
      /is not an arrow pair/,
    );
    expect(() => parseGroundTruth('Components:\na\nEndpoints:\na: none\n')).toThrow(
      /carries no quoted route/,
    );
    expect(() => parseGroundTruth('orphan line\nComponents:\na\n')).toThrow(
      /precedes every section/,
    );
    const items = parseGroundTruthItems(
      ['Components:', 'a', 'b', 'Connections:', 'a -> b', 'Endpoints:', 'a: "/x", "/y"'].join('\n'),
    );
    expect([...items.components]).toEqual(['a', 'b']);
    expect([...items.connections]).toEqual(['a -> b']);
    expect([...items.endpoints].sort()).toEqual(['a\u0000/x', 'a\u0000/y']);
  });

  it('parses every processed-result line shape the package uses', () => {
    const code2DFD = parseProcessedResults(
      [
        'Components:',
        'TP api (api)',
        '/ db',
        'FN queue',
        'Connections:',
        'TP api -> db',
        'FN api -> worker',
        'Endpoints:',
        'TP(2) api: "/a", "/b"',
        'FN(1) api: "/c"',
        'FP(3) api: "/d", "/e", "/f"',
        'FP catalog -> order',
      ].join('\n'),
      'code2DFD',
    );
    expect(code2DFD.components).toEqual({
      truePositives: 1,
      falseNegatives: 1,
      falsePositives: 0,
      notApplicable: 1,
    });
    expect(code2DFD.connections).toEqual({
      truePositives: 1,
      falseNegatives: 1,
      falsePositives: 1,
      notApplicable: 0,
    });
    expect(code2DFD.endpoints).toEqual({
      truePositives: 2,
      falseNegatives: 1,
      falsePositives: 3,
      notApplicable: 0,
    });

    const attack = parseProcessedResults(
      ['Components:', 'TP api', 'FP', 'outside', 'x-queue', 'outside - x/api', 'ghost -> api'].join(
        '\n',
      ),
      'attack-graph-generator',
    );
    expect(attack.components.falsePositives).toBe(2);
    expect(attack.connections.falsePositives).toBe(2);

    const other = parseProcessedResults(
      ['Components:', 'TP api', 'FP:', 'outside', 'outside - x/api', 'ghost -> api'].join('\n'),
      'code2DFD',
    );
    expect(other.components.falsePositives).toBe(2);
    expect(other.connections.falsePositives).toBe(1);

    expect(() =>
      parseProcessedResults(['Components:', 'saw something odd'].join('\n'), 'code2DFD'),
    ).toThrow(/unclassified line/);
    expect(() =>
      parseProcessedResults(['Endpoints:', 'TP api: "/a"'].join('\n'), 'code2DFD'),
    ).toThrow(/unclassified line/);
  });

  it('reads the synthetic package into per-tool rows that sum to the corpus', () => {
    const root = syntheticPackage();
    try {
      const reading = emseArchitectureReading({ corpusDir: root });
      expect(reading.corpus).toMatchObject({
        applications: 2,
        components: 6,
        connections: 4,
        endpoints: 3,
      });
      expect(reading.applications).toEqual([
        { name: 'alpha', components: 4, connections: 3, endpoints: 2 },
        { name: 'beta', components: 2, connections: 1, endpoints: 1 },
      ]);
      const byName = new Map(reading.tools.map((row) => [row.name, row]));
      expect([...byName.keys()].sort()).toEqual([...TOOLS].sort());
      expect(byName.get('code2DFD')?.applications).toBe(2);
      expect(byName.get('code2DFD')?.components).toMatchObject({
        truePositives: 5,
        falseNegatives: 1,
        precision: 1,
        recall: 0.8333,
      });
      expect(byName.get('Prophet')?.connections).toMatchObject({
        truePositives: 1,
        falseNegatives: 2,
        falsePositives: 1,
        notApplicable: 1,
      });
      expect(byName.get('Prophet')?.endpoints).toMatchObject({
        truePositives: 0,
        falseNegatives: 0,
        f1: 0,
      });
      expect(byName.get('RAD-source')?.components).toMatchObject({
        truePositives: 0,
        falseNegatives: 0,
        notApplicable: 6,
      });
      expect(byName.get('RAD-source')?.endpoints.falsePositives).toBe(1);
      expect(byName.get('RAD')?.endpoints).toMatchObject({
        truePositives: 1,
        falseNegatives: 1,
        falsePositives: 2,
      });
      expect(byName.get('attack-graph-generator')?.connections.falsePositives).toBe(3);
      expect(byName.get('attack-graph-generator')?.components.falsePositives).toBe(2);
      expect(byName.get('microMiner')?.components).toMatchObject({
        truePositives: 2,
        falseNegatives: 2,
        falsePositives: 1,
      });
      expect(reading.ranking[0]?.name).toBe('MicroDepGraph');
      expect(reading.best).toEqual(reading.ranking[0]);
      const summary = assertEmseArchitectureReading(reading);
      expect(summary).toContain('EMSE-ARCHITECTURE-READING green: 2 applications');
      expect(summary).toContain('best MicroDepGraph');
      expect(reading.why[0]).toContain(CORPUS_COMMIT.slice(0, 7));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('scores the recovery arm against the same gold items and holds its row arithmetic', () => {
    const root = syntheticPackage();
    try {
      const analyzed = join(root, 'tool_comparison', 'analyzed_applications');
      mkdirSync(join(analyzed, 'alpha'), { recursive: true });
      mkdirSync(join(analyzed, 'beta'), { recursive: true });
      const recovery = ({ root: appRoot }: { root: string }) =>
        appRoot.endsWith('alpha')
          ? {
              version: 'recovery-test-v1',
              components: ['api', 'db', 'queue', 'worker'],
              connections: [
                { caller: 'api', callee: 'db' },
                { caller: 'api', callee: 'worker' },
                { caller: 'worker', callee: 'queue' },
              ],
              endpoints: [
                { service: 'api', path: '/orders' },
                { service: 'api', path: '/orders/{id}' },
              ],
            }
          : {
              version: 'recovery-test-v1',
              components: ['web', 'store'],
              connections: [{ caller: 'web', callee: 'store' }],
              endpoints: [{ service: 'web', path: '/' }],
            };
      const reading = emseArchitectureReading({ corpusDir: root, recovery });
      expect(reading.recovery).toBeDefined();
      expect(reading.recovery?.version).toBe('recovery-test-v1');
      expect(reading.recovery?.applications).toBe(2);
      expect(reading.recovery?.components).toMatchObject({
        truePositives: 6,
        falseNegatives: 0,
        falsePositives: 0,
        f1: 1,
      });
      expect(reading.recovery?.connections.f1).toBe(1);
      expect(reading.recovery?.endpoints.f1).toBe(1);
      expect(reading.recovery?.combined.f1).toBe(1);
      expect(reading.recovery?.meetsBar).toBe(true);
      expect(reading.recovery?.perApplication.map((row) => row.name)).toEqual(['alpha', 'beta']);
      expect(reading.recovery?.bar).toEqual({
        name: reading.best.name,
        precision: reading.best.precision,
        recall: reading.best.recall,
        f1: reading.best.f1,
      });
      expect(reading.why[4]).toContain('100.00 %');
      expect(reading.why[4]).toContain('1.0000');
      const summary = assertEmseArchitectureReading(reading);
      expect(summary).toContain('recovery P 100.00 % R 100.00 % F1 1.0000');
      const tampered = JSON.parse(JSON.stringify(reading)) as any;
      tampered.recovery.meetsBar = false;
      expect(() => assertEmseArchitectureReading(tampered)).toThrow(
        /verdict disagrees|does not clear/,
      );
      const delta = JSON.parse(JSON.stringify(reading)) as any;
      delta.recovery.delta.combinedF1 = 0.5;
      expect(() => assertEmseArchitectureReading(delta)).toThrow(/recovery delta combinedF1/);
      const totals = JSON.parse(JSON.stringify(reading)) as any;
      totals.recovery.components.truePositives = 1;
      totals.recovery.components.precision = 1;
      expect(() => assertEmseArchitectureReading(totals)).toThrow(
        /f1 its own counts deny|totals are not the per-application sums/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a recovery arm whose version or application rows are incomplete', () => {
    const root = syntheticPackage();
    try {
      const analyzed = join(root, 'tool_comparison', 'analyzed_applications');
      mkdirSync(join(analyzed, 'alpha'), { recursive: true });
      mkdirSync(join(analyzed, 'beta'), { recursive: true });
      const baseline = {
        components: [],
        connections: [],
        endpoints: [],
      };
      expect(() =>
        emseArchitectureReading({
          corpusDir: root,
          recovery: ({ root: appRoot }: { root: string }) => ({
            version: appRoot.endsWith('alpha') ? 'one' : 'two',
            ...baseline,
          }),
        }),
      ).toThrow(/recovery versions disagree/);
      expect(() =>
        emseArchitectureReading({
          corpusDir: root,
          recovery: () => ({ version: '', ...baseline }),
        }),
      ).toThrow(/carries no version/);
      expect(() =>
        assertEmseArchitectureReading(
          emseArchitectureReading({
            corpusDir: root,
            recovery: () => ({ version: 'v', ...baseline }),
          }),
        ),
      ).toThrow(/does not clear the published combined-F1 bar/);
      rmSync(join(analyzed, 'beta'), { recursive: true, force: true });
      expect(() =>
        emseArchitectureReading({
          corpusDir: root,
          recovery: () => ({ version: 'v', ...baseline }),
        }),
      ).toThrow(/no directory for beta/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a corpus that is missing its parts or holds a malformed record', () => {
    const root = mkdtempSync(join(tmpdir(), 'emse-reading-'));
    try {
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /holds no tool_comparison/,
      );
      const truth = join(root, 'tool_comparison', 'groundtruth_textual');
      mkdirSync(truth, { recursive: true });
      const processed = join(
        root,
        'tool_comparison',
        'results',
        'recovery_correctness',
        'processed_results',
      );
      mkdirSync(processed, { recursive: true });
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /holds no ground-truth application/,
      );
      write(root, 'tool_comparison/groundtruth_textual/alpha.txt', [
        'Components:',
        'api',
        'Connections:',
        'api -> api',
        'Endpoints:',
        'api: "/"',
      ]);
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /holds no processed results for attack-graph-generator/,
      );
      for (const tool of TOOLS) mkdirSync(join(processed, tool), { recursive: true });
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /attack-graph-generator has no processed result file/,
      );
      write(
        root,
        'tool_comparison/results/recovery_correctness/processed_results/attack-graph-generator/other-attack-graph-generator-processed.txt',
        ['Components:', 'TP api'],
      );
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /application not in the ground truth/,
      );
      rmSync(
        join(processed, 'attack-graph-generator', 'other-attack-graph-generator-processed.txt'),
      );
      write(
        root,
        'tool_comparison/results/recovery_correctness/processed_results/attack-graph-generator/ALPHA-attack-graph-generator-processed.txt',
        ['Components:', 'TP api'],
      );
      write(
        root,
        'tool_comparison/results/recovery_correctness/processed_results/attack-graph-generator/alpha-attack-graph-generator-processed.txt',
        ['Components:', 'TP api'],
      );
      expect(() => emseArchitectureReading({ corpusDir: root })).toThrow(
        /two processed files for alpha/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('validates the committed reading and names the pinned package', () => {
    const reading = committed();
    expect(reading.version).toBe(READING_VERSION);
    expect(reading.corpus).toMatchObject({
      repo: CORPUS_REPO,
      commit: CORPUS_COMMIT,
      tarballSha256: CORPUS_TARBALL_SHA256,
      doi: CORPUS_DOI,
      applications: 17,
      components: 182,
      connections: 385,
      endpoints: 160,
    });
    expect(reading.tools).toHaveLength(7);
    expect(reading.best).toMatchObject({
      name: 'code2DFD',
      f1: 0.8671,
      precision: 0.9419,
      recall: 0.8033,
    });
    expect(reading.ranking.map((row) => row.name)).toEqual([
      'code2DFD',
      'MicroDepGraph',
      'microMiner',
      'attack-graph-generator',
      'RAD',
      'RAD-source',
      'Prophet',
    ]);
    const byName = new Map(reading.tools.map((row) => [row.name, row]));
    expect(byName.get('attack-graph-generator')?.applications).toBe(12);
    expect(byName.get('MicroDepGraph')?.applications).toBe(10);
    expect(byName.get('microMiner')?.applications).toBe(5);
    expect(byName.get('RAD')?.applications).toBe(13);
    expect(byName.get('code2DFD')?.combined).toMatchObject({
      truePositives: 584,
      falseNegatives: 143,
      falsePositives: 36,
    });
    expect(byName.get('RAD')?.endpoints.f1).toBe(0.7895);
    expect(assertEmseArchitectureReading(reading)).toContain(
      '17 applications, 182 components, 385 connections, 160 endpoints',
    );
  });

  it('refuses a reading whose version, corpus block or application rows are tampered with', () => {
    const original = committed();
    const refuses = (mutate: (reading: EmseArchitectureReading) => void, pattern: RegExp) => {
      const copy = JSON.parse(JSON.stringify(original)) as EmseArchitectureReading;
      mutate(copy);
      expect(() => assertEmseArchitectureReading(copy)).toThrow(pattern);
    };
    // **A tamper helper**: the reading is read-only by type, and a test that mutates it says so once here.
    const asMutable = (value: unknown): any => value;
    refuses((r) => (asMutable(r).version = 'other'), /says other/);
    refuses((r) => (asMutable(r).applications = []), /no application/);
    refuses((r) => (asMutable(r.applications)[0].name = ''), /no name/);
    refuses(
      (r) => (asMutable(r.applications)[1].name = asMutable(r.applications)[0].name),
      /share a name/,
    );
    refuses((r) => {
      const row = asMutable(r.applications)[0];
      const next = asMutable(r.applications)[1];
      [row.name, next.name] = [next.name, row.name];
    }, /not in name order/);
    refuses((r) => (asMutable(r.applications)[0].components = 0), /positive components/);
    refuses((r) => (asMutable(r.corpus).applications = 16), /application count/);
    refuses((r) => (asMutable(r.corpus).components = 1), /components total/);
    refuses((r) => (asMutable(r.corpus).repo = 'x/y'), /pinned package/);
    refuses((r) => (asMutable(r.corpus).tarballSha256 = '0'), /tarball digest/);
  });

  it('refuses a tampered tool row, combined row, ranking or best row', () => {
    const original = committed();
    const refuses = (mutate: (reading: EmseArchitectureReading) => void, pattern: RegExp) => {
      const copy = JSON.parse(JSON.stringify(original)) as EmseArchitectureReading;
      mutate(copy);
      expect(() => assertEmseArchitectureReading(copy)).toThrow(pattern);
    };
    const firstTool = (r: EmseArchitectureReading) => asMutable(asMutable(r.tools)[0]);
    // **A tamper helper**: the reading is read-only by type, and a test that mutates it says so once here.
    const asMutable = (value: unknown): any => value;
    refuses((r) => (asMutable(r).tools = asMutable(r.tools).slice(0, 6)), /not 7/);
    refuses((r) => (firstTool(r).name = asMutable(asMutable(r.tools)[1]).name), /share a name/);
    refuses((r) => (firstTool(r).name = 'unknown-tool'), /the package does not/);
    refuses((r) => (firstTool(r).applications = 0), /outside the corpus/);
    refuses((r) => (firstTool(r).applications = 18), /outside the corpus/);
    refuses((r) => (asMutable(firstTool(r).components).truePositives = -1), /non-negative/);
    refuses(
      (r) => (asMutable(firstTool(r).components).f1 = 1),
      /publishes a f1 its own counts deny/,
    );
    refuses(
      (r) => (asMutable(firstTool(r).combined).truePositives = 1),
      /not the sum of its three dimensions/,
    );
    refuses(
      (r) => (asMutable(firstTool(r).combined).f1 = 1),
      /combined row of attack-graph-generator publishes a f1/,
    );
    // A tool on all seventeen applications may grade all or none of a dimension, never half of it.
    refuses((r) => {
      const tool = asMutable(
        asMutable(r.tools).find((row: unknown) => asMutable(row).name === 'Prophet'),
      );
      asMutable(tool.endpoints).truePositives = 1;
      asMutable(tool.endpoints).precision = 1;
      asMutable(tool.endpoints).recall = 1;
      asMutable(tool.endpoints).f1 = 1;
      asMutable(tool.combined).truePositives += 1;
    }, /Prophet endpoints row grades 1 items and the corpus holds 160/);
    // A subset tool can never grade more items of a dimension than the corpus holds.
    refuses((r) => {
      const tool = asMutable(
        asMutable(r.tools).find((row: unknown) => asMutable(row).name === 'microMiner'),
      );
      asMutable(tool.components).notApplicable = 900;
      asMutable(tool.combined).notApplicable = 900;
    }, /grades more items than the corpus holds/);
    refuses((r) => {
      const ranking = asMutable(r.ranking);
      [ranking[0], ranking[1]] = [ranking[1], ranking[0]];
    }, /not the tools ordered by combined F1/);
    refuses(
      (r) => (asMutable(r.ranking)[0] = { name: 'code2DFD', f1: 1, precision: 1, recall: 1 }),
      /does not carry its own scores/,
    );
    refuses((r) => (asMutable(r.best).name = 'MicroDepGraph'), /not the top of the ranking/);
    refuses((r) => (asMutable(r).why = []), /fewer than four prose lines/);
    refuses(
      (r) =>
        (asMutable(r).why = [
          asMutable(r.why)[0],
          asMutable(r.why)[1],
          asMutable(r.why)[2],
          'x',
          'y',
        ]),
      /does not quote/,
    );
  });

  it('publishes the committed reading through the declarations and the pinned constants', () => {
    const copy = join(mkdtempSync(join(tmpdir(), 'emse-reading-')), 'reading.json');
    cpSync(COMMITTED, copy);
    expect(readFileSync(copy, 'utf8')).toBe(`${JSON.stringify(committed(), null, 2)}\n`);
    expect(typeof READING_VERSION).toBe('string');
    expect(typeof CORPUS_DOI).toBe('string');
    rmSync(join(copy, '..'), { recursive: true, force: true });
  });
});
