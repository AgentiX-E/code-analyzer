// @code-analyzer/intelligence — service-level architecture recovery for polyglot microservice workspaces
//
// **The story.** A reviewer asks which services call which inside a polyglot microservice repository. The
// cross-repository indexer answers import questions; it does not recover deployment-level service dependencies that
// cross process boundaries over HTTP or gRPC through environment variables declared in a compose manifest. This
// module recovers that service graph deterministically from two independent source classes — deployment manifest
// bindings (environment variable values naming a sibling service by URL, host:port or bare host) and source
// references (environment variable reads, URL literals and host:port literals) — and records file/line markers for
// every edge.
//
// **What it borrows.** The service-level architecture recovery task evaluated by the EMSE 2025 tool comparison and
// the PolyEats polyglot microservice benchmark: components are services, edges are caller → callee dependencies,
// and scoring compares the recovered graph with an independently annotated ground truth. No LLM and no network are
// used by the recovery itself.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SERVICE_GRAPH_MARKER_KINDS = [
  'manifest-env',
  'literal-url',
  'literal-host-port',
] as const;
export type ServiceGraphMarkerKind = (typeof SERVICE_GRAPH_MARKER_KINDS)[number];

export interface ServiceGraphMarker {
  readonly kind: ServiceGraphMarkerKind;
  /** Service-relative source path; for a manifest binding the variable can be traced from `bindings`. */
  readonly path: string;
  /** 1-based line in the source file. */
  readonly line: number;
  /** The variable name or literal that produced the marker. */
  readonly probe: string;
}

export interface ServiceGraphEdge {
  readonly caller: string;
  readonly callee: string;
  readonly markers: readonly ServiceGraphMarker[];
}

export interface ServiceGraphBinding {
  readonly variable: string;
  readonly callees: readonly string[];
}

export interface ServiceGraphRecoveryOptions {
  /** Service name → checkout directory. Names are the node ids of the recovered graph. */
  readonly serviceRoots: ReadonlyMap<string, string>;
  /** Optional deployment manifests (compose files) mapping environment variables to sibling services. */
  readonly manifests?: readonly string[];
}

export interface ServiceGraphRecovery {
  readonly version: '1.0';
  readonly services: readonly string[];
  readonly manifests: readonly string[];
  readonly bindings: readonly ServiceGraphBinding[];
  readonly edges: readonly ServiceGraphEdge[];
}

const SKIP_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'vendor',
  'dist',
  'build',
  'target',
  '.cache',
  'coverage',
  '__pycache__',
]);

const SOURCE_EXTENSIONS = new Set([
  '.go',
  '.java',
  '.kt',
  '.kts',
  '.py',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.mjs',
  '.cjs',
  '.groovy',
  '.swift',
  '.ets',
  '.rb',
  '.php',
  '.cs',
  '.rs',
  '.scala',
  '.properties',
  '.yaml',
  '.yml',
  '.json',
  '.xml',
  '.proto',
  '.sql',
  '.sh',
  '.tf',
  '.toml',
  '.ini',
  '.cfg',
  '.env',
]);

const URL_WITH_SCHEME =
  /\b[a-zA-Z][\w+.-]*:\/\/(?:[^\s/@]+(?::[^\s/@]*)?@)?([A-Za-z0-9][A-Za-z0-9.-]*)/g;
const HOST_PORT = /(?<![\w./@-])(?<!\/\/)([a-z][a-z0-9-]+):(\d{2,5})(?![\d.])/g;
const HTTP_URL = /\bhttps?:\/\/(?:[^\s/'":@]+(?::[^\s/'"]*)?@)?([A-Za-z0-9][A-Za-z0-9.-]*)/g;
const ENV_LINE = /^\s*(?:-\s*)?([A-Z][A-Z0-9_]*)\s*[:=]\s*(.+?)\s*$/;

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkSourceFiles(directory: string, prefix: string, out: string[]): void {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) walkSourceFiles(full, relative, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf('.');
    const extension = dot === -1 ? '' : entry.name.slice(dot);
    if (SOURCE_EXTENSIONS.has(extension)) out.push(relative);
  }
}

function increment(host: string, services: ReadonlySet<string>, callees: Set<string>): void {
  if (services.has(host)) callees.add(host);
}

/** Parse deployment manifests into variable → sibling service bindings without reading the topology. */
function parseManifestBindings(
  manifests: readonly string[],
  services: ReadonlySet<string>,
): Map<string, Set<string>> {
  const bindings = new Map<string, Set<string>>();
  for (const manifest of manifests) {
    const lines = readFileSync(manifest, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const match = ENV_LINE.exec(line);
      if (match === null) continue;
      const variable = match[1] as string;
      const value = match[2] as string;
      const callees = new Set<string>();
      for (const url of value.matchAll(URL_WITH_SCHEME))
        increment(url[1] as string, services, callees);
      for (const hostPort of value.matchAll(HOST_PORT))
        increment(hostPort[1] as string, services, callees);
      const bare = value.replace(/^["']|["']$/g, '');
      if (variable.endsWith('_HOST') && services.has(bare)) callees.add(bare);
      if (callees.size === 0) continue;
      const existing = bindings.get(variable) ?? new Set<string>();
      for (const callee of callees) existing.add(callee);
      bindings.set(variable, existing);
    }
  }
  return bindings;
}

function markersForEdge(
  caller: string,
  path: string,
  line: number,
  text: string,
  serviceNames: ReadonlySet<string>,
  envMatchers: readonly {
    readonly variable: string;
    readonly pattern: RegExp;
    readonly callees: readonly string[];
  }[],
  out: Map<string, Map<string, ServiceGraphMarker>>,
): void {
  for (const matcher of envMatchers) {
    if (!matcher.pattern.test(text)) continue;
    for (const callee of matcher.callees) {
      if (callee === caller) continue;
      const bucket = out.get(callee) ?? new Map<string, ServiceGraphMarker>();
      bucket.set(`manifest-env|${path}|${String(line)}|${matcher.variable}`, {
        kind: 'manifest-env',
        path,
        line,
        probe: matcher.variable,
      });
      out.set(callee, bucket);
    }
  }

  for (const match of text.matchAll(HTTP_URL)) {
    const host = match[1] as string;
    if (!serviceNames.has(host) || host === caller) continue;
    const bucket = out.get(host) ?? new Map<string, ServiceGraphMarker>();
    const key = `literal-url|${path}|${String(line)}|${match[0]}`;
    if (!bucket.has(key)) {
      bucket.set(key, { kind: 'literal-url', path, line, probe: match[0] });
    }
    out.set(host, bucket);
  }

  for (const match of text.matchAll(HOST_PORT)) {
    const host = match[1] as string;
    if (!serviceNames.has(host) || host === caller) continue;
    const bucket = out.get(host) ?? new Map<string, ServiceGraphMarker>();
    const key = `literal-host-port|${path}|${String(line)}|${match[0]}`;
    if (!bucket.has(key)) {
      bucket.set(key, { kind: 'literal-host-port', path, line, probe: match[0] });
    }
    out.set(host, bucket);
  }
}

/**
 * Recover the directed service graph of a polyglot workspace. Every edge carries deterministic source markers;
 * the output is sorted by caller and callee so two runs are byte-identical.
 */
export function recoverServiceGraph(options: ServiceGraphRecoveryOptions): ServiceGraphRecovery {
  const services = sortedUnique(options.serviceRoots.keys());
  const serviceNames = new Set(services);
  const manifests = [...(options.manifests ?? [])];
  const bindings = parseManifestBindings(manifests, serviceNames);
  const envMatchers = [...bindings.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([variable, callees]) => ({
      variable,
      pattern: new RegExp(`\\b${escapeRegExp(variable)}\\b`),
      callees: sortedUnique(callees),
    }));

  const edges: ServiceGraphEdge[] = [];
  for (const service of services) {
    const root = options.serviceRoots.get(service) as string;
    const files: string[] = [];
    walkSourceFiles(root, '', files);
    const edgeMarkers = new Map<string, Map<string, ServiceGraphMarker>>();
    for (const relative of files) {
      const absolute = join(root, relative);
      const lines = readFileSync(absolute, 'utf8').split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const text = lines[index] as string;
        markersForEdge(service, relative, index + 1, text, serviceNames, envMatchers, edgeMarkers);
      }
    }
    for (const callee of [...edgeMarkers.keys()].sort((left, right) => left.localeCompare(right))) {
      const markers = [...(edgeMarkers.get(callee) as Map<string, ServiceGraphMarker>).entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, marker]) => marker);
      edges.push({ caller: service, callee, markers });
    }
  }

  return {
    version: '1.0',
    services,
    manifests,
    bindings: [...bindings.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([variable, callees]) => ({ variable, callees: sortedUnique(callees) })),
    edges,
  };
}

/** One-line summary: services, distinct edges, and markers per source class. */
export function summarizeServiceGraph(recovery: ServiceGraphRecovery): string {
  const counts: Record<ServiceGraphMarkerKind, number> = {
    'manifest-env': 0,
    'literal-url': 0,
    'literal-host-port': 0,
  };
  for (const edge of recovery.edges) {
    for (const marker of edge.markers) counts[marker.kind] += 1;
  }
  return (
    `Service graph: ${String(recovery.services.length)} services, ${String(recovery.edges.length)} edges ` +
    `(markers: ${String(counts['manifest-env'])} manifest-env, ${String(counts['literal-url'])} literal-url, ` +
    `${String(counts['literal-host-port'])} literal-host-port)\n`
  );
}
