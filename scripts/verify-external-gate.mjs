#!/usr/bin/env node
/**
 * Verification external-backend gate — a real pinned CBMC 6.11.0 release answers all eight
 * checked languages over the committed fixtures, and its decisions agree with the in-repo oracle.
 * The release asset and executable are pinned by SHA-256; a tampered or missing byte is refused.
 * $0: no LLM, no network, no secret, no API key (the release must already be installed locally).
 *
 *   pnpm exec tsx --tsconfig tsconfig.tests.json scripts/verify-external-gate.mjs \
 *     --out benchmarks/verify-external.json [--check] [--asset /tmp/cbmc.deb] [--cbmc /usr/bin/cbmc]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  BackendRegistry,
  createInRepoFormalAdapter,
  makeObligation,
  parseBackendRelease,
  registerBackendRelease,
} from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-external/v1';
const args = process.argv.slice(2);
function flag(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const outPath = resolve(process.cwd(), flag('--out', 'benchmarks/verify-external.json'));
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-EXTERNAL-GATE: ${message}`);
  process.exit(1);
}

function sha256File(path) {
  if (!existsSync(path)) return undefined;
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const releasePath = resolve(
  process.cwd(),
  flag('--release', 'benchmarks/backend-release-cbmc.json'),
);
if (!existsSync(releasePath)) die(`release manifest not found: ${releasePath}`);
const release = parseBackendRelease(readFileSync(releasePath, 'utf8'));
const assetPath = resolve(process.cwd(), flag('--asset', '/tmp/cbmc.deb'));
const cbmcPath = flag('--cbmc', release.executable.path);
const assetSha = sha256File(assetPath);
if (assetSha === undefined)
  die(`release asset not found: ${assetPath} (download the pinned .deb first)`);
const executableSha = sha256File(cbmcPath);
if (executableSha === undefined) die(`cbmc executable not found: ${cbmcPath}`);

const EXT = {
  typescript: 'ts',
  javascript: 'js',
  java: 'java',
  python: 'py',
  groovy: 'groovy',
  kotlin: 'kt',
  swift: 'swift',
  arkts: 'ets',
};
const UPPER = new Set(['java', 'python', 'groovy', 'kotlin', 'arkts']);

function fixture(name, lang) {
  const path = resolve(process.cwd(), `benchmarks/formal-fixtures/${name}.${EXT[lang]}`);
  if (!existsSync(path)) die(`fixture not found: ${path}`);
  return readFileSync(path, 'utf8');
}

async function recompute() {
  const registry = new BackendRegistry();
  const runRegistered = async (obligation, context) => {
    const adapter = registry.resolve(obligation);
    if (adapter === 'no-backend') return { kind: 'no-backend' };
    return adapter.verify(obligation, context);
  };
  const registration = registerBackendRelease(
    registry,
    release,
    { asset: assetSha, executable: executableSha },
    { command: cbmcPath },
  );
  if (registration.registered.length !== 1 || registration.refused.length !== 0) {
    die(`release registration failed: ${JSON.stringify(registration.refused)}`);
  }
  const routes = registry.list().map((route) => `${route.lang}::${route.fragment}`);
  if (routes.length !== 8) die(`expected 8 routes, got ${String(routes.length)}`);

  const tamperedAsset = registerBackendRelease(new BackendRegistry(), release, {
    asset: '0'.repeat(64),
    executable: executableSha,
  });
  const tamperedExecutable = registerBackendRelease(new BackendRegistry(), release, {
    asset: assetSha,
    executable: '0'.repeat(64),
  });
  const missingExecutable = registerBackendRelease(new BackendRegistry(), release, {
    asset: assetSha,
  });

  const inRepo = createInRepoFormalAdapter();
  const languages = {};
  for (const lang of Object.keys(EXT)) {
    const capital = UPPER.has(lang);
    const initial = capital ? 'IDLE' : 'idle';
    const forbidden = capital ? 'DONE' : 'done';
    const ghost = capital ? 'GHOST' : 'ghost';
    const clean = fixture('clean-terminal', lang);
    const bad = fixture('payment-double-charge', lang);
    const make = (source, invariant) =>
      makeObligation({
        subject: {
          lang,
          file: `fixture.${EXT[lang]}`,
          symbol: 'Fixture',
          hostRegistered: true,
        },
        fragment: 'cbmc-switch-state',
        property: { kind: 'invariant', spec: invariant.id },
        sourceRef: { file: `fixture.${EXT[lang]}`, line: 1, hash: 'fixture' },
        semantics: { gaps: ['cbmc-switch-state fragment only'] },
      });
    const cleanObligation = make(clean, { id: 'NoChargeback', forbidden: [ghost] });
    const cleanContext = {
      source: clean,
      initial,
      invariants: [{ id: 'NoChargeback', forbidden: [ghost] }],
    };
    const badObligation = make(bad, { id: 'NoDoubleCharge', forbidden: [forbidden] });
    const badContext = {
      source: bad,
      initial,
      invariants: [{ id: 'NoDoubleCharge', forbidden: [forbidden] }],
    };
    const cleanCbmc = await runRegistered(cleanObligation, cleanContext);
    const badCbmc = await runRegistered(badObligation, badContext);
    const cleanInRepo = await inRepo.verify(cleanObligation, cleanContext);
    const badInRepo = await inRepo.verify(badObligation, badContext);
    if (cleanCbmc.kind !== 'holds') die(`${lang} clean: expected holds, got ${cleanCbmc.kind}`);
    if (badCbmc.kind !== 'confirmed-finding') {
      die(`${lang} bad: expected confirmed-finding, got ${badCbmc.kind}`);
    }
    if (cleanInRepo.kind !== cleanCbmc.kind || badInRepo.kind !== badCbmc.kind) {
      die(`${lang}: cbmc disagrees with the in-repo oracle`);
    }
    languages[lang] = {
      clean: cleanCbmc.kind,
      cleanAgreesWithInRepo: true,
      bad: badCbmc.kind,
      badInvariantId: badCbmc.evidence.invariantId,
      badTrace: badCbmc.evidence.trace,
      badAgreesWithInRepo: true,
      states: cleanCbmc.evidence.states,
    };
  }

  const driftSource = fixture('payment-double-charge', 'typescript');
  const driftReplay = driftSource.replace(
    "case 'paying': this.state = 'done'; break;",
    "case 'paying': this.state = 'idle'; break;",
  );
  const driftObligation = makeObligation({
    subject: { lang: 'typescript', file: 'drift.ts', symbol: 'Payment', hostRegistered: true },
    fragment: 'cbmc-switch-state',
    property: { kind: 'invariant', spec: 'NoDoubleCharge' },
    sourceRef: { file: 'drift.ts', line: 1, hash: 'fixture' },
    semantics: { gaps: ['cbmc-switch-state fragment only'] },
  });
  const drift = await runRegistered(driftObligation, {
    source: driftSource,
    replaySource: driftReplay,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
  });

  return {
    schema: SCHEMA,
    release: {
      id: release.id,
      version: release.version,
      assetName: release.asset.name,
      assetSha256: release.asset.sha256,
      executableCommand: release.executable.command,
      executableSha256: release.executable.sha256,
    },
    checks: {
      releasePinsMatch:
        assetSha === release.asset.sha256 && executableSha === release.executable.sha256,
      registeredRoutes: routes.length,
      tamperedAssetRefused:
        tamperedAsset.registered.length === 0 &&
        tamperedAsset.refused.some((entry) => entry.reason === 'release asset checksum mismatch'),
      tamperedExecutableRefused:
        tamperedExecutable.registered.length === 0 &&
        tamperedExecutable.refused.some((entry) => entry.reason === 'checksum mismatch'),
      missingExecutableRefused:
        missingExecutable.registered.length === 0 &&
        missingExecutable.refused.some((entry) => entry.reason === 'binary missing'),
      driftDowngraded: drift.kind === 'model-false-positive',
      checkedLanguages: Object.keys(languages).length,
    },
    languages,
    routes,
  };
}

const artifact = await recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-EXTERNAL-GATE check green: ${release.id} · ${String(artifact.checks.checkedLanguages)} languages · ` +
      'cbmc and in-repo oracle agree',
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `VERIFY-EXTERNAL-GATE wrote ${release.id} · ${String(artifact.checks.checkedLanguages)} languages`,
  );
}
