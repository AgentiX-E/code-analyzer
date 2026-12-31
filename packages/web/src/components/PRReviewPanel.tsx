import React, { useCallback, useEffect, useState } from 'react';

import { listProjects } from '../api/client';
import { fetchPrReview, type PrReviewReport } from '../api/pr-review';
import { describeError } from '../api/tool-call';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const RISK_COLORS: Record<string, string> = {
  critical: 'var(--accent-red, #f85149)',
  high: 'var(--accent-orange, #d29922)',
  medium: 'var(--accent-yellow, #e3b341)',
  low: 'var(--accent-green, #3fb950)',
  info: 'var(--accent-cyan, #58a6ff)',
};

const RECOMMENDATION_COLORS: Record<string, string> = {
  approve: 'var(--accent-green, #3fb950)',
  'approve-with-caution': 'var(--accent-orange, #d29922)',
  caution: 'var(--accent-orange, #d29922)',
  'request-changes': 'var(--accent-red, #f85149)',
  reject: 'var(--accent-red, #f85149)',
  block: 'var(--accent-red, #f85149)',
};

const SEVERITIES = ['all', 'critical', 'high', 'medium', 'low'] as const;

/** A severity as a link names it: a known chip, lower-cased, or `all` for anything else. */
export function toSeverityFilter(value: string | null | undefined): string {
  const lowered = (value ?? '').trim().toLowerCase();
  return (SEVERITIES as readonly string[]).includes(lowered) ? lowered : 'all';
}

export interface PRReviewPanelProps {
  /** The severity a link or the shell names; null means every finding. */
  readonly initialSeverity?: string | null;
  /** Reported when a chip is clicked, so the shell can write the severity into the address bar. */
  readonly onSeverityChange?: (severity: string) => void;
}

// ---------------------------------------------------------------------------
// PRReviewPanel Component
// ---------------------------------------------------------------------------

/**
 * **The panel asks the server what it knows.** It lists indexed projects, reviews the first one (or the one the
 * reader picks) with the graph-backed `review_pr` tool, and shows the findings the tool returned. A project with
 * no indexed graph, a refused call and an unanswered review each get their own stated state. The severity chips
 * narrow the findings and report the pick to the shell, so a filtered view is a link and a link opens filtered.
 */
const PRReviewPanel: React.FC<PRReviewPanelProps> = ({
  initialSeverity = null,
  onSeverityChange,
}) => {
  const [projects, setProjects] = useState<string[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [report, setReport] = useState<PrReviewReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>(() =>
    toSeverityFilter(initialSeverity),
  );

  // A new link (Back, Forward, a hand-edited hash) replaces the chip that is pressed.
  useEffect(() => {
    setSeverityFilter(toSeverityFilter(initialSeverity));
  }, [initialSeverity]);

  const load = useCallback(async (requested?: string): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const listed = await listProjects();
      const ids = listed.map((project) => project.id).filter((id) => !id.startsWith('cross-repo:'));
      setProjects(ids);
      const focus =
        requested !== undefined && ids.includes(requested) ? requested : (ids[0] ?? null);
      setProjectId(focus);
      if (focus === null) {
        setReport(null);
        return;
      }
      const next = await fetchPrReview(focus);
      if (next === null) {
        setReport(null);
        setError('The review did not answer.');
        return;
      }
      setReport(next);
      setSelectedFinding(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="pr-review-panel">
        <div className="loading">Loading PR review data...</div>
      </div>
    );
  }

  if (error !== null) {
    return (
      <div className="pr-review-panel">
        <div className="error-banner">{error}</div>
        <div className="quick-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void load(projectId ?? undefined)}
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (report === null || projectId === null) {
    return (
      <div className="pr-review-panel">
        <div className="empty-state">
          <h3>PR Review</h3>
          <p className="text-muted">
            No indexed project to review yet. Index a repository from the Dashboard and this tab
            reviews its graph for risky symbols and merge guidance.
          </p>
        </div>
      </div>
    );
  }

  const filteredFindings =
    severityFilter === 'all'
      ? report.findings
      : report.findings.filter((finding) => finding.severity === severityFilter);
  const summary = report.summary;

  return (
    <div className="pr-review-panel">
      <div className="pr-review-header">
        <div>
          <h2>{report.projectId}</h2>
          <div className="pr-meta">
            <span className="repo-badge">PR #{report.prNumber}</span>
            <span
              className="risk-badge"
              style={{ color: RECOMMENDATION_COLORS[summary.mergeRecommendation] ?? 'inherit' }}
            >
              {summary.mergeRecommendation.toUpperCase()}
            </span>
            <span className="risk-badge">{summary.riskLevel.toUpperCase()} Risk</span>
            <span className="risk-badge">Score {summary.overallScore}</span>
          </div>
        </div>
        <div className="pr-actions">
          <label className="project-picker">
            Project
            <select
              className="input-select"
              aria-label="Project to review"
              value={projectId}
              onChange={(event) => void load(event.target.value)}
            >
              {projects.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-secondary" onClick={() => void load(projectId)}>
            Refresh
          </button>
        </div>
      </div>

      <div className="pr-review-summary">
        <div className="summary-stats">
          <div className={`summary-stat ${summary.criticalFindings > 0 ? 'danger' : ''}`}>
            <span className="count">{summary.criticalFindings}</span>
            <span className="label">Critical</span>
          </div>
          <div className={`summary-stat ${summary.highFindings > 0 ? 'warning' : ''}`}>
            <span className="count">{summary.highFindings}</span>
            <span className="label">High</span>
          </div>
          <div className="summary-stat">
            <span className="count">{summary.mediumFindings}</span>
            <span className="label">Medium</span>
          </div>
          <div className="summary-stat">
            <span className="count">{summary.lowFindings}</span>
            <span className="label">Low</span>
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-header">
          <h3>Findings ({summary.totalFindings})</h3>
          <div className="filter-bar">
            {SEVERITIES.map((severity) => (
              <button
                key={severity}
                type="button"
                className={`filter-chip ${severityFilter === severity ? 'active' : ''}`}
                onClick={() => {
                  setSeverityFilter(severity);
                  onSeverityChange?.(severity);
                }}
              >
                {severity === 'all' ? 'All' : severity.charAt(0).toUpperCase() + severity.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {filteredFindings.length === 0 ? (
          <p className="text-muted">
            {report.findings.length === 0
              ? 'No graph-backed findings for this project.'
              : 'No findings match this filter.'}
          </p>
        ) : (
          <div className="issues-list">
            {filteredFindings.map((finding, index) => {
              const key = `${finding.title}-${String(index)}`;
              const open = selectedFinding === key;
              return (
                <div
                  key={key}
                  className={`issue-card ${open ? 'expanded' : ''}`}
                  onClick={() => setSelectedFinding(open ? null : key)}
                >
                  <div className="issue-header">
                    <span
                      className="severity-dot"
                      style={{
                        backgroundColor: RISK_COLORS[finding.severity] ?? RISK_COLORS['info'],
                      }}
                    />
                    <span className="issue-title">{finding.title}</span>
                    <span className="issue-location">{finding.filePath}</span>
                  </div>
                  <p className="issue-message">{finding.description}</p>
                  {open && (
                    <div className="issue-details">
                      {finding.category !== '' && (
                        <span className="issue-category">Category: {finding.category}</span>
                      )}
                      <div className="issue-suggestion">
                        <strong>Location:</strong> {finding.filePath}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {report.recommendations.length > 0 && (
        <div className="section">
          <h3>Actionable Recommendations</h3>
          <ul className="rec-list">
            {report.recommendations.map((rec, index) => (
              <li key={`${rec}-${String(index)}`} className="rec-item">
                {rec}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="section">
        <p className="text-muted">Review method: {report.reviewMethod}</p>
      </div>
    </div>
  );
};

export default PRReviewPanel;
