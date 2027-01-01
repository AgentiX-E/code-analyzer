import React, { useEffect, useRef, useState } from 'react';

import { callTool, listProjects } from '../api/client';
import { toolErrorText, toolReplyText } from '../api/tool-reply';
import { SAMPLE_QUESTIONS } from '../sample-questions';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

/** One cited declaration: where a claim in the answer came from. */
export interface AskCitation {
  id: number;
  filePath: string;
  startLine: number | null;
  name: string;
}

/** One evidence block the retriever put in front of the model. */
export interface AskBlock {
  id: number;
  name: string;
  qualifiedName: string;
  label: string;
  filePath: string;
  startLine: number | null;
  origin: string;
  reachedBy: string | null;
}

/** The `ask_codebase` reply a reader can act on: prose, citations, grounding and the ranking behind it. */
export interface AskAnswer {
  question: string;
  answer: string;
  abstained: string | null;
  citations: AskCitation[];
  files: string[];
  scope: { projectId: string; because: string } | null;
  grounding: { unknownIds: number[]; uncited: number[]; allCitationsResolve: boolean };
  context: AskBlock[];
  notes: string[];
  rankedPool: Array<{ filePath: string; score: number }>;
}

interface AskEntry {
  id: number;
  question: string;
  ok: boolean;
  summary: string;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const MAX_HISTORY = 5;
const MAX_RANKED = 6;

// The sample questions live beside the shell's catalogue so the palette and the panel read one list.
export { SAMPLE_QUESTIONS } from '../sample-questions';

/** Join every text payload of a tool reply, or name the empty reply rather than showing nothing. */
export const askReplyText = toolReplyText;

/** Parse and shape-check the tool's text payload into the answer a reader sees. */
export function parseAskAnswer(text: string): AskAnswer {
  const parsed: unknown = JSON.parse(text);
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof (parsed as { answer?: unknown }).answer !== 'string'
  ) {
    throw new Error('the reply is not the ask_codebase answer shape');
  }
  return parsed as AskAnswer;
}

/** Turn a failed tool reply into the sentence the tool wrote. */
export const askErrorText = toolErrorText;

/** The question, its two switches and the repository it is pinned to, as the address bar carries them. */
export interface AskViewParams {
  question: string;
  workspace: boolean;
  evidenceOnly: boolean;
  project: string | null;
}

/** Read the `scope` a link carries: only the exact value `workspace` turns the switch on. */
export function toAskWorkspace(value: string | null | undefined): boolean {
  return value === 'workspace';
}

/** Read the `evidence` a link carries: only the exact value `1` turns the switch on. */
export function toAskEvidenceOnly(value: string | null | undefined): boolean {
  return value === '1';
}

/** Read the `project` a link carries: the repository the question is pinned to, or null for the whole workspace. */
export function toAskProject(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

const percentOf = (score: number, max: number): number =>
  max > 0 ? Math.round((score / max) * 100) : 0;

/** A short history label for the same reasons, so the history row reads as a sentence too. */
export function abstainSummary(reason: string): string {
  if (reason === 'no-provider') return 'evidence only: no answer model';
  if (reason === 'no-blocks-retrieved') return 'abstained: nothing matched';
  return `abstained: ${reason}`;
}

/** Say why no prose came back in words a reader can act on, rather than the tool's own status token. */
export function abstainNote(reason: string): string {
  if (reason === 'no-provider')
    return 'No answer model is configured on this server — the evidence below is what retrieval returned.';
  if (reason === 'no-blocks-retrieved') return 'Nothing in the indexed code matched this question.';
  return reason;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export interface AskPanelProps {
  /** A question the shell handed to the panel (from the command palette); written into the composer once. */
  initialQuestion?: string | null;
  /** The `scope=workspace` switch a link carries: search every indexed repository. */
  initialWorkspace?: boolean;
  /** The `evidence=1` switch a link carries: retrieve evidence without asking for prose. */
  initialEvidenceOnly?: boolean;
  /** The `project=<id>` a link carries: the repository the question is pinned to, or null. */
  initialProject?: string | null;
  /** Called once the initial question has been written, so the shell can clear it. */
  onInitialQuestionUsed?: () => void;
  /** Reports the question, a switch or the pinned repository as it changes, so the shell can write the view. */
  onParamsChange?: (params: AskViewParams) => void;
  /** Opens a cited symbol on the Search surface. */
  onOpenCitation?: (name: string) => void;
  /** Opens the repository an answer was scoped to on the Graph surface. */
  onOpenProject?: (projectId: string) => void;
}

const AskPanel: React.FC<AskPanelProps> = ({
  initialQuestion,
  initialWorkspace = false,
  initialEvidenceOnly = false,
  initialProject = null,
  onInitialQuestionUsed,
  onParamsChange,
  onOpenCitation,
  onOpenProject,
}) => {
  const [question, setQuestion] = useState('');
  const [evidenceOnly, setEvidenceOnly] = useState(initialEvidenceOnly);
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [project, setProject] = useState<string | null>(initialProject);
  const [repositories, setRepositories] = useState<string[]>([]);
  const [repositoriesReadable, setRepositoriesReadable] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [history, setHistory] = useState<AskEntry[]>([]);
  const nextId = useRef(1);

  // **The repository list is the picker's options, not a question**: `list_projects` is a catalog read on mount, the
  // same read the PR Review panel does, and a server that cannot list its repositories leaves the picker with the
  // whole-workspace option rather than failing the question.
  useEffect(() => {
    void listProjects()
      .then((listed) => {
        // **An empty list is the initial state**, so the panel only re-renders when the server named a repository.
        if (listed.length > 0) setRepositories(listed.map((item) => item.id));
      })
      .catch(() => {
        setRepositoriesReadable(false);
      });
  }, []);

  useEffect(() => {
    if (initialQuestion === null || initialQuestion === undefined) return;
    setQuestion(initialQuestion);
    onInitialQuestionUsed?.();
  }, [initialQuestion, onInitialQuestionUsed]);

  // **A link is the view, the same way it is on Search.** A second link lands here as new props and the two
  // switches and the pinned repository follow it, so the panel always draws what the address bar says.
  useEffect(() => {
    setWorkspace(initialWorkspace);
  }, [initialWorkspace]);
  useEffect(() => {
    setEvidenceOnly(initialEvidenceOnly);
  }, [initialEvidenceOnly]);
  useEffect(() => {
    setProject(initialProject);
  }, [initialProject]);

  /** Write the question, a switch or the pinned repository to the address bar through the shell. */
  const report = (next: Partial<AskViewParams>): void => {
    onParamsChange?.({ question, workspace, evidenceOnly, project, ...next });
  };

  // **A pinned repository is narrower than the workspace**, so pinning one turns the workspace switch off with it:
  // the panel never writes the two keys as a contradiction. Unpinning leaves the switch as the reader left it.
  const chooseRepository = (next: string | null): void => {
    const nextWorkspace = next === null ? workspace : false;
    setProject(next);
    if (nextWorkspace !== workspace) setWorkspace(nextWorkspace);
    report({ project: next, workspace: nextWorkspace });
  };

  const pickQuestion = (next: string): void => {
    setQuestion(next);
    report({ question: next });
  };

  const record = (entry: Omit<AskEntry, 'id'>) => {
    const id = nextId.current;
    nextId.current += 1;
    setHistory((previous) => [{ id, ...entry }, ...previous].slice(0, MAX_HISTORY));
  };

  const ask = async () => {
    const asked = question.trim();
    const args: Record<string, unknown> = { question: asked };
    if (project !== null) args['projectId'] = project;
    if (evidenceOnly) args['generate'] = false;
    if (workspace) args['scope'] = 'workspace';
    setRunning(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await callTool('ask_codebase', args);
      if (!response.success) {
        const message = askErrorText(response);
        setError(message);
        record({ question: asked, ok: false, summary: message });
        return;
      }
      const parsed = parseAskAnswer(askReplyText(response));
      setAnswer(parsed);
      const summary =
        parsed.abstained !== null
          ? abstainSummary(parsed.abstained)
          : `${String(parsed.citations.length)} citation(s) over ${String(parsed.files.length)} file(s)`;
      record({ question: asked, ok: true, summary });
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'The question failed';
      setError(message);
      record({ question: asked, ok: false, summary: message });
    } finally {
      setRunning(false);
    }
  };

  const maxScore =
    answer === null ? 0 : Math.max(...answer.rankedPool.map((entry) => entry.score), 0);
  const scopeProjectId = answer === null ? null : (answer.scope?.projectId ?? null);
  // **A pinned repository the list does not hold is still shown**, named as unindexed rather than silently
  // replaced by the first repository: the select keeps the value the link named and the note says why it is alone.
  const pinnedUnknown = project !== null && !repositories.includes(project);
  const repositoryOptions = pinnedUnknown ? [project, ...repositories] : repositories;

  return (
    <div className="ask-panel">
      <header className="ask-panel__header">
        <div>
          <h2>Ask the codebase</h2>
          <p>
            A natural-language question over every indexed repository, answered with the
            declarations each claim came from. Turn on evidence only to see the retrieved blocks
            before any prose is written.
          </p>
        </div>
      </header>

      <div className="ask-panel__samples" aria-label="Sample questions">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="ask-panel__sample"
            onClick={() => pickQuestion(sample)}
          >
            {sample}
          </button>
        ))}
      </div>

      <div className="ask-panel__composer">
        <textarea
          className="ask-panel__question"
          aria-label="Question"
          rows={3}
          placeholder="Ask how something works, where it is used, or which repository owns it"
          value={question}
          onChange={(event) => {
            const next = event.target.value;
            setQuestion(next);
            report({ question: next });
          }}
        />
        <div className="ask-panel__scope" role="group" aria-label="Question scope">
          <label className="ask-panel__project">
            <span>Repository</span>
            <select
              aria-label="Repository"
              value={project ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                chooseRepository(value === '' ? null : value);
              }}
            >
              <option value="">All indexed repositories</option>
              {repositoryOptions.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          {pinnedUnknown && (
            <span className="ask-panel__project-note">
              No indexed repository named <code>{project}</code>; the question is still pinned to
              it.
              <button
                type="button"
                className="ask-panel__project-clear"
                onClick={() => {
                  chooseRepository(null);
                }}
              >
                Clear repository
              </button>
            </span>
          )}
          {!repositoriesReadable && (
            <span className="ask-panel__project-note">
              The repository list could not be read; the question still reaches the server.
            </span>
          )}
        </div>
        <div className="ask-panel__controls">
          <label className="ask-panel__toggle">
            <input
              type="checkbox"
              checked={evidenceOnly}
              onChange={(event) => {
                const next = event.target.checked;
                setEvidenceOnly(next);
                report({ evidenceOnly: next });
              }}
            />
            Evidence only
          </label>
          <label className="ask-panel__toggle">
            <input
              type="checkbox"
              checked={workspace}
              disabled={project !== null}
              title={
                project === null
                  ? undefined
                  : 'A pinned repository is narrower than the whole workspace'
              }
              onChange={(event) => {
                const next = event.target.checked;
                setWorkspace(next);
                report({ workspace: next });
              }}
            />
            Search every repository
          </label>
          <button
            type="button"
            className="btn-primary"
            disabled={running || question.trim().length === 0}
            onClick={() => {
              void ask();
            }}
          >
            {running ? 'Asking…' : 'Ask'}
          </button>
        </div>
      </div>

      {error !== null && (
        <div className="ask-panel__error" role="alert">
          {error}
        </div>
      )}

      {answer !== null && (
        <section className="ask-panel__answer" aria-label="Answer">
          <div className="ask-panel__badges">
            {scopeProjectId === null ? (
              <span className="ask-panel__badge">scope: whole workspace</span>
            ) : (
              <button
                type="button"
                className="ask-panel__badge ask-panel__scope-link"
                title={`Open ${scopeProjectId} in the Graph`}
                onClick={() => onOpenProject?.(scopeProjectId)}
              >
                scope: {scopeProjectId}
              </button>
            )}
            {answer.scope !== null && (
              <span className="ask-panel__because">because {answer.scope.because}</span>
            )}
            <span
              className={`ask-panel__grounding${
                answer.citations.length > 0 && !answer.grounding.allCitationsResolve
                  ? ' is-warn'
                  : ' is-ok'
              }`}
            >
              {answer.citations.length === 0
                ? 'no citations yet'
                : answer.grounding.allCitationsResolve
                  ? 'every citation resolves'
                  : `${String(answer.grounding.unknownIds.length)} unknown citation id(s)`}
            </span>
            {answer.grounding.uncited.length > 0 && (
              <span className="ask-panel__uncited">
                {String(answer.grounding.uncited.length)} uncited block(s)
              </span>
            )}
          </div>

          {answer.abstained !== null ? (
            <div className="ask-panel__abstained">{abstainNote(answer.abstained)}</div>
          ) : answer.answer.length > 0 ? (
            <p className="ask-panel__prose">{answer.answer}</p>
          ) : (
            <p className="ask-panel__prose ask-panel__prose--evidence">
              Evidence only: no prose was generated. The blocks below are what the retriever
              returned.
            </p>
          )}

          {answer.citations.length > 0 && (
            <div className="ask-panel__group">
              <h3>Citations ({answer.citations.length})</h3>
              <ol className="ask-panel__citations">
                {answer.citations.map((citation) => (
                  <li key={citation.id}>
                    <span className="ask-panel__cite-id">[{citation.id}]</span>
                    <code>{citation.filePath}</code>
                    {citation.startLine !== null && <span>:{citation.startLine}</span>}
                    <button
                      type="button"
                      className="ask-panel__cite-name"
                      aria-label={`Search for ${citation.name}`}
                      title={`Search for ${citation.name}`}
                      onClick={() => onOpenCitation?.(citation.name)}
                    >
                      {citation.name}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {answer.context.length > 0 && (
            <div className="ask-panel__group">
              <h3>Evidence blocks ({answer.context.length})</h3>
              <ul className="ask-panel__blocks">
                {answer.context.map((block) => (
                  <li key={block.id}>
                    <span className="ask-panel__cite-id">[{block.id}]</span>
                    <span className="ask-panel__block-label">{block.label}</span>
                    <code>{block.name}</code>
                    <span>
                      {block.filePath}
                      {block.startLine !== null ? `:${block.startLine}` : ''}
                    </span>
                    <span className="ask-panel__block-origin">{block.origin}</span>
                    {block.reachedBy !== null && (
                      <span className="ask-panel__block-reach">{block.reachedBy}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {answer.rankedPool.length > 0 && (
            <div className="ask-panel__group">
              <h3>Why these files</h3>
              <ul className="ask-panel__ranking">
                {answer.rankedPool.slice(0, MAX_RANKED).map((entry) => (
                  <li key={entry.filePath}>
                    <code>{entry.filePath}</code>
                    <span className="ask-panel__bar" aria-hidden="true">
                      <span
                        className="ask-panel__bar-fill"
                        style={{ width: `${String(percentOf(entry.score, maxScore))}%` }}
                      />
                    </span>
                    <span className="ask-panel__score">{entry.score.toFixed(3)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {answer.notes.length > 0 && (
            <ul className="ask-panel__notes" aria-label="Notes">
              {answer.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {history.length > 0 && (
        <ol className="ask-panel__history" aria-label="Question history">
          {history.map((entry) => (
            <li key={entry.id} className={entry.ok ? 'is-ok' : 'is-fail'}>
              <span aria-hidden="true">{entry.ok ? '✓' : '✗'}</span>
              <button
                type="button"
                className="ask-panel__history-question"
                onClick={() => pickQuestion(entry.question)}
              >
                {entry.question}
              </button>
              <span className="ask-panel__history-summary">{entry.summary}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

export default AskPanel;
