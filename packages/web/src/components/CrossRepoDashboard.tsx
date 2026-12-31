import React, { useCallback, useEffect, useState } from 'react';

import { listProjects } from '../api/client';
import {
  describeError,
  discoverRelatedRepos,
  listProjectStandards,
  listRepoGroups,
  searchAcrossRepos,
  syncGroupContracts,
  type ContractSyncResult,
  type CrossRepoSearchResult,
  type ProjectStandards,
  type RelatedRepo,
  type RepoGroupSummary,
} from '../api/cross-repo';

import type { ProjectInfo } from '../api/client';
import type { Tab } from '../tabs';

// ---------------------------------------------------------------------------
// Graph shapes derived from `discover_related_repos`
// ---------------------------------------------------------------------------

export interface RelatedGraphNode {
  id: string;
  label: string;
}

export interface RelatedGraphEdge {
  source: string;
  target: string;
  /** The tool's relation type, upper-cased behind a `RELATED_` prefix (e.g. `RELATED_STRONG`). */
  type: string;
  /** The tool's own word for the relation (`strong`, `moderate`, `weak`, `group_member`). */
  label: string;
  /** How many symbols the two repositories share. */
  count: number;
}

export interface RelatedGraphData {
  nodes: RelatedGraphNode[];
  edges: RelatedGraphEdge[];
  byType: Record<string, number>;
}

/**
 * Turn the related repositories a real tool reports into one graph centred on the focused project.
 *
 * **The nodes and edges are the tool's, not a picture drawn beside it**: each related repo becomes a node and one
 * edge from the focused project, labelled with the relation the tool named and the number of shared symbols.
 * There is no graph at all when no project is indexed or the tool named no related repository, so a panel can say
 * "nothing yet" instead of drawing a lone dot.
 */
export function buildRelatedGraph(
  projectId: string | null,
  related: readonly RelatedRepo[],
): RelatedGraphData | null {
  if (projectId === null || related.length === 0) return null;
  const nodes: RelatedGraphNode[] = [{ id: projectId, label: projectId }];
  const edges: RelatedGraphEdge[] = [];
  const byType: Record<string, number> = {};
  for (const entry of related) {
    nodes.push({ id: entry.repo, label: entry.repo });
    const type = `RELATED_${entry.relationType.toUpperCase()}`;
    edges.push({
      source: projectId,
      target: entry.repo,
      type,
      label: entry.relationType,
      count: entry.sharedSymbols.length,
    });
    byType[type] = (byType[type] ?? 0) + 1;
  }
  return { nodes, edges, byType };
}

/** The graph as Graphviz DOT, for the download link the panel offers. */
export function graphToDot(graph: RelatedGraphData): string {
  const lines = ['digraph cross_repo {', '  rankdir=LR;'];
  for (const node of graph.nodes) {
    lines.push(`  "${node.id}";`);
  }
  for (const edge of graph.edges) {
    lines.push(
      `  "${edge.source}" -> "${edge.target}" [label="${edge.label} (${String(edge.count)})"];`,
    );
  }
  lines.push('}');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Dependency Graph Mini Visualization
// ---------------------------------------------------------------------------

const DepGraphMini: React.FC<{ graph: RelatedGraphData | null }> = ({ graph }) => {
  if (graph === null) {
    return (
      <div className="text-muted" style={{ textAlign: 'center', padding: '2rem' }}>
        No cross-repository relationships found yet. Index two repositories that share symbols, or
        create a repo group.
      </div>
    );
  }

  const nodeColors = ['#4A90D9', '#50B86C', '#E8A838', '#D94A4A', '#8B5CF6', '#06B6D4'];
  const width = 600;
  const height = 300;
  const nodes = graph.nodes;
  const edges = graph.edges;

  // Simple circular layout
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) / 2.5;

  const positions = nodes.map((node, i) => {
    const angle = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
    return {
      ...node,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      color: nodeColors[i % nodeColors.length]!,
    };
  });
  const byId = new Map(positions.map((position) => [position.id, position]));

  return (
    <div className="dep-graph-mini">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {edges.map((edge, i) => {
          const src = byId.get(edge.source)!;
          const tgt = byId.get(edge.target)!;
          return (
            <g key={`edge-${String(i)}`}>
              <line
                x1={src.x}
                y1={src.y}
                x2={tgt.x}
                y2={tgt.y}
                stroke="#888"
                strokeWidth="2"
                strokeDasharray={
                  edge.type === 'RELATED_GROUP_MEMBER'
                    ? '6,3'
                    : edge.type === 'RELATED_STRONG'
                      ? 'none'
                      : '2,4'
                }
              />
              <text
                x={(src.x + tgt.x) / 2}
                y={(src.y + tgt.y) / 2 - 5}
                fontSize="9"
                fill="#666"
                textAnchor="middle"
              >
                {edge.label.replace('_', ' ')} ({edge.count})
              </text>
            </g>
          );
        })}
        {positions.map((node) => (
          <g key={node.id}>
            <circle
              cx={node.x}
              cy={node.y}
              r={22}
              fill={`${node.color}44`}
              stroke={node.color}
              strokeWidth="2"
            />
            <text
              x={node.x}
              y={node.y + 4}
              fontSize="10"
              textAnchor="middle"
              fill={node.color}
              fontWeight="bold"
            >
              {node.label.length > 12 ? node.label.slice(0, 10) + '..' : node.label}
            </text>
            <title>{node.label}</title>
          </g>
        ))}
      </svg>
      <div
        className="graph-legend"
        style={{
          display: 'flex',
          gap: '1rem',
          justifyContent: 'center',
          fontSize: '0.75rem',
          marginTop: '0.5rem',
        }}
      >
        <span>— STRONG</span>
        <span style={{ textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
          ··· OTHER
        </span>
        <span style={{ textDecoration: 'underline', textDecorationStyle: 'dashed' }}>
          - - GROUP MEMBER
        </span>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// CrossRepoDashboard Component
// ---------------------------------------------------------------------------

interface GroupContracts {
  groupName: string;
  result: ContractSyncResult;
}

export interface CrossRepoDashboardProps {
  onNavigate?: (tab: Tab) => void;
  /** The cross-repository question a shared link wrote; empty when there is none. */
  initialQuery?: string | null;
  /** Called when the box changes so the shell can write the question in place. */
  onQueryChange?: (query: string) => void;
}

const CrossRepoDashboard: React.FC<CrossRepoDashboardProps> = ({
  onNavigate,
  initialQuery = null,
  onQueryChange,
}) => {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [groups, setGroups] = useState<RepoGroupSummary[]>([]);
  const [related, setRelated] = useState<RelatedRepo[]>([]);
  const [contracts, setContracts] = useState<GroupContracts[]>([]);
  const [standards, setStandards] = useState<ProjectStandards | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(initialQuery ?? '');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<CrossRepoSearchResult | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);

  // **The address bar is the source of truth for a linked question.** Typing writes the route through the shell;
  // a reload, Back/Forward or a second deep link land here as a new prop and replace the box, so the panel always
  // draws the link that is open. A link only writes the box — it never submits the search by itself.
  useEffect(() => {
    setQuery(initialQuery ?? '');
  }, [initialQuery]);

  /**
   * Read every card from the tool that owns it.
   *
   * `list_projects` is the only call that throws when the server refuses; a rejected tool reply is a null answer
   * from the wrappers and each card renders its own empty sentence. The synthetic `cross-repo:` project a group
   * index creates is not a repository a reader indexed, so it is not counted as one.
   */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const indexed = (await listProjects()).filter(
        (project) => !project.id.startsWith('cross-repo:'),
      );
      const loadedGroups = await listRepoGroups().catch(() => []);
      const focus = indexed[0]?.id ?? null;
      const [relatedRepos, contractEntries, standardsData] = await Promise.all([
        focus === null ? Promise.resolve<RelatedRepo[]>([]) : discoverRelatedRepos(focus),
        Promise.all(
          loadedGroups.map(async (group) => ({
            groupName: group.name,
            result: await syncGroupContracts(group.groupId),
          })),
        ),
        focus === null
          ? Promise.resolve<ProjectStandards | null>(null)
          : listProjectStandards(focus),
      ]);
      setProjects(indexed);
      setGroups(loadedGroups);
      setRelated(relatedRepos);
      setContracts(
        contractEntries.filter((entry): entry is GroupContracts => entry.result !== null),
      );
      setStandards(standardsData);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runSearch = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const question = query.trim();
    if (question === '') return;
    setSearching(true);
    setSearchFailed(false);
    const result = await searchAcrossRepos(question);
    setSearchResult(result);
    setSearchFailed(result === null);
    setSearching(false);
  };

  if (loading) {
    return (
      <div className="cross-repo-dashboard">
        <div className="loading">Loading cross-repo data...</div>
      </div>
    );
  }

  if (error !== null) {
    return (
      <div className="cross-repo-dashboard">
        <div className="error-banner">{error}</div>
        <div className="quick-actions">
          <button className="btn-primary" onClick={() => void load()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  const focusProjectId = projects[0]?.id ?? null;
  const graph = buildRelatedGraph(focusProjectId, related);
  const symbolCount = projects.reduce((sum, project) => sum + (project.nodeCount ?? 0), 0);
  const contractCount = contracts.reduce((sum, entry) => sum + entry.result.synced, 0);
  const conflictCount = contracts.reduce((sum, entry) => sum + entry.result.conflicts, 0);
  const contractRows = contracts.flatMap((entry) =>
    entry.result.syncDetails.map((detail) => ({ ...detail, groupName: entry.groupName })),
  );
  const standardRows = standards?.standards ?? [];

  return (
    <div className="cross-repo-dashboard">
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-value">{projects.length}</div>
          <div className="stat-label">Indexed Repos</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{symbolCount}</div>
          <div className="stat-label">Symbols Indexed</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{groups.length}</div>
          <div className="stat-label">Repo Groups</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{contractCount}</div>
          <div className="stat-label">API Contracts</div>
        </div>
      </div>

      <div className="dashboard-grid">
        <div className="card">
          <h3>Cross-Repo Dependency Graph</h3>
          <DepGraphMini graph={graph} />
          <div className="quick-actions" style={{ marginTop: '0.5rem' }}>
            <button className="btn-primary" onClick={() => void load()}>
              Refresh Graph
            </button>
            {graph === null ? (
              <button className="btn-secondary" disabled>
                Export DOT
              </button>
            ) : (
              <a
                className="btn-secondary"
                download="cross-repo.dot"
                href={`data:text/vnd.graphviz;charset=utf-8,${encodeURIComponent(graphToDot(graph))}`}
              >
                Export DOT
              </a>
            )}
          </div>
        </div>

        <div className="card">
          <h3>API Contracts</h3>
          {contracts.length === 0 ? (
            <p className="text-muted">
              No repo groups yet. Create a repo group to sync contracts across repositories.
            </p>
          ) : (
            <>
              <div className="stat-row">
                <span className="stat-badge success">{contractCount} synced</span>
                {conflictCount > 0 && (
                  <span className="stat-badge warning">{conflictCount} conflicts</span>
                )}
              </div>
              {contractRows.length === 0 ? (
                <p className="text-muted">
                  No shared routes across the group&apos;s repositories yet.
                </p>
              ) : (
                <ul
                  className="contract-list"
                  style={{ margin: '0.5rem 0', paddingLeft: '1.5rem', fontSize: '0.8rem' }}
                >
                  {contractRows.slice(0, 10).map((row, index) => (
                    <li key={`${row.groupName}-${String(index)}`}>
                      <code>{row.contract}</code> <span className="stat-badge">{row.status}</span>{' '}
                      <span className="text-muted">{row.groupName}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="card">
          <h3>Repository Groups</h3>
          {groups.length === 0 ? (
            <p className="text-muted">
              No repo groups yet. Create a group to relate repositories for cross-repo analysis.
            </p>
          ) : (
            <ul
              className="group-summary-list"
              style={{ margin: '0.5rem 0', paddingLeft: '1.5rem', fontSize: '0.85rem' }}
            >
              {groups.map((group) => (
                <li key={group.groupId}>
                  {group.name} <span className="stat-badge">{group.repoCount} repos</span>
                </li>
              ))}
            </ul>
          )}
          <div className="quick-actions">
            <button className="btn-primary" onClick={() => onNavigate?.('repo-groups')}>
              + Create Group
            </button>
            <button className="btn-secondary" onClick={() => onNavigate?.('repo-groups')}>
              Manage Groups
            </button>
          </div>
        </div>

        <div className="card">
          <h3>Edge Type Breakdown</h3>
          {graph === null ? (
            <p className="text-muted">No related repositories detected yet.</p>
          ) : (
            <div className="edge-type-list" style={{ fontSize: '0.85rem' }}>
              {Object.entries(graph.byType).map(([type, count]) => (
                <div key={type} className="stat-row" style={{ marginBottom: '0.25rem' }}>
                  <span>{type.replace('RELATED_', '')}</span>
                  <span className="stat-badge">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3>Search Across Repositories</h3>
          <form
            className="cross-repo-search"
            onSubmit={(event) => void runSearch(event)}
            style={{ display: 'flex', gap: '0.5rem' }}
          >
            <input
              type="search"
              className="input-field"
              value={query}
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
                onQueryChange?.(next);
              }}
              placeholder="Search symbols across repositories..."
              aria-label="Cross-repo search query"
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={searching || query.trim() === ''}
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>
          {searchFailed && <p className="error-banner">The cross-repo search did not answer.</p>}
          {!searchFailed && searchResult !== null && (
            <div className="search-results" style={{ marginTop: '0.5rem' }}>
              {searchResult.items.length === 0 ? (
                <p className="text-muted">No symbols matched &quot;{searchResult.query}&quot;.</p>
              ) : (
                <>
                  <p className="text-muted" style={{ fontSize: '0.8rem' }}>
                    {searchResult.totalResults} results in{' '}
                    {new Set(searchResult.items.map((hit) => hit.repo)).size} repositories
                  </p>
                  <ul style={{ margin: '0.25rem 0', paddingLeft: '1.5rem', fontSize: '0.8rem' }}>
                    {searchResult.items.slice(0, 10).map((hit, index) => (
                      <li key={`${hit.repo}-${String(index)}`}>
                        <span className="stat-badge">{hit.repo}</span> {hit.qualifiedName}{' '}
                        <span className="text-muted">
                          {hit.filePath}:{hit.startLine}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>

        <div className="card">
          <h3>Project Standards</h3>
          {standards === null ? (
            <p className="text-muted">Index a repository to read its standards.</p>
          ) : (
            <>
              <p className="text-muted" style={{ fontSize: '0.85rem' }}>
                {standards.total} standards · {standards.builtInCount} built-in ·{' '}
                {standards.customCount} custom
              </p>
              {standardRows.length === 0 ? (
                <p className="text-muted">No standards recorded for this project.</p>
              ) : (
                <ul
                  className="standard-list"
                  style={{ margin: '0.25rem 0', paddingLeft: '1.5rem', fontSize: '0.8rem' }}
                >
                  {standardRows.slice(0, 5).map((standard, index) => (
                    <li key={standard.standardId ?? `${standard.name}-${String(index)}`}>
                      {standard.name} <span className="stat-badge">{standard.category}</span> (
                      {standard.rules?.length ?? 0} rules)
                    </li>
                  ))}
                </ul>
              )}
              {standardRows.length > 5 && (
                <p className="text-muted" style={{ fontSize: '0.8rem' }}>
                  and {standardRows.length - 5} more
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CrossRepoDashboard;
