// @code-analyzer/verify — R-307: a backend release pins both the distribution asset that carries a
// checker and the exact executable bytes that answer an obligation. The manifest names a real
// release (URL, asset name, asset SHA-256, executable path and SHA-256, adapter and routes); an
// entry is registered only when the bytes present on the machine match the pin. A missing or
// tampered executable leaves the routes unregistered, so verification resolves to `skipped`
// instead of running a different checker under the pinned name.

import { verifyChecksums } from './checksums.js';
import { CBMC_LANGUAGES, createCbmcFsmAdapter } from '../backends/cbmc.js';

import type { ProvisionReport } from './checksums.js';
import type { PinnedRefusal, PinnedRegistration } from './manifest.js';
import type { BackendRegistry } from '../vir/registry.js';

export const BACKEND_RELEASE_SCHEMA = 'code-analyzer/backend-release/1';
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SUPPORTED_ADAPTERS = ['cbmc-fsm'] as const;

export type BackendReleaseAdapter = (typeof SUPPORTED_ADAPTERS)[number];

export interface BackendReleaseAsset {
  readonly name: string;
  readonly url: string;
  readonly sha256: string;
}

export interface BackendReleaseExecutable {
  readonly command: string;
  readonly path: string;
  readonly sha256: string;
}

export interface BackendReleaseRoute {
  readonly lang: string;
  readonly fragment: string;
}

export interface BackendRelease {
  readonly schema: typeof BACKEND_RELEASE_SCHEMA;
  readonly id: string;
  readonly version: string;
  readonly source: string;
  readonly adapter: BackendReleaseAdapter;
  readonly asset: BackendReleaseAsset;
  readonly executable: BackendReleaseExecutable;
  readonly routes: readonly BackendReleaseRoute[];
  readonly timeoutMs?: number;
}

/** The actual bytes a machine provides for one release: the distribution asset and the executable. */
export interface ReleasePresence {
  readonly asset?: string;
  readonly executable?: string;
}

function objectField(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${where} must be a non-empty string`);
  }
  return value;
}

function sha256(value: unknown, where: string): string {
  const digest = text(value, where);
  if (!SHA256_HEX.test(digest)) {
    throw new Error(`${where} must be a 64-character lowercase hex digest`);
  }
  return digest;
}

function httpsUrl(value: unknown, where: string): string {
  const raw = text(value, where);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${where} must be an absolute URL`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${where} must use https`);
  }
  return raw;
}

function parseRoutes(value: unknown): BackendReleaseRoute[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("backend release is missing a non-empty 'routes' array");
  }
  const seen = new Set<string>();
  return value.map((raw, index) => {
    const where = `routes[${index}]`;
    const route = objectField(raw, where);
    const lang = text(route['lang'], `${where}.lang`);
    if (!CBMC_LANGUAGES.includes(lang)) {
      throw new Error(`${where}.lang '${lang}' has no cbmc-fsm extraction class`);
    }
    const fragment = text(route['fragment'], `${where}.fragment`);
    const key = `${lang}::${fragment}`;
    if (seen.has(key)) throw new Error(`duplicate release route '${key}'`);
    seen.add(key);
    return { lang, fragment };
  });
}

/** Parse and validate one `code-analyzer/backend-release/1` manifest. */
export function parseBackendRelease(bytes: string): BackendRelease {
  const parsed: unknown = JSON.parse(bytes);
  const record = objectField(parsed, 'backend release');
  if (record['schema'] !== BACKEND_RELEASE_SCHEMA) {
    throw new Error(
      `unsupported backend release schema '${String(record['schema'])}' (expected '${BACKEND_RELEASE_SCHEMA}')`,
    );
  }
  const id = text(record['id'], 'id');
  const version = text(record['version'], 'version');
  const source = httpsUrl(record['source'], 'source');
  const adapter = text(record['adapter'], 'adapter');
  if (!(SUPPORTED_ADAPTERS as readonly string[]).includes(adapter)) {
    throw new Error(`unsupported backend release adapter '${adapter}'`);
  }
  const assetRaw = objectField(record['asset'], 'asset');
  const asset: BackendReleaseAsset = {
    name: text(assetRaw['name'], 'asset.name'),
    url: httpsUrl(assetRaw['url'], 'asset.url'),
    sha256: sha256(assetRaw['sha256'], 'asset.sha256'),
  };
  const executableRaw = objectField(record['executable'], 'executable');
  const executable: BackendReleaseExecutable = {
    command: text(executableRaw['command'], 'executable.command'),
    path: text(executableRaw['path'], 'executable.path'),
    sha256: sha256(executableRaw['sha256'], 'executable.sha256'),
  };
  const routes = parseRoutes(record['routes']);
  const timeoutRaw = record['timeoutMs'];
  if (
    timeoutRaw !== undefined &&
    (typeof timeoutRaw !== 'number' || !Number.isInteger(timeoutRaw) || timeoutRaw < 1)
  ) {
    throw new Error('timeoutMs must be a positive integer');
  }
  return {
    schema: BACKEND_RELEASE_SCHEMA,
    id,
    version,
    source,
    adapter: adapter as BackendReleaseAdapter,
    asset,
    executable,
    routes,
    ...(timeoutRaw === undefined ? {} : { timeoutMs: timeoutRaw }),
  };
}

/** The two SHA-256 pins a release installs: its distribution asset and its executable. */
export function backendReleasePins(release: BackendRelease): Record<string, string> {
  return {
    [`${release.id}:asset`]: release.asset.sha256,
    [`${release.id}:executable`]: release.executable.sha256,
  };
}

/** Compare a release's two pins with the bytes the environment actually provides. */
export function verifyBackendRelease(
  release: BackendRelease,
  presence: ReleasePresence,
): ProvisionReport {
  return verifyChecksums(backendReleasePins(release), (name) =>
    name === `${release.id}:asset` ? presence.asset : presence.executable,
  );
}

function refusalReason(release: BackendRelease, report: ProvisionReport): PinnedRefusal[] {
  const refused: PinnedRefusal[] = [];
  const assetKey = `${release.id}:asset`;
  const executableKey = `${release.id}:executable`;
  if (report.missing.includes(assetKey)) {
    refused.push({ id: release.id, reason: 'release asset missing' });
  }
  if (report.mismatched.includes(assetKey)) {
    refused.push({ id: release.id, reason: 'release asset checksum mismatch' });
  }
  if (report.missing.includes(executableKey)) {
    refused.push({ id: release.id, reason: 'binary missing' });
  }
  if (report.mismatched.includes(executableKey)) {
    refused.push({ id: release.id, reason: 'checksum mismatch' });
  }
  return refused;
}

export interface RegisterReleaseOptions {
  /** Override the executable path for fixtures/gates without changing the manifest pin. */
  readonly command?: string;
}

/**
 * Register every route of a release only after both the asset and the executable match their pins.
 * On any refusal the registry is left untouched for that release and `refused` names the reason.
 */
export function registerBackendRelease(
  registry: BackendRegistry,
  release: BackendRelease,
  presence: ReleasePresence,
  options: RegisterReleaseOptions = {},
): PinnedRegistration {
  const report = verifyBackendRelease(release, presence);
  if (!report.ok) {
    return { registered: [], refused: refusalReason(release, report), report };
  }
  const adapter = createCbmcFsmAdapter({
    id: release.id,
    command: options.command ?? release.executable.path,
    version: release.version,
    executableSha: release.executable.sha256,
    ...(release.timeoutMs === undefined ? {} : { timeoutMs: release.timeoutMs }),
  });
  for (const route of release.routes) {
    registry.register({ lang: route.lang, fragment: route.fragment, adapter });
  }
  return { registered: [release.id], refused: [], report };
}
