import React, { useCallback, useEffect, useRef, useState } from 'react';

import { searchGraph, type GraphData } from '../api/client';
import { useGraphStats } from '../hooks';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface GraphNode {
  id: string;
  label: string;
  type: 'function' | 'class' | 'module' | 'interface';
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphEdge {
  source: string;
  target: string;
  type: 'import' | 'call' | 'extends' | 'implements';
}

interface TooltipInfo {
  node: GraphNode;
  x: number;
  y: number;
  relatedEdges: GraphEdge[];
}

/* ------------------------------------------------------------------ */
/*  Colour helpers                                                     */
/* ------------------------------------------------------------------ */

const NODE_COLORS: Record<string, string> = {
  function: '#58a6ff',
  class: '#3fb950',
  module: '#a371f7',
  interface: '#d29922',
};

const EDGE_COLORS: Record<string, string> = {
  import: '#6e7681',
  call: '#58a6ff',
  extends: '#3fb950',
  implements: '#a371f7',
};

/* ------------------------------------------------------------------ */
/*  Force‑directed layout                                              */
/* ------------------------------------------------------------------ */

const CENTER_FORCE = 0.0008;
const REPULSION = 2400;
const ATTRACTION = 0.005;
const DAMPING = 0.85;
const ITERATIONS = 300;

function simulate(nodes: GraphNode[], edges: GraphEdge[], width: number, height: number) {
  const cx = width / 2;
  const cy = height / 2;

  for (let i = 0; i < ITERATIONS; i++) {
    // Repulsion between every pair of nodes
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const na = nodes[a]!;
        const nb = nodes[b]!;
        const dx = nb.x - na.x;
        const dy = nb.y - na.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = REPULSION / (dist * dist);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        na.vx -= fx;
        na.vy -= fy;
        nb.vx += fx;
        nb.vy += fy;
      }
    }

    // Attraction along edges
    for (const edge of edges) {
      const s = nodes.find((n) => n.id === edge.source);
      const t = nodes.find((n) => n.id === edge.target);
      if (!s || !t) continue;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const fx = dx * ATTRACTION;
      const fy = dy * ATTRACTION;
      s.vx += fx;
      s.vy += fy;
      t.vx -= fx;
      t.vy -= fy;
    }

    // Centering force
    for (const node of nodes) {
      node.vx += (cx - node.x) * CENTER_FORCE;
      node.vy += (cy - node.y) * CENTER_FORCE;
    }

    // Apply velocity with damping
    for (const node of nodes) {
      node.vx *= DAMPING;
      node.vy *= DAMPING;
      node.x += node.vx;
      node.y += node.vy;
    }
  }

  // Clamp to viewport
  const margin = 40;
  for (const node of nodes) {
    node.x = Math.max(margin, Math.min(width - margin, node.x));
    node.y = Math.max(margin, Math.min(height - margin, node.y));
  }
}

/* ------------------------------------------------------------------ */
/*  Data converters                                                    */
/* ------------------------------------------------------------------ */

const VALID_NODE_TYPES = new Set(['function', 'class', 'module', 'interface']);

function toGraphNodeType(raw: string): GraphNode['type'] {
  const lower = raw.toLowerCase();
  if (VALID_NODE_TYPES.has(lower)) return lower as GraphNode['type'];
  if (lower.includes('func') || lower === 'method') return 'function';
  if (lower.includes('interface') || lower === 'type') return 'interface';
  if (lower.includes('module') || lower === 'file') return 'module';
  return 'class';
}

const VALID_EDGE_TYPES = new Set(['import', 'call', 'extends', 'implements']);

function toGraphEdgeType(raw: string): GraphEdge['type'] {
  const lower = raw.toLowerCase();
  if (VALID_EDGE_TYPES.has(lower)) return lower as GraphEdge['type'];
  if (lower.includes('call') || lower.includes('invoke')) return 'call';
  if (lower.includes('extend') || lower.includes('inherit')) return 'extends';
  if (lower.includes('implement')) return 'implements';
  return 'import';
}

function convertGraphData(data: GraphData): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = (data.nodes ?? []).map((n, i) => ({
    id: n.id ?? `n-${i}`,
    label: n.label ?? n.id ?? `Node ${i}`,
    type: toGraphNodeType(n.type ?? 'class'),
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  }));

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: GraphEdge[] = (data.edges ?? [])
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      type: toGraphEdgeType(e.type ?? 'import'),
    }));

  return { nodes, edges };
}

/* ------------------------------------------------------------------ */
/*  Fallback mock data (when no API available)                         */
/* ------------------------------------------------------------------ */

function buildFallbackData(): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [
    { id: '1', label: 'App', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '2', label: 'Router', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '3', label: 'Database', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '4', label: 'Logger', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '5', label: 'UserService', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '6', label: 'AuthService', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '7', label: 'CacheManager', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '8', label: 'utils', type: 'module', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '9', label: 'config', type: 'module', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '10', label: 'IMiddleware', type: 'interface', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '11', label: 'IRepository', type: 'interface', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '12', label: 'IValidator', type: 'interface', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '13', label: 'main', type: 'function', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '14', label: 'parseArgs', type: 'function', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '15', label: 'validate', type: 'function', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '16', label: 'formatDate', type: 'function', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '17', label: 'sanitize', type: 'function', x: 0, y: 0, vx: 0, vy: 0 },
    { id: '18', label: 'UserModel', type: 'class', x: 0, y: 0, vx: 0, vy: 0 },
  ];
  const edges: GraphEdge[] = [
    { source: '1', target: '2', type: 'import' },
    { source: '1', target: '3', type: 'import' },
    { source: '2', target: '5', type: 'import' },
    { source: '2', target: '6', type: 'import' },
    { source: '5', target: '3', type: 'import' },
    { source: '5', target: '11', type: 'implements' },
    { source: '6', target: '3', type: 'import' },
    { source: '6', target: '7', type: 'import' },
    { source: '1', target: '8', type: 'import' },
    { source: '1', target: '9', type: 'import' },
    { source: '2', target: '10', type: 'implements' },
    { source: '5', target: '12', type: 'implements' },
    { source: '13', target: '1', type: 'call' },
    { source: '13', target: '14', type: 'call' },
    { source: '14', target: '9', type: 'import' },
    { source: '15', target: '17', type: 'call' },
    { source: '16', target: '8', type: 'import' },
    { source: '5', target: '18', type: 'import' },
    { source: '1', target: '13', type: 'call' },
    { source: '6', target: '4', type: 'import' },
    { source: '3', target: '4', type: 'import' },
  ];
  return { nodes, edges };
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

interface GraphExplorerProps {
  /** The repository the view is scoped to, from the address bar; `null` draws the whole graph. */
  initialProject?: string | null;
  /** Reports a scope change back to the shell, which owns the address bar. */
  onProjectChange?: (project: string | null) => void;
  /** The node the address bar names, or null for none. */
  initialNode?: string | null;
  /** Reports the inspected node — or null when the reader clears it — back to the shell. */
  onNodeSelect?: (nodeId: string | null) => void;
  /** Opens a question about an inspected node in Ask, without running a model call. */
  onAskNode?: (label: string) => void;
  /** Opens an inspected node's symbol in Search, without running a tool by itself. */
  onSearchNode?: (label: string) => void;
}

const GraphExplorer: React.FC<GraphExplorerProps> = ({
  initialProject = null,
  onProjectChange,
  initialNode = null,
  onNodeSelect,
  onAskNode,
  onSearchNode,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // **The scope is a view, not a secret**: a link carries the repository, the panel reports a change back,
  // and a new link replaces the scope it draws.
  const [projectId, setProjectId] = useState<string | null>(initialProject);
  useEffect(() => {
    setProjectId(initialProject);
  }, [initialProject]);

  // API data hooks
  const scope = projectId ?? undefined;
  const { data: stats, loading: statsLoading, error: statsError } = useGraphStats(scope);
  const [apiGraphData, setApiGraphData] = useState<GraphData | null>(null);
  const [apiLoading, setApiLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const nodes = stats?.nodes ?? 0;

  // Fetch graph data from API when stats are available — scoped to the repository when one is named.
  useEffect(() => {
    if (nodes === 0) return;
    let cancelled = false;
    setApiLoading(true);
    const options: { limit: number; projectId?: string } = { limit: 50 };
    if (scope !== undefined) options.projectId = scope;
    searchGraph('*', options)
      .then((data) => {
        if (!cancelled) {
          setApiGraphData(data);
          setApiError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setApiError(err instanceof Error ? err.message : 'Failed to load graph');
        }
      })
      .finally(() => {
        if (!cancelled) setApiLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nodes, scope]);

  // Determine data source
  const useApiData = apiGraphData && apiGraphData.nodes.length > 0;
  const converted = useApiData ? convertGraphData(apiGraphData) : buildFallbackData();

  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] }>(converted);
  const [dimensions, setDimensions] = useState({ width: 800, height: 500 });
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);
  // **The inspected node is a view, not a click side effect**: a link names it and every change reports back.
  const [selectedNode, setSelectedNode] = useState<string | null>(initialNode);
  const [unknownDismissed, setUnknownDismissed] = useState(false);
  useEffect(() => {
    setSelectedNode(initialNode);
    setUnknownDismissed(false);
  }, [initialNode]);
  const [zoom, setZoom] = useState({ x: 0, y: 0, scale: 1 });
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });

  // Run force simulation when graph or dimensions change. **Nodes start on a ring** rather than at random
  // points: the same graph draws the same picture on every load, and a small scoped graph spreads out instead of
  // stacking on the centre.
  useEffect(() => {
    const centreX = dimensions.width / 2;
    const centreY = dimensions.height / 2;
    const ring = Math.min(dimensions.width, dimensions.height) * 0.28;
    const count = Math.max(1, converted.nodes.length);
    const nodes = converted.nodes.map((n, index) => {
      const angle = (index / count) * Math.PI * 2;
      return {
        ...n,
        x: centreX + Math.cos(angle) * ring,
        y: centreY + Math.sin(angle) * ring,
        vx: 0,
        vy: 0,
      };
    });
    simulate(nodes, converted.edges, dimensions.width, dimensions.height);
    setGraph({ nodes, edges: converted.edges });
  }, [converted.nodes.length, converted.edges.length, dimensions.width, dimensions.height]);

  // Observe container size
  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setDimensions({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    if (wrapperRef.current) observer.observe(wrapperRef.current);
    return () => observer.disconnect();
  }, []);

  const handleNodeHover = useCallback(
    (node: GraphNode, e: React.MouseEvent) => {
      const related = graph.edges.filter((ed) => ed.source === node.id || ed.target === node.id);
      const rect = (e.target as SVGCircleElement).getBoundingClientRect();
      setTooltip({
        node,
        x: rect.left + rect.width / 2,
        y: rect.top - 8,
        relatedEdges: related,
      });
    },
    [graph.edges],
  );

  const handleNodeLeave = useCallback(() => setTooltip(null), []);

  // **Selecting a node inspects it instead of hiding it**: the node stays on the canvas, its neighbours light up,
  // and the shell writes the pick into the address bar so the inspection is shareable.
  const handleNodeClick = useCallback(
    (nodeId: string) => {
      const next = selectedNode === nodeId ? null : nodeId;
      setSelectedNode(next);
      if (next === null) setUnknownDismissed(true);
      onNodeSelect?.(next);
    },
    [selectedNode, onNodeSelect],
  );

  const clearSelection = useCallback(() => {
    setSelectedNode(null);
    setUnknownDismissed(true);
    onNodeSelect?.(null);
  }, [onNodeSelect]);

  // Pan & zoom handlers
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget || (e.target as Element).tagName === 'svg') {
        setIsPanning(true);
        setPanStart({ x: e.clientX - zoom.x, y: e.clientY - zoom.y });
      }
    },
    [zoom.x, zoom.y],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isPanning) return;
      setZoom((prev) => ({
        ...prev,
        x: e.clientX - panStart.x,
        y: e.clientY - panStart.y,
      }));
    },
    [isPanning, panStart],
  );

  const handleMouseUp = useCallback(() => setIsPanning(false), []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setZoom((prev) => {
      const newScale = Math.max(0.2, Math.min(5, prev.scale * delta));
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return prev;
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      return {
        scale: newScale,
        x: mx - (mx - prev.x) * (newScale / prev.scale),
        y: my - (my - prev.y) * (newScale / prev.scale),
      };
    });
  }, []);

  const resetView = useCallback(() => {
    setZoom({ x: 0, y: 0, scale: 1 });
    clearSelection();
  }, [clearSelection]);

  // **Widening back to the whole graph** clears the scope locally and tells the shell to drop the parameter.
  const clearProject = useCallback(() => {
    setProjectId(null);
    onProjectChange?.(null);
  }, [onProjectChange]);

  // Loading state
  const isLoading = statsLoading || apiLoading;

  // Error state
  const displayError = statsError ?? apiError;

  // The inspected node and its 1-hop neighbours form the spotlight; every node stays on the canvas.
  const selected = graph.nodes.find((n) => n.id === selectedNode) ?? null;
  const neighbours = new Set<string>();
  const relatedEdges = graph.edges.filter(
    (e) => selected !== null && (e.source === selected.id || e.target === selected.id),
  );
  for (const edge of relatedEdges) {
    neighbours.add(edge.source === selected?.id ? edge.target : edge.source);
  }
  const neighbourNodes = graph.nodes.filter((n) => neighbours.has(n.id));

  // A link to a node the graph does not hold is reported, never silently swapped for another node.
  const linkedNodeUnknown =
    initialNode !== null &&
    !unknownDismissed &&
    graph.nodes.length > 0 &&
    !graph.nodes.some((n) => n.id === initialNode);

  const nodeRadius = 14;

  return (
    <div className="graph-explorer">
      <div className="graph-canvas-wrapper" ref={wrapperRef}>
        <div className="graph-toolbar">
          <button className="btn" onClick={resetView}>
            Reset View
          </button>
          {projectId !== null && (
            <div className="graph-scope" role="group" aria-label="Graph scope">
              <span className="graph-scope__label">
                Scoped to <strong className="graph-scope__project">{projectId}</strong>
              </span>
              <button type="button" className="graph-scope__reset" onClick={clearProject}>
                Whole graph
              </button>
            </div>
          )}
          {useApiData && (
            <span
              className="graph-data-source"
              style={{ fontSize: '0.75rem', color: 'var(--accent)', alignSelf: 'center' }}
            >
              Live data — {stats?.nodes ?? '?'} nodes, {stats?.edges ?? '?'} edges
            </span>
          )}
          {!useApiData && !isLoading && !displayError && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', alignSelf: 'center' }}>
              Demo data — start the server to see live graph
            </span>
          )}
        </div>

        {isLoading && (
          <div className="graph-status-overlay">
            <div className="spinner" />
            <p>Loading graph data...</p>
          </div>
        )}

        {displayError && !isLoading && (
          <div className="graph-status-overlay graph-error">
            <p>⚠ Failed to load graph</p>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{displayError}</p>
            <button className="btn" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}

        {!isLoading && !displayError && (
          <svg
            ref={svgRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onWheel={handleWheel}
          >
            <g transform={`translate(${zoom.x},${zoom.y}) scale(${zoom.scale})`}>
              {/* Edges */}
              {graph.edges.map((edge, i) => {
                const s = graph.nodes.find((n) => n.id === edge.source);
                const t = graph.nodes.find((n) => n.id === edge.target);
                if (!s || !t) return null;
                const isSelected =
                  selected !== null && (edge.source === selected.id || edge.target === selected.id);
                return (
                  <g key={`edge-${i}`} className={`graph-edge ${edge.type}`}>
                    <line
                      x1={s.x}
                      y1={s.y}
                      x2={t.x}
                      y2={t.y}
                      stroke={EDGE_COLORS[edge.type]}
                      strokeOpacity={selected === null ? 0.35 : isSelected ? 0.95 : 0.12}
                      strokeWidth={isSelected ? 1.8 : 1}
                    />
                  </g>
                );
              })}

              {/* Nodes */}
              {graph.nodes.map((node) => {
                const isSelected = selected?.id === node.id;
                const isNeighbour = neighbours.has(node.id);
                return (
                  <g
                    key={node.id}
                    data-node-id={node.id}
                    className={`graph-node ${node.type}`}
                    onClick={() => handleNodeClick(node.id)}
                    onMouseEnter={(e) => handleNodeHover(node, e)}
                    onMouseLeave={handleNodeLeave}
                  >
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={isSelected ? nodeRadius + 3 : nodeRadius}
                      fill={NODE_COLORS[node.type]}
                      stroke={
                        isSelected ? '#fff' : isNeighbour ? NODE_COLORS[node.type] : 'transparent'
                      }
                      strokeWidth={2}
                      opacity={selected === null ? 1 : isSelected ? 1 : isNeighbour ? 0.9 : 0.25}
                    />
                    <text x={node.x} y={node.y + nodeRadius + 10}>
                      {node.label}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* The inspector: a shareable card that turns a node into a question or a search */}
        {(selected !== null || linkedNodeUnknown) && (
          <div className="graph-selection" role="region" aria-label="Selected node">
            {selected === null ? (
              <>
                <p className="graph-selection__unknown">
                  No node named <code>{initialNode}</code> in this graph.
                </p>
                <button type="button" className="graph-selection__clear" onClick={clearSelection}>
                  Clear selection
                </button>
              </>
            ) : (
              <>
                <div className="graph-selection__head">
                  <span className="graph-selection__eyebrow">Selected node</span>
                  <button type="button" className="graph-selection__clear" onClick={clearSelection}>
                    Clear selection
                  </button>
                </div>
                <h4 className="graph-selection__name">{selected.label}</h4>
                <div className="graph-selection__meta">
                  <span className="graph-selection__type">{selected.type}</span>
                  <span>
                    <span className="graph-selection__connections">{relatedEdges.length}</span>{' '}
                    {relatedEdges.length === 1 ? 'connection' : 'connections'}
                  </span>
                </div>
                {neighbourNodes.length > 0 && (
                  <div className="graph-selection__neighbours">
                    {neighbourNodes.map((n) => (
                      <button key={n.id} type="button" onClick={() => handleNodeClick(n.id)}>
                        {n.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="graph-selection__doors">
                  <button type="button" onClick={() => onAskNode?.(selected.label)}>
                    Ask about {selected.label}
                  </button>
                  <button type="button" onClick={() => onSearchNode?.(selected.label)}>
                    Find {selected.label} in Search
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tooltip */}
        {tooltip && (
          <div
            className="graph-tooltip"
            style={{
              left: tooltip.x,
              top: tooltip.y,
              transform: 'translate(-50%, -100%)',
            }}
          >
            <div className="tooltip-name">{tooltip.node.label}</div>
            <div className="tooltip-row">
              Type: <strong>{tooltip.node.type}</strong>
            </div>
            <div className="tooltip-row">
              Connections: <strong>{tooltip.relatedEdges.length}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="graph-legend">
        <h3>Legend</h3>
        <p style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginBottom: 10 }}>Nodes</p>
        {Object.entries(NODE_COLORS).map(([type, color]) => (
          <div className="legend-item" key={type}>
            <span className={`legend-dot ${type}`} style={{ background: color }} />
            {type}
          </div>
        ))}
        <p
          style={{
            fontSize: '0.6875rem',
            color: 'var(--text-muted)',
            marginTop: 12,
            marginBottom: 10,
          }}
        >
          Edges
        </p>
        {Object.entries(EDGE_COLORS).map(([type, color]) => (
          <div className="legend-item" key={type}>
            <span className={`legend-dot ${type}`} style={{ background: color }} />
            {type}
          </div>
        ))}
        <p
          style={{
            fontSize: '0.6875rem',
            color: 'var(--text-muted)',
            marginTop: 16,
            marginBottom: 4,
          }}
        >
          Interaction
        </p>
        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
          <div>Click node — inspect</div>
          <div>Hover node — details</div>
          <div>Scroll — zoom</div>
          <div>Drag — pan</div>
        </div>
      </div>
    </div>
  );
};

export default GraphExplorer;
