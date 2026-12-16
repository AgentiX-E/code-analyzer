// @code-analyzer/web — Architecture explorer tab
//
// **The story.** A reviewer with a cross-repository topology wants the same five-level drill-down map the CLI writes,
// without leaving the dashboard. This panel posts the topology document to the server route that wraps the shared
// explorer compiler and embeds the returned self-contained page in a sandboxed frame, so the React layer adds no
// second view model.

import React, { useCallback, useState } from 'react';

import { exploreArchitecture } from '../api/client';

import type { ArchitectureExploreSummary } from '../api/client';

/** A small three-service topology so the tab is usable before a reviewer pastes their own document. */
export const SAMPLE_TOPOLOGY = {
  edges: [
    {
      consumerRepo: 'acme/web',
      providerRepo: 'acme/api',
      kind: 'http',
      symbols: ['fetchOrder'],
      consumerFiles: ['src/client/orders.ts'],
      providerFiles: ['src/routes/orders.ts'],
    },
    {
      consumerRepo: 'acme/api',
      providerRepo: 'acme/billing',
      kind: 'http',
      symbols: ['charge'],
      consumerFiles: ['src/routes/orders.ts'],
      providerFiles: ['src/handlers/charge.ts'],
    },
    {
      consumerRepo: 'acme/billing',
      providerRepo: 'acme/api',
      kind: 'event',
      symbols: ['orderPaid'],
      consumerFiles: ['src/events/publisher.ts'],
      providerFiles: ['src/jobs/reconcile.ts'],
    },
  ],
};

const SAMPLE_TEXT = JSON.stringify(SAMPLE_TOPOLOGY, null, 2);

const ArchitecturePanel: React.FC = () => {
  const [topologyText, setTopologyText] = useState(SAMPLE_TEXT);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState<ArchitectureExploreSummary | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const compile = useCallback(async () => {
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(topologyText);
    } catch (parseError) {
      setSummary(null);
      setHtml(null);
      setError(`Topology is not valid JSON: ${(parseError as Error).message}`);
      return;
    }
    setLoading(true);
    try {
      const trimmedTitle = title.trim();
      const result = await exploreArchitecture(
        parsed,
        trimmedTitle === '' ? {} : { title: trimmedTitle },
      );
      setSummary(result.summary);
      setHtml(result.html);
    } catch (requestError) {
      setSummary(null);
      setHtml(null);
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }, [topologyText, title]);

  const loadSample = useCallback(() => {
    setTopologyText(SAMPLE_TEXT);
    setTitle('');
    setError(null);
  }, []);

  return (
    <div className="architecture-panel">
      <div className="architecture-controls">
        <h2>Architecture explorer</h2>
        <p className="text-muted">
          Paste a cross-repository topology document (&#123;&#34;edges&#34;: [&#8230;]&#125; or a
          fixture envelope). The server compiles the same five-level model used by the CLI and MCP
          tool.
        </p>
        <label htmlFor="architecture-topology">Topology JSON</label>
        <textarea
          id="architecture-topology"
          className="architecture-textarea"
          value={topologyText}
          onChange={(event) => setTopologyText(event.target.value)}
          rows={10}
          spellCheck={false}
        />
        <div className="architecture-actions">
          <label htmlFor="architecture-title">Title (optional)</label>
          <input
            id="architecture-title"
            type="text"
            value={title}
            placeholder="Workspace architecture"
            onChange={(event) => setTitle(event.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              void compile();
            }}
            disabled={loading}
          >
            {loading ? 'Compiling…' : 'Compile explorer'}
          </button>
          <button type="button" className="secondary" onClick={loadSample} disabled={loading}>
            Load sample topology
          </button>
        </div>
        {error !== null && (
          <div className="architecture-error" role="alert">
            {error}
          </div>
        )}
        {summary !== null && (
          <div className="architecture-summary" aria-label="Explorer summary">
            <span className="summary-chip">{summary.title}</span>
            <span className="summary-chip">{summary.nodes} nodes</span>
            <span className="summary-chip">{summary.relations} relations</span>
            <span className="summary-chip">{summary.scopes} scopes</span>
            <span className="summary-chip">{summary.levels} levels</span>
            <span className="summary-chip">{summary.issues} issues</span>
          </div>
        )}
      </div>
      {html !== null && (
        <iframe
          className="architecture-frame"
          title="Architecture explorer"
          srcDoc={html}
          sandbox="allow-scripts"
        />
      )}
    </div>
  );
};

export default ArchitecturePanel;
