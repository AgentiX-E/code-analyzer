// @code-analyzer/web — cross-repository tool calls behind the Cross-Repo and Repo Groups tabs
//
// **Every name here exists in the MCP catalog and every call shape is the catalog's.** The panels used to call
// `cross_repo_stats`, `cross_repo_graph`, `version_compatibility`, `rule_templates`, `rule_template` and
// `create_custom_rule`, six names no tool in the product answers, so the tab could only ever draw zeros. This module
// names the seven real tools the two tabs read: `manage_repo_group` (list/create/add_repo/remove_repo/delete),
// `sync_contracts`, `discover_related_repos`, `cross_repo_search` and `list_standards`.
//
// A refused call or a non-JSON payload is a null answer, never a throw: every reader already has an empty state, and
// a panel that crashes on one bad reply is worse than a panel that says it has nothing to show.

import { callTool } from './client';
import { callToolJson, describeError } from './tool-call';
import { parseToolReply } from './tool-reply';

export { describeError };

// ---------------------------------------------------------------------------
// Payload shapes the tools return
// ---------------------------------------------------------------------------

export interface RepoGroupSummary {
  groupId: string;
  name: string;
  description: string;
  repos: string[];
  repoCount: number;
}

export interface RelatedRepo {
  repo: string;
  relationType: string;
  sharedSymbols: string[];
  relevance: number;
}

export interface SyncedContract {
  contract: string;
  status: string;
}

export interface ContractSyncResult {
  groupId: string;
  direction: string;
  synced: number;
  conflicts: number;
  syncDetails: SyncedContract[];
  status: string;
}

export interface CrossRepoSearchHit {
  repo: string;
  symbol: string;
  qualifiedName: string;
  filePath: string;
  startLine: number;
  relevance: number;
  snippet?: string;
}

export interface CrossRepoSearchResult {
  query: string;
  totalResults: number;
  items: CrossRepoSearchHit[];
  reposSearched: string[];
}

export interface ProjectStandard {
  standardId?: string;
  name: string;
  category: string;
  description?: string;
  rules?: unknown[];
}

export interface ProjectStandards {
  projectId: string;
  standards: ProjectStandard[];
  total: number;
  builtInCount: number;
  customCount: number;
}

export type GroupActionResult = { ok: true; groupId?: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function normalizeGroup(entry: unknown): RepoGroupSummary | null {
  if (!isRecord(entry)) return null;
  const groupId = stringOr(entry['groupId'], '');
  if (groupId === '') return null;
  const repos = stringList(entry['repos']);
  return {
    groupId,
    name: stringOr(entry['name'], groupId),
    description: stringOr(entry['description'], ''),
    repos,
    repoCount: numberOr(entry['repoCount'], repos.length),
  };
}

function normalizeRelated(entry: unknown): RelatedRepo | null {
  if (!isRecord(entry)) return null;
  const repo = stringOr(entry['repo'], '');
  if (repo === '') return null;
  return {
    repo,
    relationType: stringOr(entry['relationType'], 'related'),
    sharedSymbols: stringList(entry['sharedSymbols']),
    relevance: numberOr(entry['relevance'], 0),
  };
}

function normalizeSearchHit(entry: unknown): CrossRepoSearchHit | null {
  if (!isRecord(entry)) return null;
  const repo = stringOr(entry['repo'], '');
  const qualifiedName = stringOr(entry['qualifiedName'], stringOr(entry['symbol'], ''));
  if (repo === '' || qualifiedName === '') return null;
  return {
    repo,
    symbol: stringOr(entry['symbol'], qualifiedName),
    qualifiedName,
    filePath: stringOr(entry['filePath'], ''),
    startLine: numberOr(entry['startLine'], 0),
    relevance: numberOr(entry['relevance'], 0),
    ...(typeof entry['snippet'] === 'string' ? { snippet: entry['snippet'] } : {}),
  };
}

function normalizeStandard(entry: unknown): ProjectStandard | null {
  if (!isRecord(entry)) return null;
  const name = stringOr(entry['name'], '');
  if (name === '') return null;
  return {
    name,
    category: stringOr(entry['category'], 'custom'),
    ...(typeof entry['standardId'] === 'string' ? { standardId: entry['standardId'] } : {}),
    ...(typeof entry['description'] === 'string' ? { description: entry['description'] } : {}),
    ...(Array.isArray(entry['rules']) ? { rules: entry['rules'] } : {}),
  };
}

// ---------------------------------------------------------------------------
// Repository groups — manage_repo_group
// ---------------------------------------------------------------------------

/**
 * List the server's repo groups.
 *
 * **A refused call throws here rather than reading as "no groups"**: a reader whose group list cannot be read must be
 * told that, not shown an empty list as if their groups had gone. A reply the route did accept but that carries no
 * parseable payload is still an empty list.
 */
export async function listRepoGroups(): Promise<RepoGroupSummary[]> {
  const response = await callTool('manage_repo_group', { action: 'list' });
  const data = parseToolReply<{ groups?: unknown }>(response);
  if (data === null || !Array.isArray(data.groups)) return [];
  const groups: RepoGroupSummary[] = [];
  for (const entry of data.groups) {
    const group = normalizeGroup(entry);
    if (group !== null) groups.push(group);
  }
  return groups;
}

async function groupAction(args: Record<string, unknown>): Promise<GroupActionResult> {
  const data = await callToolJson<Record<string, unknown>>('manage_repo_group', args);
  if (data === null) return { ok: false, error: 'The server did not answer the repo group call.' };
  if (typeof data['error'] === 'string' && data['error'].length > 0) {
    return { ok: false, error: data['error'] };
  }
  return typeof data['groupId'] === 'string'
    ? { ok: true, groupId: data['groupId'] }
    : { ok: true };
}

export function createRepoGroup(name: string, description: string): Promise<GroupActionResult> {
  return groupAction({ action: 'create', name, description });
}

export function deleteRepoGroup(groupId: string): Promise<GroupActionResult> {
  return groupAction({ action: 'delete', groupId });
}

export function addRepoToGroup(groupId: string, repo: string): Promise<GroupActionResult> {
  return groupAction({ action: 'add_repo', groupId, repos: [repo] });
}

export function removeRepoFromGroup(groupId: string, repo: string): Promise<GroupActionResult> {
  return groupAction({ action: 'remove_repo', groupId, repos: [repo] });
}

// ---------------------------------------------------------------------------
// Contracts, related repos, search, standards
// ---------------------------------------------------------------------------

export async function syncGroupContracts(groupId: string): Promise<ContractSyncResult | null> {
  const data = await callToolJson<Record<string, unknown>>('sync_contracts', { groupId });
  if (data === null) return null;
  const details: SyncedContract[] = [];
  if (Array.isArray(data['syncDetails'])) {
    for (const entry of data['syncDetails']) {
      if (!isRecord(entry)) continue;
      const contract = stringOr(entry['contract'], '');
      if (contract === '') continue;
      details.push({ contract, status: stringOr(entry['status'], 'synced') });
    }
  }
  return {
    groupId: stringOr(data['groupId'], groupId),
    direction: stringOr(data['direction'], 'bidirectional'),
    synced: numberOr(data['synced'], details.length),
    conflicts: numberOr(data['conflicts'], 0),
    syncDetails: details,
    status: stringOr(data['status'], 'no-changes'),
  };
}

export async function discoverRelatedRepos(projectId: string): Promise<RelatedRepo[]> {
  const data = await callToolJson<{ relatedRepos?: unknown }>('discover_related_repos', {
    projectId,
  });
  if (data === null || !Array.isArray(data.relatedRepos)) return [];
  const related: RelatedRepo[] = [];
  for (const entry of data.relatedRepos) {
    const repo = normalizeRelated(entry);
    if (repo !== null) related.push(repo);
  }
  return related;
}

export async function searchAcrossRepos(query: string): Promise<CrossRepoSearchResult | null> {
  const data = await callToolJson<Record<string, unknown>>('cross_repo_search', { query });
  if (data === null) return null;
  const items: CrossRepoSearchHit[] = [];
  if (Array.isArray(data['items'])) {
    for (const entry of data['items']) {
      const hit = normalizeSearchHit(entry);
      if (hit !== null) items.push(hit);
    }
  }
  return {
    query: stringOr(data['query'], query),
    totalResults: numberOr(data['totalResults'], items.length),
    items,
    reposSearched: stringList(data['reposSearched']),
  };
}

export async function listProjectStandards(projectId: string): Promise<ProjectStandards | null> {
  const data = await callToolJson<Record<string, unknown>>('list_standards', { projectId });
  if (data === null) return null;
  const standards: ProjectStandard[] = [];
  if (Array.isArray(data['standards'])) {
    for (const entry of data['standards']) {
      const standard = normalizeStandard(entry);
      if (standard !== null) standards.push(standard);
    }
  }
  return {
    projectId: stringOr(data['projectId'], projectId),
    standards,
    total: numberOr(data['total'], standards.length),
    builtInCount: numberOr(data['builtInCount'], 0),
    customCount: numberOr(data['customCount'], 0),
  };
}
