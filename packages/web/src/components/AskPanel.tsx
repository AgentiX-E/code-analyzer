import React, { useRef, useState } from 'react';

import { callTool, type ToolCallResponse } from '../api/client';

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

/** Questions a first-time reader can try without knowing the repository. */
export const SAMPLE_QUESTIONS: readonly string[] = [
  'How is the session token parsed and where is it used?',
  'Which modules call the embedding provider, and through which abstraction?',
  'How does a cross-repository question get narrowed to one repository?',
];

/** Join every text payload of a tool reply, or name the empty reply rather than showing nothing. */
export function askReplyText(response: ToolCallResponse): string {
  const parts = response.content
    .map((item) => item.text ?? item.data ?? '')
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join('\n\n') : '(no content)';
}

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

/** Turn a failed tool reply into a sentence: the tool's own `error` field when it has one, its text otherwise. */
export function askErrorText(response: ToolCallResponse): string {
  const text = askReplyText(response);
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const error = (parsed as { error?: unknown }).error;
      if (typeof error === 'string' && error.length > 0) return error;
    }
  } catch {
    // A tool that failed with plain prose is reported in that prose.
  }
  return text;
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

const AskPanel: React.FC = () => {
  const [question, setQuestion] = useState('');
  const [evidenceOnly, setEvidenceOnly] = useState(false);
  const [workspace, setWorkspace] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [history, setHistory] = useState<AskEntry[]>([]);
  const nextId = useRef(1);

  const record = (entry: Omit<AskEntry, 'id'>) => {
    const id = nextId.current;
    nextId.current += 1;
    setHistory((previous) => [{ id, ...entry }, ...previous].slice(0, MAX_HISTORY));
  };

  const ask = async () => {
    const asked = question.trim();
    const args: Record<string, unknown> = { question: asked };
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
            onClick={() => setQuestion(sample)}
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
          onChange={(event) => setQuestion(event.target.value)}
        />
        <div className="ask-panel__controls">
          <label className="ask-panel__toggle">
            <input
              type="checkbox"
              checked={evidenceOnly}
              onChange={(event) => setEvidenceOnly(event.target.checked)}
            />
            Evidence only
          </label>
          <label className="ask-panel__toggle">
            <input
              type="checkbox"
              checked={workspace}
              onChange={(event) => setWorkspace(event.target.checked)}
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
            <span className="ask-panel__badge">
              {answer.scope === null
                ? 'scope: whole workspace'
                : `scope: ${answer.scope.projectId}`}
            </span>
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
                    <span className="ask-panel__cite-name">{citation.name}</span>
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
                onClick={() => setQuestion(entry.question)}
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
