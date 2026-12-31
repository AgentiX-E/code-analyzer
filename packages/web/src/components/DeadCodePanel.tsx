import React, { useEffect, useState } from 'react';

import {
  getDeadCodeScorecard,
  type DeadCodeRecordReason,
  type DeadCodeScorecard,
  type DeadCodeScorecardRow,
} from '../api/benchmarks';
import { callTool } from '../api/client';
import { toolErrorText, toolReplyText } from '../api/tool-reply';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

/** One symbol in the dead-code report, with the reason it is or is not reachable. */
export interface DeadSymbol {
  name: string;
  filePath: string;
  line: number;
  label: string | null;
  because: string;
}

/** The `find_dead_code` text report, parsed into the counts, sections and reasons a reader sees. */
export interface DeadCodeReport {
  /** False when the graph holds no use edges at all, so the question cannot be answered yet. */
  reachable: boolean;
  unreachableCount: number;
  unreachable: DeadSymbol[];
  truncatedUnreachable: number;
  published: DeadSymbol[];
  truncatedPublished: number;
  asked: {
    considered: number;
    callEdges: number;
    roots: number;
    byExecution: number;
    byPublication: number;
  } | null;
  ignored: number;
}

/* ------------------------------------------------------------------ */
/*  Parsing                                                            */
/* ------------------------------------------------------------------ */

const HEADER = /^\*\*(\d+) symbols? unreachable\*\*/u;
const ASKED =
  /^Asked of (\d+) symbols over (\d+) call edges; (\d+) roots reach (\d+) by execution and (\d+) by publication\.$/u;
const IGNORED = /^(\d+) symbols? ignored by name/u;
const ITEM = /^- `([^`]+)` — (.+):(\d+)(?: \((.+)\))?$/u;
const NO_EDGES = 'No use edges in this graph';

/**
 * Parse the text report `find_dead_code` returns into counts and sections.
 *
 * The report is written for a reader: a bold count line, one "Asked of ..." line, then an `### Unreachable`
 * section of `- \`name\` — path:line (Label)` items with an indented reason, an optional `### Not called here, but
 * published` section of the same items without a label, and `- … and N more` lines when a list was truncated.
 */
export function parseDeadCodeReport(text: string): DeadCodeReport {
  const report: DeadCodeReport = {
    reachable: true,
    unreachableCount: 0,
    unreachable: [],
    truncatedUnreachable: 0,
    published: [],
    truncatedPublished: 0,
    asked: null,
    ignored: 0,
  };
  if (text.startsWith(NO_EDGES)) {
    report.reachable = false;
    return report;
  }
  const lines = text.split('\n');
  let section: 'unreachable' | 'published' | null = null;
  let last: DeadSymbol | null = null;
  let sawHeader = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const head = HEADER.exec(line);
    if (head !== null) {
      report.unreachableCount = Number(head[1]);
      sawHeader = true;
      section = null;
      last = null;
      continue;
    }
    const asked = ASKED.exec(line);
    if (asked !== null) {
      report.asked = {
        considered: Number(asked[1]),
        callEdges: Number(asked[2]),
        roots: Number(asked[3]),
        byExecution: Number(asked[4]),
        byPublication: Number(asked[5]),
      };
      continue;
    }
    const ignored = IGNORED.exec(line);
    if (ignored !== null) {
      report.ignored = Number(ignored[1]);
      continue;
    }
    if (line === '### Unreachable') {
      section = 'unreachable';
      last = null;
      continue;
    }
    if (line === '### Not called here, but published') {
      section = 'published';
      last = null;
      continue;
    }
    if (section === null) continue;
    if (line.startsWith('- … and ')) {
      const more = Number(line.replace('- … and ', '').replace(/ more$/u, '')) || 0;
      if (section === 'unreachable') report.truncatedUnreachable = more;
      else report.truncatedPublished = more;
      continue;
    }
    if (line.startsWith('- `')) {
      const item = ITEM.exec(line);
      if (item === null) continue;
      const symbol: DeadSymbol = {
        name: String(item[1]),
        filePath: String(item[2]),
        line: Number(item[3]),
        label: item[4] ?? null,
        because: '',
      };
      if (section === 'unreachable') report.unreachable.push(symbol);
      else report.published.push(symbol);
      last = symbol;
      continue;
    }
    if (last !== null && line.startsWith('  ')) {
      last.because = line.trim();
      continue;
    }
    if (line.trim().length === 0) last = null;
  }
  if (!sawHeader) throw new Error('the reply is not the find_dead_code report');
  return report;
}

/* ------------------------------------------------------------------ */
/*  Published record — pure helpers                                    */
/* ------------------------------------------------------------------ */

/** A rate in 0..1 as a percentage with one decimal; a null rate (no positive to measure against) is a dash. */
export function formatRate(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

/** The rows a language filter keeps; `'all'` keeps every corpus in record order. */
export function filterScorecardRows(
  rows: readonly DeadCodeScorecardRow[],
  language: string,
): DeadCodeScorecardRow[] {
  return language === 'all' ? [...rows] : rows.filter((row) => row.language === language);
}

/** The assertion load as one sentence, or null when the record carries none. */
export function formatAssertionLoad(scorecard: DeadCodeScorecard): string | null {
  if (scorecard.assertionLoad === null) return null;
  const { ours, competitor, ratio } = scorecard.assertionLoad;
  return `${String(ours)} claims against ${String(competitor)} (${(ratio * 100).toFixed(1)} %)`;
}

/** Why the record carries no rows, in the reader's words. */
export function unavailableRecordText(reason: DeadCodeRecordReason): string {
  if (reason === 'not-configured') return 'No dead-code record is configured for this server.';
  if (reason === 'unreadable') return 'The configured dead-code record could not be read.';
  return 'The configured dead-code record is not a dead-code record.';
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export interface DeadCodePanelProps {
  /** The language filter a shared link carries; `null` or absent means every language. */
  initialLanguage?: string | null;
  /** Called when the reader picks a language, so the shell can rewrite the address bar in place. */
  onLanguageChange?: (language: string) => void;
}

const DeadCodePanel: React.FC<DeadCodePanelProps> = ({
  initialLanguage = null,
  onLanguageChange,
}) => {
  const [projectId, setProjectId] = useState('');
  const [includePublished, setIncludePublished] = useState(true);
  const [includeTests, setIncludeTests] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DeadCodeReport | null>(null);
  const [scorecard, setScorecard] = useState<DeadCodeScorecard | null>(null);
  const [scorecardError, setScorecardError] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>(initialLanguage ?? 'all');

  // **The address bar is the source of truth for a linked view.** A deep link or Back/Forward arrives as a new
  // prop; the panel redraws the filter the link names rather than keeping the one the reader left behind.
  useEffect(() => {
    setLanguage(initialLanguage ?? 'all');
  }, [initialLanguage]);

  useEffect(() => {
    let live = true;
    getDeadCodeScorecard().then(
      (next) => {
        if (live) setScorecard(next);
      },
      (recordError: unknown) => {
        if (live) {
          setScorecardError(
            recordError instanceof Error ? recordError.message : 'The record could not be read',
          );
        }
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const scan = async () => {
    setRunning(true);
    setError(null);
    setReport(null);
    try {
      const response = await callTool('find_dead_code', {
        projectId: projectId.trim(),
        includePublished,
        includeTests,
      });
      if (!response.success) {
        setError(toolErrorText(response));
        return;
      }
      setReport(parseDeadCodeReport(toolReplyText(response)));
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'The scan failed');
    } finally {
      setRunning(false);
    }
  };

  const publishedCount = report === null ? 0 : report.published.length + report.truncatedPublished;

  return (
    <div className="dead-code-panel">
      <header className="dead-code-panel__header">
        <div>
          <h2>Dead code</h2>
          <p>
            Ask which symbols can never run — no path from an entry point, a test, a route, a
            decorator registration or a published name — and which are public but never called from
            inside this repository.
          </p>
        </div>
      </header>

      <div className="dead-code-panel__form">
        <input
          className="dead-code-panel__project"
          aria-label="Project ID"
          placeholder="Indexed project id"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        />
        <label className="dead-code-panel__toggle">
          <input
            type="checkbox"
            checked={includePublished}
            onChange={(event) => setIncludePublished(event.target.checked)}
          />
          Include published API
        </label>
        <label className="dead-code-panel__toggle">
          <input
            type="checkbox"
            checked={includeTests}
            onChange={(event) => setIncludeTests(event.target.checked)}
          />
          Count tests as roots
        </label>
        <button
          type="button"
          className="btn-primary"
          disabled={running || projectId.trim().length === 0}
          onClick={() => {
            void scan();
          }}
        >
          {running ? 'Scanning…' : 'Scan'}
        </button>
      </div>

      {error !== null && (
        <div className="dead-code-panel__error" role="alert">
          {error}
        </div>
      )}

      {report !== null && !report.reachable && (
        <div className="dead-code-panel__empty" role="status">
          This graph has no use edges yet — re-index the project and scan again.
        </div>
      )}

      {report !== null && report.reachable && (
        <section className="dead-code-panel__report" aria-label="Dead code report">
          <div className="dead-code-panel__badges">
            <span className="dead-code-panel__badge">
              {String(report.unreachableCount)} unreachable
            </span>
            <span className="dead-code-panel__badge">
              {String(publishedCount)} published but not called here
            </span>
            {report.asked !== null && (
              <span className="dead-code-panel__asked">
                asked of {String(report.asked.considered)} symbols over{' '}
                {String(report.asked.callEdges)} call edges
              </span>
            )}
            {report.ignored > 0 && (
              <span className="dead-code-panel__ignored">
                {String(report.ignored)} ignored by name
              </span>
            )}
          </div>

          {report.asked !== null && (
            <p className="dead-code-panel__roots">
              {String(report.asked.roots)} roots reach {String(report.asked.byExecution)} by
              execution and {String(report.asked.byPublication)} by publication.
            </p>
          )}

          <div className="dead-code-panel__group">
            <h3>Unreachable ({String(report.unreachableCount)})</h3>
            {report.unreachable.length === 0 ? (
              <p className="dead-code-panel__none">No unreachable symbols found.</p>
            ) : (
              <ul className="dead-code-panel__symbols">
                {report.unreachable.map((symbol) => (
                  <li key={`${symbol.filePath}:${String(symbol.line)}:${symbol.name}`}>
                    <code>{symbol.name}</code>
                    <span className="dead-code-panel__where">
                      {symbol.filePath}:{String(symbol.line)}
                    </span>
                    {symbol.label !== null && (
                      <span className="dead-code-panel__label">{symbol.label}</span>
                    )}
                    {symbol.because.length > 0 && (
                      <p className="dead-code-panel__because">{symbol.because}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {report.truncatedUnreachable > 0 && (
              <p className="dead-code-panel__more">
                … and {String(report.truncatedUnreachable)} more not listed
              </p>
            )}
          </div>

          {includePublished && (report.published.length > 0 || report.truncatedPublished > 0) && (
            <div className="dead-code-panel__group">
              <h3>Not called here, but published ({String(publishedCount)})</h3>
              <p className="dead-code-panel__note">
                These are the API of this repository: nothing inside it calls them and something
                outside it may.
              </p>
              <ul className="dead-code-panel__symbols">
                {report.published.map((symbol) => (
                  <li key={`${symbol.filePath}:${String(symbol.line)}:${symbol.name}`}>
                    <code>{symbol.name}</code>
                    <span className="dead-code-panel__where">
                      {symbol.filePath}:{String(symbol.line)}
                    </span>
                    {symbol.because.length > 0 && (
                      <p className="dead-code-panel__because">{symbol.because}</p>
                    )}
                  </li>
                ))}
              </ul>
              {report.truncatedPublished > 0 && (
                <p className="dead-code-panel__more">
                  … and {String(report.truncatedPublished)} more not listed
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <section className="dead-code-panel__scorecard" aria-label="Published dead-code record">
        <h3>Published dead-code record</h3>
        <p className="dead-code-panel__scorecard-note">
          Read from the record this server is configured with — the live scan neither reads it nor
          changes with it.
        </p>
        {scorecardError !== null && (
          <div className="dead-code-panel__error" role="alert">
            {scorecardError}
          </div>
        )}
        {scorecard === null && scorecardError === null && (
          <p className="dead-code-panel__scorecard-state" aria-live="polite">
            Reading the record…
          </p>
        )}
        {scorecard !== null && !scorecard.available && (
          <p className="dead-code-panel__scorecard-state" aria-live="polite">
            {unavailableRecordText(scorecard.reason)}
          </p>
        )}
        {scorecard !== null && scorecard.available && (
          <>
            <div className="dead-code-panel__badges">
              <span className="dead-code-panel__badge">
                {String(scorecard.rows.length)} corpora
              </span>
              <span className="dead-code-panel__badge">
                {String(scorecard.languages.length)} languages
              </span>
              {scorecard.measuredAt !== null && (
                <span className="dead-code-panel__asked">
                  measured {scorecard.measuredAt.slice(0, 10)}
                </span>
              )}
              {formatAssertionLoad(scorecard) !== null && (
                <span className="dead-code-panel__asked">{formatAssertionLoad(scorecard)}</span>
              )}
            </div>
            <div
              className="dead-code-panel__languages"
              role="group"
              aria-label="Filter the record by language"
            >
              {['all', ...scorecard.languages].map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={language === name}
                  className={
                    language === name
                      ? 'dead-code-panel__language dead-code-panel__language--active'
                      : 'dead-code-panel__language'
                  }
                  onClick={() => {
                    setLanguage(name);
                    onLanguageChange?.(name);
                  }}
                >
                  {name === 'all' ? 'All languages' : name}
                </button>
              ))}
            </div>
            <table className="dead-code-panel__scorecard-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Language</th>
                  <th>Ours</th>
                  <th>Reference</th>
                  <th>Published API kept alive</th>
                  <th>Precision (ours / ref)</th>
                  <th>Recall (ours / ref)</th>
                </tr>
              </thead>
              <tbody>
                {filterScorecardRows(scorecard.rows, language).map((row) => (
                  <tr key={row.repo}>
                    <td>{row.repo}</td>
                    <td>{row.language}</td>
                    <td>{String(row.findings)}</td>
                    <td>
                      {row.competitor.length > 0
                        ? `${row.competitor} (${String(row.competitorFindings)})`
                        : '—'}
                    </td>
                    <td>{String(row.published)}</td>
                    <td>
                      {formatRate(row.precision)} / {formatRate(row.competitorPrecision)}
                    </td>
                    <td>
                      {formatRate(row.recall)} / {formatRate(row.competitorRecall)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
};

export default DeadCodePanel;
