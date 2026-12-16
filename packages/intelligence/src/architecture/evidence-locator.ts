// @code-analyzer/intelligence — architecture evidence locator (R-278)
//
// **The story.** R-277 put a file path on every architecture node and relation, but a path cannot be reopened once the
// checkout moves on. This module turns each evidence path into a locator that can be re-checked later: which
// repository, which 40-hex commit it was read at, which line the probe symbol sits on, and the SHA-256 of the file
// content at that commit. Verification is the inverse pass: re-read the file and refuse any entry whose hash, commit
// or line no longer matches. A fact whose locator cannot be resolved is left unlocated and reported, never invented.
//
// **What it borrows.** Archify's evidence receipts (an artefact is only trusted if the sources it cites still hash to
// the recorded digest) and the "every claim carries a re-openable locator" invariant from LikeC4's code-to-likec4
// contract. The locator is a pure enrichment pass over an already-validated model: it never adds or removes facts.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type {
  ArchitectureEvidence,
  ArchitectureExplorer,
  ArchitectureNode,
  ArchitectureRelation,
} from './architecture-explorer.js';

export const EVIDENCE_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/** Reads one repository-relative file; returns `null` when the file does not exist or cannot be read. */
export interface EvidenceReader {
  read(repo: string, path: string): string | null;
}

export interface LocateEvidenceOptions {
  readonly commit: string;
  readonly reader: EvidenceReader;
}

export interface EvidenceGap {
  readonly repo: string;
  readonly path: string;
}

export interface LocatedEvidenceResult {
  readonly model: ArchitectureExplorer;
  readonly total: number;
  readonly located: number;
  readonly unresolved: readonly EvidenceGap[];
}

export type EvidenceMismatchReason =
  | 'unlocated'
  | 'commit-mismatch'
  | 'missing-file'
  | 'content-sha256-mismatch'
  | 'line-out-of-range';

export interface EvidenceMismatch {
  readonly location: string;
  readonly repo: string;
  readonly path: string;
  readonly reason: EvidenceMismatchReason;
}

export interface VerifyEvidenceResult {
  readonly checked: number;
  readonly mismatches: readonly EvidenceMismatch[];
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Build a reader rooted at one checkout directory per repository. Paths that are absolute, contain `..` or escape
 * the repository root are refused, so an evidence path can never read outside its own checkout.
 */
export function createWorkspaceEvidenceReader(
  roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): EvidenceReader {
  const entries: [string, string][] =
    typeof (roots as ReadonlyMap<string, string>).entries === 'function'
      ? [...(roots as ReadonlyMap<string, string>).entries()]
      : Object.entries(roots as Readonly<Record<string, string>>);
  const resolved = new Map<string, string>(
    entries.map(([repo, root]) => [repo, resolve(root)] as const),
  );
  return {
    read(repo, path) {
      const root = resolved.get(repo);
      if (root === undefined) return null;
      const cleaned = path.replace(/\\/g, '/').replace(/^\.\/+/, '');
      if (cleaned === '' || cleaned.startsWith('/') || cleaned.split('/').includes('..')) {
        return null;
      }
      try {
        return readFileSync(resolve(root, cleaned), 'utf8');
      } catch {
        return null;
      }
    },
  };
}

function probeNames(values: readonly string[]): string[] {
  return values.filter((value) => value !== '' && value !== '(module)');
}

function firstLineWith(content: string, probes: readonly string[]): number | null {
  if (probes.length === 0) return null;
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (probes.some((probe) => line.includes(probe))) return index + 1;
  }
  return null;
}

type CachedFile = { readonly content: string; readonly hash: string } | null;

function evidenceKey(entry: ArchitectureEvidence): string {
  return `${entry.repo}|${entry.path}`;
}

/**
 * Enrich every node and relation evidence entry with its commit pin, content hash and probe line. Entries whose
 * file is missing stay unlocated and are reported; the model is never silently patched.
 */
export function locateArchitectureEvidence(
  model: ArchitectureExplorer,
  options: LocateEvidenceOptions,
): LocatedEvidenceResult {
  if (!EVIDENCE_COMMIT_PATTERN.test(options.commit)) {
    throw new Error(
      `evidence commit must be a 40-hex SHA, received "${options.commit}" (${String(options.commit.length)} chars)`,
    );
  }
  const cache = new Map<string, CachedFile>();
  const unresolved = new Map<string, EvidenceGap>();

  const readCached = (entry: ArchitectureEvidence): CachedFile => {
    const key = evidenceKey(entry);
    if (cache.has(key)) return cache.get(key) as CachedFile;
    const content = options.reader.read(entry.repo, entry.path);
    const value = content === null ? null : { content, hash: sha256(content) };
    cache.set(key, value);
    return value;
  };

  const locateEntry = (
    entry: ArchitectureEvidence,
    probes: readonly string[],
  ): ArchitectureEvidence => {
    const file = readCached(entry);
    if (file === null) {
      unresolved.set(evidenceKey(entry), { repo: entry.repo, path: entry.path });
      return entry;
    }
    return {
      repo: entry.repo,
      path: entry.path,
      line: firstLineWith(file.content, probes),
      commit: options.commit,
      contentSha256: file.hash,
    };
  };

  let total = 0;
  let located = 0;
  const countEntry = (entry: ArchitectureEvidence): void => {
    total += 1;
    if (entry.contentSha256 !== undefined) located += 1;
  };

  const nodes: ArchitectureNode[] = model.nodes.map((node) => {
    const probes = node.kind === 'symbol' ? probeNames([node.name]) : [];
    const evidence = node.evidence.map((entry) => locateEntry(entry, probes));
    for (const entry of evidence) countEntry(entry);
    return { ...node, evidence };
  });

  const relations: ArchitectureRelation[] = model.relations.map((relation) => {
    const probes = probeNames(relation.symbols);
    const evidence = relation.evidence.map((entry) => locateEntry(entry, probes));
    for (const entry of evidence) countEntry(entry);
    return { ...relation, evidence };
  });

  return {
    model: { ...model, nodes, relations },
    total,
    located,
    unresolved: [...unresolved.values()].sort((left, right) =>
      `${left.repo}|${left.path}`.localeCompare(`${right.repo}|${right.path}`),
    ),
  };
}

/** Re-open every located evidence entry and report anything that no longer matches its recorded locator. */
export function verifyArchitectureEvidence(
  model: ArchitectureExplorer,
  options: LocateEvidenceOptions,
): VerifyEvidenceResult {
  if (!EVIDENCE_COMMIT_PATTERN.test(options.commit)) {
    throw new Error(
      `evidence commit must be a 40-hex SHA, received "${options.commit}" (${String(options.commit.length)} chars)`,
    );
  }
  const mismatches: EvidenceMismatch[] = [];
  let checked = 0;

  const check = (location: string, entry: ArchitectureEvidence): void => {
    checked += 1;
    const report = (reason: EvidenceMismatchReason): void => {
      mismatches.push({ location, repo: entry.repo, path: entry.path, reason });
    };
    if (entry.commit === undefined || entry.contentSha256 === undefined) {
      report('unlocated');
      return;
    }
    if (entry.commit !== options.commit) {
      report('commit-mismatch');
      return;
    }
    const content = options.reader.read(entry.repo, entry.path);
    if (content === null) {
      report('missing-file');
      return;
    }
    if (sha256(content) !== entry.contentSha256) {
      report('content-sha256-mismatch');
      return;
    }
    if (entry.line !== undefined && entry.line !== null) {
      const lines = content.split('\n').length;
      if (!Number.isInteger(entry.line) || entry.line < 1 || entry.line > lines) {
        report('line-out-of-range');
      }
    }
  };

  for (const node of model.nodes) {
    for (const entry of node.evidence) check(node.fqn, entry);
  }
  for (const relation of model.relations) {
    for (const entry of relation.evidence) check(relation.id, entry);
  }
  return { checked, mismatches };
}
