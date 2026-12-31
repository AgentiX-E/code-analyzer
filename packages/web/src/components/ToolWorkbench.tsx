import React, { useEffect, useRef, useState } from 'react';

import { callTool, type ToolCallResponse, type ToolInfo } from '../api/client';
import { useToolList } from '../hooks';

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const MAX_HISTORY = 5;

/** Pretty-print a tool reply when it is JSON, and return it verbatim when it is not. */
export function prettyText(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Join every text or binary payload of a tool reply, or name the empty reply rather than showing nothing. */
export function replyText(result: ToolCallResponse): string {
  const parts = result.content
    .map((item) => item.text ?? item.data ?? '')
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join('\n\n') : '(no content)';
}

interface RunEntry {
  id: number;
  tool: string;
  ok: boolean;
  summary: string;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export interface ToolWorkbenchProps {
  /** The tool the shell's link names, or null for a bare tab (which selects the first visible tool). */
  initialTool?: string | null;
  /** The catalog filter a link names, or null for a bare tab. */
  initialFilter?: string | null;
  /** Called when the reader picks a tool row, so the shell can write the selected tool into the address bar. */
  onToolSelect?: (name: string) => void;
  /** Called when the reader changes the catalog filter, so the shell can write it into the address bar. */
  onFilterChange?: (filter: string) => void;
  /** The JSON argument recipe a link names, or null for a bare or default recipe. */
  initialArgs?: string | null;
  /** Called when the reader edits or resets the arguments; null means the default empty recipe. */
  onArgsChange?: (args: string | null) => void;
}

const ToolWorkbench: React.FC<ToolWorkbenchProps> = ({
  initialTool,
  initialFilter = null,
  initialArgs = null,
  onToolSelect,
  onFilterChange,
  onArgsChange,
}) => {
  const { data: tools, loading, error, byCategory, refetch } = useToolList();
  const [query, setQuery] = useState(initialFilter ?? '');
  const [selectedName, setSelectedName] = useState<string | null>(initialTool ?? null);
  const [argsText, setArgsText] = useState(initialArgs ?? '{}');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ToolCallResponse | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [history, setHistory] = useState<RunEntry[]>([]);
  const nextId = useRef(1);
  // The last tool and recipe that came from a link or was reported to the shell. Comparing against it lets a new
  // link replace the selection and textarea while the reader's own edits — including a blank recipe the shell
  // drops — are never echoed back and never snap the text to `{}` mid-edit.
  const lastLink = useRef<{ tool: string | null; args: string | null }>({
    tool: initialTool ?? null,
    args: initialArgs,
  });

  // **A link can carry a tool call recipe**: a new tool or `args` in the address bar selects the runner, fills
  // the textarea and clears the previous reply. **A linked recipe never runs a tool** — no effect calls
  // `callTool`; the reader presses Run tool.
  useEffect(() => {
    const tool = initialTool ?? null;
    const args = initialArgs;
    if (tool === lastLink.current.tool && args === lastLink.current.args) return;
    lastLink.current = { tool, args };
    setSelectedName(tool);
    setArgsText(args ?? '{}');
    setResult(null);
    setCallError(null);
  }, [initialTool, initialArgs]);

  // **A link can narrow the catalog too**: the box initialises from the filter a link names and follows a new
  // one; typing reports the text and the shell writes it back in place. **A linked filter narrows the catalog and
  // never runs a tool** — no effect calls `callTool`; the reader presses Run tool.
  useEffect(() => {
    setQuery(initialFilter ?? '');
  }, [initialFilter]);

  const needle = query.trim().toLowerCase();
  const matches = (name: string, description: string): boolean =>
    needle === '' ||
    name.toLowerCase().includes(needle) ||
    description.toLowerCase().includes(needle);
  const groups = Object.entries(byCategory)
    .map(([category, list]) => ({
      category,
      tools: list.filter((tool) => matches(tool.name, tool.description)),
    }))
    .filter((group) => group.tools.length > 0);
  const visible = tools.filter((tool) => matches(tool.name, tool.description));
  const selected = visible.find((tool) => tool.name === selectedName) ?? visible[0] ?? null;

  // **One tool, one recipe**: picking another tool starts from `{}` and its shell callback drops `args` from the
  // link, so a tool's arguments are never silently reused by a different tool.
  const selectTool = (name: string) => {
    setSelectedName(name);
    setArgsText('{}');
    setResult(null);
    setCallError(null);
    onToolSelect?.(name);
  };

  const editArgs = (next: string) => {
    setArgsText(next);
    const reported = next.trim() === '' ? null : next;
    lastLink.current = { ...lastLink.current, args: reported };
    onArgsChange?.(reported);
  };

  const resetArgs = () => {
    setArgsText('{}');
    lastLink.current = { ...lastLink.current, args: null };
    onArgsChange?.(null);
  };

  const record = (entry: Omit<RunEntry, 'id'>) => {
    const id = nextId.current;
    nextId.current += 1;
    setHistory((previous) => [{ id, ...entry }, ...previous].slice(0, MAX_HISTORY));
  };

  const run = async (tool: ToolInfo) => {
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(argsText);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setCallError('Arguments must be a JSON object');
        setResult(null);
        return;
      }
      args = parsed as Record<string, unknown>;
    } catch (jsonError) {
      setCallError(`Invalid JSON arguments: ${String(jsonError)}`);
      setResult(null);
      return;
    }
    setRunning(true);
    setCallError(null);
    try {
      const response = await callTool(tool.name, args);
      setResult(response);
      const summary = response.success
        ? `${String(response.content.length)} item(s)`
        : 'tool reported a failure';
      record({ tool: tool.name, ok: response.success, summary });
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Tool call failed';
      setCallError(message);
      setResult(null);
      record({ tool: tool.name, ok: false, summary: message });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="tool-workbench">
      <header className="tool-workbench__header">
        <div>
          <h2>Tool Workbench</h2>
          <p>
            Every MCP tool the server exposes, runnable from the browser with its own JSON arguments
            and its reply in place.
          </p>
        </div>
        <input
          className="tool-workbench__search"
          type="search"
          aria-label="Search tools"
          placeholder="Filter tools by name or description"
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            onFilterChange?.(next);
          }}
        />
      </header>

      {loading && <div className="tool-workbench__status">Loading tools…</div>}

      {!loading && error !== null && (
        <div className="tool-workbench__status tool-workbench__status--error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-secondary" onClick={refetch}>
            Retry
          </button>
        </div>
      )}

      {!loading && error === null && tools.length === 0 && (
        <div className="tool-workbench__status">No tools available</div>
      )}

      {!loading && error === null && tools.length > 0 && (
        <div className="tool-workbench__grid">
          <aside className="tool-workbench__catalog" aria-label="Tool catalog">
            {groups.length === 0 ? (
              <p className="tool-workbench__empty">No tools match “{query}”</p>
            ) : (
              groups.map((group) => (
                <section key={group.category} className="tool-workbench__group">
                  <h3>{group.category}</h3>
                  {group.tools.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      className={`tool-workbench__tool${
                        selected?.name === tool.name ? ' tool-workbench__tool--active' : ''
                      }`}
                      onClick={() => selectTool(tool.name)}
                    >
                      <span className="tool-workbench__tool-name">{tool.name}</span>
                      <span className="tool-workbench__tool-desc">{tool.description}</span>
                    </button>
                  ))}
                </section>
              ))
            )}
          </aside>

          <section className="tool-workbench__runner" aria-label="Tool runner">
            {selected === null ? (
              <p className="tool-workbench__empty">
                No tool matches the filter. Clear the search to choose one.
              </p>
            ) : (
              <>
                <h3>{selected.name}</h3>
                <p className="tool-workbench__desc">{selected.description}</p>
                <p className="tool-workbench__meta">category: {selected.category}</p>
                {argsText.trim() !== '' && argsText.trim() !== '{}' && (
                  <p className="tool-workbench__recipe">
                    Recipe is in the address bar — sharing this link opens the tool and its
                    arguments without running it.
                  </p>
                )}

                <label className="tool-workbench__label" htmlFor="tool-workbench-args">
                  Arguments (JSON object)
                </label>
                <textarea
                  id="tool-workbench-args"
                  className="tool-workbench__args"
                  aria-label="Tool arguments (JSON)"
                  rows={6}
                  spellCheck={false}
                  value={argsText}
                  onChange={(event) => editArgs(event.target.value)}
                />
                <div className="tool-workbench__actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={running}
                    onClick={() => {
                      void run(selected);
                    }}
                  >
                    {running ? 'Running…' : 'Run tool'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={resetArgs}>
                    Reset arguments
                  </button>
                </div>

                {callError !== null && (
                  <div className="tool-workbench__error" role="alert">
                    {callError}
                  </div>
                )}

                {result !== null && (
                  <div className="tool-workbench__result">
                    <div className="tool-workbench__result-head">
                      <span
                        className={`tool-workbench__badge${
                          result.success
                            ? ' tool-workbench__badge--ok'
                            : ' tool-workbench__badge--fail'
                        }`}
                      >
                        {result.success ? 'success' : 'failure'}
                      </span>
                      <code>{result.tool}</code>
                    </div>
                    <pre data-testid="tool-result">{prettyText(replyText(result))}</pre>
                  </div>
                )}

                {history.length > 0 && (
                  <ol className="tool-workbench__history" aria-label="Run history">
                    {history.map((entry) => (
                      <li key={entry.id} className={entry.ok ? 'is-ok' : 'is-fail'}>
                        <span aria-hidden="true">{entry.ok ? '✓' : '✗'}</span>
                        <code>{entry.tool}</code>
                        <span>{entry.summary}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default ToolWorkbench;
