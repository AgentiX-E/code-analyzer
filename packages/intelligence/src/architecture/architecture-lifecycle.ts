// @code-analyzer/intelligence — repository file inventory for lifecycle-aware architecture drift (R-286, G6)
//
// **The story.** A file can change in two different ways between two revisions of a repository: it can be created,
// deleted or renamed on disk (a lifecycle change), or it can stay untouched on disk while entering or leaving the
// relation graph the explorer models (a participation change). A file-node diff over two explorers alone sees both
// as "node added / node removed"; only a repository inventory tells them apart.
//
// **What it is.** An inventory is the sorted set of `repository|path` identities that exist in the checkouts at one
// revision. It is collected by walking the checkouts (skipping only the `.git` directory and non-regular entries) and
// is parsed fail-closed so a malformed document can never silently turn lifecycle facts into participation facts. The
// inventory never reads the topology, the explorer or the drift compiler; the drift compiler consumes it.

import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Repository file inventory at one revision: sorted unique `repository|path` identities. */
export interface ArchitectureFileInventory {
  readonly version: '1.0';
  readonly files: readonly string[];
}

function invalidIdentity(identity: string): string | null {
  const bar = identity.indexOf('|');
  if (bar <= 0) return 'must be <repository>|<path>';
  if (identity.indexOf('|', bar + 1) !== -1) return 'must contain exactly one "|"';
  const repo = identity.slice(0, bar);
  const path = identity.slice(bar + 1);
  if (repo.trim() !== repo || repo === '')
    return 'repository name must be a non-empty trimmed string';
  if (path === '' || path.startsWith('/') || path.includes('\\'))
    return 'path must be repository-relative';
  if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return 'path must not contain empty, "." or ".." segments';
  }
  return null;
}

/** Fail-closed parse of a file-inventory document. Duplicates are refused; output is sorted deterministically. */
export function parseArchitectureFileInventory(value: unknown): ArchitectureFileInventory {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('file inventory must be a JSON object');
  }
  const record = value as Record<string, unknown>;
  if (record['version'] !== '1.0') {
    throw new Error('file inventory "version" must be "1.0"');
  }
  const raw = record['files'];
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
    throw new Error('file inventory "files" must be an array of strings');
  }
  const files: string[] = [];
  const seen = new Set<string>();
  for (const identity of raw as string[]) {
    const reason = invalidIdentity(identity);
    if (reason !== null)
      throw new Error(`file inventory identity "${identity}" is invalid: ${reason}`);
    if (seen.has(identity)) throw new Error(`file inventory repeats identity "${identity}"`);
    seen.add(identity);
    files.push(identity);
  }
  files.sort((left, right) => left.localeCompare(right));
  return { version: '1.0', files };
}

function walkRepository(root: string, relativeDir: string, out: string[]): void {
  const entries = readdirSync(join(root, relativeDir), { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    const relativePath = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) walkRepository(root, relativePath, out);
    else if (entry.isFile()) out.push(relativePath);
  }
}

function rootEntries(
  roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): readonly (readonly [string, string])[] {
  return typeof (roots as ReadonlyMap<string, string>).entries === 'function'
    ? [...(roots as ReadonlyMap<string, string>).entries()]
    : Object.entries(roots as Readonly<Record<string, string>>);
}

/** Walk one checkout per repository and return the sorted inventory of every regular file outside `.git`. */
export function collectWorkspaceFileInventory(
  roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): ArchitectureFileInventory {
  const entries = rootEntries(roots);
  if (entries.length === 0) throw new Error('at least one repository checkout is required');
  const files: string[] = [];
  for (const [repo, directory] of [...entries].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (repo.trim() === '' || repo !== repo.trim()) {
      throw new Error(`invalid repository name "${repo}"`);
    }
    const root = resolve(directory);
    const stat = statSync(root, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isDirectory()) {
      throw new Error(`repository checkout is not a directory: ${repo}=${directory}`);
    }
    const paths: string[] = [];
    walkRepository(root, '', paths);
    for (const path of paths.sort((left, right) => left.localeCompare(right))) {
      files.push(`${repo}|${path}`);
    }
  }
  return parseArchitectureFileInventory({ version: '1.0', files });
}
