#!/usr/bin/env node
/**
 * Verification-cache gate — `formal verify --cache` is recomputed for all eight checked languages
 * from the SHA-pinned spec corpus against real temporary files. For each language it proves: a cold
 * run over an unchanged obligation, source and backend stores a no-defect delivery; a warm run hits
 * the cache and its JSON delivery and SARIF match a fresh uncached run byte-for-byte; changing the
 * source bytes or the backend version invalidates the key and stores again; a confirmed finding is
 * never stored and leaves an existing cache file untouched; a wall-clock ceiling exceeded is a
 * recorded timeout with exit 1 and writes nothing; a corrupt cache file or a tampered stored entry
 * is refused rather than silently overwritten.
 *
 *   pnpm exec tsx scripts/verify-cache-gate.mjs --out benchmarks/verify-cache.json [--check]
 *
 * $0: no LLM, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { executeFormalVerify, formalCacheKey } from '../packages/cli/src/commands/formal.ts';

const SCHEMA = 'verify-cache/v1';
const CACHE_SCHEMA = 'code-analyzer/verify-cache/1';
const MACHINE = 'payment-flow';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-cache.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-CACHE-GATE: ${message}`);
  process.exit(1);
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-spec-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = sha256(corpusText);
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-spec-corpus/v1') die('wrong corpus schema');

function readPinned(path, expected) {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) die(`fixture not found: ${path}`);
  const text = readFileSync(full, 'utf8');
  if (sha256(text) !== expected) die(`fixture SHA-256 drifted: ${path}`);
  return text;
}

/** One real-filesystem invocation of the CLI action, capturing stdout, stderr and exit code. */
function run(specPath, opts, clock) {
  const state = { out: '', err: '', code: undefined };
  const io = {
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, bytes) => writeFileSync(path, bytes, 'utf8'),
    stdout: (text) => {
      state.out += text;
    },
    stderr: (text) => {
      state.err += text;
    },
    exit: (code) => {
      state.code = code;
    },
    ...(clock === undefined ? {} : { now: clock }),
  };
  executeFormalVerify(specPath, opts, io);
  return state;
}

function parseJson(text, lang, what) {
  try {
    return JSON.parse(text);
  } catch {
    die(`${lang}: ${what} was not JSON`);
  }
}

function specFor(entry, sourcePath, overrides = {}) {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: MACHINE,
    file: entry.sourceFile,
    sourcePath,
    language: entry.lang,
    initial: entry.initial,
    invariants: [{ id: 'NoGhost', forbidden: ['ghost'] }],
    invariantSentences: { NoGhost: 'no ghost state is reachable' },
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    ...overrides,
  };
}

function recompute() {
  const dir = mkdtempSync(join(tmpdir(), 'verify-cache-gate-'));
  try {
    const sourcePath = join(dir, 'source.txt');
    const specPath = join(dir, 'spec.json');
    const cachePath = join(dir, 'cache.json');
    const languages = {};
    let checked = 0;

    for (const entry of corpus.languages) {
      const source = readPinned(entry.sourceFile, entry.sourceSha256);
      writeFileSync(sourcePath, source, 'utf8');
      if (existsSync(cachePath)) unlinkSync(cachePath);

      // 1. Cold run: holds, stored, key pinned.
      const holdsSpec = specFor(entry, sourcePath);
      writeFileSync(specPath, JSON.stringify(holdsSpec), 'utf8');
      const cold = run(specPath, { cache: cachePath, format: 'text' }, undefined);
      if (cold.code !== 0 || cold.err !== '' || !cold.out.includes('PROVED')) {
        die(`${entry.lang}: cold run failed: ${cold.err}${cold.out}`);
      }
      if (!cold.out.includes('cache: miss (result stored)')) {
        die(`${entry.lang}: cold run did not report a stored miss`);
      }
      if (!existsSync(cachePath)) die(`${entry.lang}: cold run wrote no cache file`);
      const coldCache = parseJson(readFileSync(cachePath, 'utf8'), entry.lang, 'cache file');
      if (coldCache.schema !== CACHE_SCHEMA) die(`${entry.lang}: cache schema drifted`);
      const key = formalCacheKey(holdsSpec, source);
      const storedEntry = coldCache.entries?.[MACHINE];
      if (storedEntry?.key !== key)
        die(`${entry.lang}: stored key does not match the recomputed key`);
      if (storedEntry?.result?.hasDefect !== false) {
        die(`${entry.lang}: stored result is not a no-defect delivery`);
      }

      // 2. Warm run: hit; delivery and SARIF are byte-identical to a fresh uncached run.
      const warmJson = run(specPath, { cache: cachePath, format: 'json' }, undefined);
      if (warmJson.code !== 0 || warmJson.err !== '') die(`${entry.lang}: warm json failed`);
      const warm = parseJson(warmJson.out, entry.lang, 'warm json');
      if (warm.cache?.hit !== true || warm.cache?.stored !== false) {
        die(`${entry.lang}: warm run was not a hit`);
      }
      const freshJsonRun = run(specPath, { format: 'json' }, undefined);
      const freshWarm = parseJson(freshJsonRun.out, entry.lang, 'fresh json');
      if (JSON.stringify(warm.delivery) !== JSON.stringify(freshWarm.delivery)) {
        die(`${entry.lang}: cached delivery differs from a fresh run`);
      }
      const warmSarif = run(specPath, { cache: cachePath, format: 'sarif' }, undefined);
      const freshSarif = run(specPath, { format: 'sarif' }, undefined);
      if (warmSarif.out !== freshSarif.out) die(`${entry.lang}: cached SARIF differs from fresh`);
      const warmText = run(specPath, { cache: cachePath, format: 'text' }, undefined);
      if (!warmText.out.includes('cache: hit (unchanged obligation, source and backend)')) {
        die(`${entry.lang}: warm text run did not report a cache hit`);
      }

      // 3. Source mutation: new bytes invalidate the key and store again.
      const mutatedSource = `${source}\n// cache-gate mutation\n`;
      writeFileSync(sourcePath, mutatedSource, 'utf8');
      const afterSource = parseJson(
        run(specPath, { cache: cachePath, format: 'json' }, undefined).out,
        entry.lang,
        'source-mutation json',
      );
      if (afterSource.cache?.hit !== false || afterSource.cache?.stored !== true) {
        die(`${entry.lang}: source mutation did not invalidate the cache`);
      }
      if (afterSource.delivery?.sourceSha === freshWarm.delivery?.sourceSha) {
        die(`${entry.lang}: mutated source did not change the source digest`);
      }
      writeFileSync(sourcePath, source, 'utf8');

      // 4. Backend change: a different declared tool version invalidates the key.
      const bumpedSpec = specFor(entry, sourcePath, { toolVersion: '0.2.0' });
      writeFileSync(specPath, JSON.stringify(bumpedSpec), 'utf8');
      const afterBackendRun = run(specPath, { cache: cachePath, format: 'json' }, undefined);
      const afterBackend = parseJson(afterBackendRun.out, entry.lang, 'backend-change json');
      if (afterBackend.cache?.hit !== false || afterBackend.cache?.stored !== true) {
        die(`${entry.lang}: backend change did not invalidate the cache`);
      }
      if (formalCacheKey(bumpedSpec, source) === key) {
        die(`${entry.lang}: backend version bump kept the cache key`);
      }
      writeFileSync(specPath, JSON.stringify(holdsSpec), 'utf8');

      // 5. A confirmed finding is never stored and leaves the cache file untouched.
      const findingSpec = specFor(entry, sourcePath, {
        invariants: [{ id: 'NoForbidden', forbidden: [entry.state] }],
        invariantSentences: { NoForbidden: `never reach ${entry.state}` },
      });
      writeFileSync(specPath, JSON.stringify(findingSpec), 'utf8');
      const cacheBeforeFinding = readFileSync(cachePath, 'utf8');
      const findingRun = run(specPath, { cache: cachePath, format: 'json' }, undefined);
      if (findingRun.code !== 2) die(`${entry.lang}: finding run did not exit 2`);
      const finding = parseJson(findingRun.out, entry.lang, 'finding json');
      if (finding.cache?.hit !== false || finding.cache?.stored !== false) {
        die(`${entry.lang}: finding run touched the cache`);
      }
      if (finding.hasDefect !== true) die(`${entry.lang}: finding run lost the defect`);
      if (readFileSync(cachePath, 'utf8') !== cacheBeforeFinding) {
        die(`${entry.lang}: finding run rewrote the cache file`);
      }

      // 6. Wall-clock ceiling: equal counts as ran; one millisecond over is a recorded timeout.
      const timeoutCache = join(dir, `timeout-${entry.lang}.json`);
      const timeoutSpec = specFor(entry, sourcePath);
      writeFileSync(specPath, JSON.stringify(timeoutSpec), 'utf8');
      let tick = 0;
      const overClock = () => (tick++ === 0 ? 1000 : 1050);
      const timeoutRun = run(
        specPath,
        { cache: timeoutCache, budgetMs: '20', format: 'json' },
        overClock,
      );
      if (timeoutRun.code !== 1) die(`${entry.lang}: timeout run did not exit 1`);
      const timeout = parseJson(timeoutRun.out, entry.lang, 'timeout json');
      if (
        timeout.ok !== false ||
        timeout.error !== 'verification exceeded budget: 50ms > 20ms ceiling'
      ) {
        die(`${entry.lang}: timeout error drifted`);
      }
      if (timeout.cache?.stored !== false || timeout.cache?.hit !== false) {
        die(`${entry.lang}: timeout reported a stored result`);
      }
      if (existsSync(timeoutCache)) die(`${entry.lang}: timeout wrote a cache file`);
      let boundaryTick = 0;
      const boundaryClock = () => (boundaryTick++ === 0 ? 1000 : 1020);
      const boundaryRun = run(
        specPath,
        { cache: cachePath, budgetMs: '20', format: 'json' },
        boundaryClock,
      );
      if (boundaryRun.code !== 0 || boundaryRun.err !== '') {
        die(`${entry.lang}: elapsed equal to the ceiling was not accepted`);
      }
      const boundary = parseJson(boundaryRun.out, entry.lang, 'boundary json');
      if (boundary.cache?.hit !== false || boundary.cache?.stored !== true) {
        die(`${entry.lang}: boundary run did not store after the earlier invalidation`);
      }

      // 7. Corrupt cache bytes and a tampered entry are refused, never overwritten.
      const corruptPath = join(dir, `corrupt-${entry.lang}.json`);
      writeFileSync(corruptPath, '{ not json', 'utf8');
      const corruptRun = run(specPath, { cache: corruptPath, format: 'text' }, undefined);
      if (corruptRun.code !== 1 || !corruptRun.err.includes('invalid cache')) {
        die(`${entry.lang}: corrupt cache was not refused`);
      }
      if (readFileSync(corruptPath, 'utf8') !== '{ not json') {
        die(`${entry.lang}: corrupt cache was overwritten`);
      }
      const tamperedPath = join(dir, `tampered-${entry.lang}.json`);
      const tamperedKey = formalCacheKey(timeoutSpec, source);
      writeFileSync(
        tamperedPath,
        JSON.stringify({
          schema: CACHE_SCHEMA,
          entries: {
            [MACHINE]: {
              key: tamperedKey,
              result: {
                report: 'forged',
                sourceSha: '0000',
                hasDefect: true,
                verdict: { kind: 'confirmed-finding' },
                sarif: {},
              },
            },
          },
        }),
        'utf8',
      );
      const tamperedRun = run(specPath, { cache: tamperedPath, format: 'text' }, undefined);
      if (tamperedRun.code !== 1 || !tamperedRun.err.includes('is not a no-defect delivery')) {
        die(`${entry.lang}: tampered cache entry was not refused`);
      }

      checked += 1;
      languages[entry.lang] = {
        keyPrefix: key.slice(0, 16),
        cold: { exitCode: cold.code, stored: true },
        warm: {
          exitCode: warmJson.code,
          hit: true,
          deliveryEqualsFresh: true,
          sarifEqualsFresh: true,
        },
        sourceMutation: { exitCode: 0, hit: false, stored: true, keyChanged: true },
        backendChange: {
          exitCode: afterBackendRun.code,
          hit: false,
          stored: true,
          keyChanged: true,
        },
        finding: { exitCode: findingRun.code, stored: false, cacheUnchanged: true },
        timeout: { exitCode: timeoutRun.code, stored: false, cacheWritten: false },
        boundary: { exitCode: boundaryRun.code, hit: false, stored: true },
        corruptCacheRefused: true,
        tamperedEntryRefused: true,
      };
    }
    if (checked !== 8) die(`expected eight checked languages, saw ${checked}`);

    return {
      schema: SCHEMA,
      corpusSha,
      languages,
      checks: {
        checkedLanguages: checked,
        coldStoresHolds: true,
        warmHitMatchesFresh: true,
        sourceAndBackendInvalidate: true,
        findingsNeverCached: true,
        timeoutNeverStores: true,
        corruptCacheRefused: true,
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const artifact = recompute();
const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== artifactText) {
    die('committed artifact drifted from recomputation');
  }
  console.log(
    `VERIFY-CACHE-GATE check green: ${artifact.checks.checkedLanguages} languages, warm hit matches fresh, timeout never stores, corrupt cache refused`,
  );
} else {
  writeFileSync(outPath, artifactText, 'utf8');
  console.log(`VERIFY-CACHE-GATE wrote ${outPath}`);
}
