// @code-analyzer/verify — R-302: a backend manifest pins the exact binary a process adapter may
// execute. An entry names a language fragment, a command line, the wire protocol and the SHA-256 of
// the executable. Registration into the backend registry happens only when the digest of the binary
// actually present matches the manifest; a missing binary, a mismatched byte or a foreign protocol
// is recorded as refused and never registered, so a machine with a different checker cannot silently
// answer an obligation.

import { verifyChecksums } from './checksums.js';
import { PROCESS_PROTOCOL, createProcessBackendAdapter } from '../backends/process.js';

import type { ProvisionReport } from './checksums.js';
import type { BackendRegistry } from '../vir/registry.js';

export const BACKEND_MANIFEST_SCHEMA = 'code-analyzer/backend-manifest/1';

export interface BackendManifestEntry {
  readonly id: string;
  readonly lang: string;
  readonly fragment: string;
  readonly source: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly protocol: string;
  readonly sha256: string;
}

export interface BackendManifest {
  readonly schema: typeof BACKEND_MANIFEST_SCHEMA;
  readonly entries: readonly BackendManifestEntry[];
}

export interface PinnedRefusal {
  readonly id: string;
  readonly reason: string;
}

export interface PinnedRegistration {
  readonly registered: readonly string[];
  readonly refused: readonly PinnedRefusal[];
  readonly report: ProvisionReport;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function textField(value: unknown, where: string, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${where}.${field} must be a non-empty string`);
  }
  return value;
}

/** Parse and validate a pinned backend manifest; a foreign or incomplete shape is refused. */
export function parseBackendManifest(bytes: string): BackendManifest {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('backend manifest must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  if (record['schema'] !== BACKEND_MANIFEST_SCHEMA) {
    throw new Error(
      `unsupported backend manifest schema '${String(record['schema'])}' (expected '${BACKEND_MANIFEST_SCHEMA}')`,
    );
  }
  const entries = record['entries'];
  if (!Array.isArray(entries)) throw new Error("backend manifest is missing array 'entries'");
  const result: BackendManifestEntry[] = [];
  const seen = new Set<string>();
  entries.forEach((raw, index) => {
    const where = `entries[${index}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error(`${where} must be an object`);
    }
    const entry = raw as Record<string, unknown>;
    const id = textField(entry['id'], where, 'id');
    const lang = textField(entry['lang'], where, 'lang');
    const fragment = textField(entry['fragment'], where, 'fragment');
    const source = textField(entry['source'], where, 'source');
    const command = textField(entry['command'], where, 'command');
    const protocol = textField(entry['protocol'], where, 'protocol');
    const sha256 = textField(entry['sha256'], where, 'sha256');
    if (!SHA256_HEX.test(sha256)) {
      throw new Error(`${where}.sha256 must be a 64-character lowercase hex digest`);
    }
    const rawArgs = entry['args'];
    if (
      !Array.isArray(rawArgs) ||
      !rawArgs.every((arg): arg is string => typeof arg === 'string')
    ) {
      throw new Error(`${where}.args must be a string array`);
    }
    if (seen.has(id)) throw new Error(`duplicate backend id '${id}'`);
    seen.add(id);
    result.push({ id, lang, fragment, source, command, args: rawArgs, protocol, sha256 });
  });
  return { schema: BACKEND_MANIFEST_SCHEMA, entries: result };
}

/** Compare every pinned entry against the digest the environment actually provides. */
export function verifyBackendManifest(
  manifest: BackendManifest,
  digestOf: (entry: BackendManifestEntry) => string | undefined,
): ProvisionReport {
  const expected: Record<string, string> = {};
  const byId = new Map<string, BackendManifestEntry>();
  for (const entry of manifest.entries) {
    expected[entry.id] = entry.sha256;
    byId.set(entry.id, entry);
  }
  return verifyChecksums(expected, (id) => digestOf(byId.get(id) as BackendManifestEntry));
}

/**
 * Register one process adapter per manifest entry only after its binary digest matches. Refusals
 * carry a reason and leave the registry untouched for that language/fragment route.
 */
export function registerPinnedBackends(
  registry: BackendRegistry,
  manifest: BackendManifest,
  digestOf: (entry: BackendManifestEntry) => string | undefined,
): PinnedRegistration {
  const report = verifyBackendManifest(manifest, digestOf);
  const registered: string[] = [];
  const refused: PinnedRefusal[] = [];
  for (const entry of manifest.entries) {
    if (report.missing.includes(entry.id)) {
      refused.push({ id: entry.id, reason: 'binary missing' });
      continue;
    }
    if (report.mismatched.includes(entry.id)) {
      refused.push({ id: entry.id, reason: 'checksum mismatch' });
      continue;
    }
    if (entry.protocol !== PROCESS_PROTOCOL) {
      refused.push({ id: entry.id, reason: `unsupported protocol '${entry.protocol}'` });
      continue;
    }
    const adapter = createProcessBackendAdapter({
      id: entry.id,
      source: entry.source,
      command: entry.command,
      args: entry.args,
    });
    registry.register({ lang: entry.lang, fragment: entry.fragment, adapter });
    registered.push(entry.id);
  }
  return { registered, refused, report };
}
