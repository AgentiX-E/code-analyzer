// @code-analyzer/web — the Learn tab: a cited tour of the indexed project, one step at a time
//
// **The teaching surface in the browser.** It reads `learn_tour` through the server's tool route - the same tool an
// agent calls - and draws what the reply carries: ordered steps with their file:line citations, the quiz with its
// visible answer key, and the tour's diagram revealed step by step. Nothing here calls a model: opening the link,
// changing persona or moving to another step costs no more than the deterministic plan.
//
// **The address bar is the state.** `#/learn?project=<id>&persona=<persona>&step=<n>` survives a reload, and a
// citation chip is a door to `#/graph?project=<id>&node=<nodeId>` rather than a sentence.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { listProjects, type ProjectInfo } from '../api/client';
import { callToolJson, describeError } from '../api/tool-call';

/* ------------------------------------------------------------------ */
/*  Reply shapes                                                     */
/* ------------------------------------------------------------------ */

export type Persona = 'junior' | 'lead' | 'pm' | 'agent';

export const PERSONAS: readonly Persona[] = ['junior', 'lead', 'pm', 'agent'];

export interface FactRef {
  readonly filePath: string;
  readonly line: number;
  readonly symbol?: string;
}

export interface QuizItem {
  readonly question: string;
  readonly options: readonly string[];
  readonly correctIndex: number;
  readonly because: string;
}

export interface TourStep {
  readonly order: number;
  readonly title: string;
  readonly goal: string;
  readonly nodeIds: readonly number[];
  readonly facts: readonly FactRef[];
  readonly whyHere: string;
  readonly quiz?: QuizItem;
  readonly estimateSeconds: number;
}

export interface LearnTour {
  readonly id: string;
  readonly projectId: string;
  readonly persona: Persona;
  readonly graphVersion: string;
  readonly steps: readonly TourStep[];
}

export interface LearnDiagram {
  readonly svg: string;
  readonly elementStep: Readonly<Record<string, number>>;
  readonly reducedMotion: string;
}

export interface GlossaryEntry {
  readonly term: string;
  readonly kind: string;
  readonly definition: string;
  readonly whereInRepo: readonly FactRef[];
}

export interface LearnTourReply {
  readonly tour?: LearnTour;
  readonly diagram?: LearnDiagram;
  readonly glossary?: readonly GlossaryEntry[];
  readonly error?: string;
}

export interface LearnViewParams {
  readonly project: string | null;
  readonly persona: Persona;
  readonly step: number | null;
}

export interface LearnPanelProps {
  readonly initialProject: string | null;
  readonly initialPersona: Persona;
  readonly initialStep: number | null;
  readonly onParamsChange: (params: LearnViewParams) => void;
  /** A citation chip opens the node in the Graph tab. */
  readonly onOpenCitation: (projectId: string, nodeId: number) => void;
}

export function toPersona(value: string | null): Persona {
  return value === 'lead' || value === 'pm' || value === 'agent' ? value : 'junior';
}

export function toStep(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

const PLAY_INTERVAL_MS = 1600;

/** Show the elements a step has reached and hide the rest, with the first step that names each element. */
export function revealDiagramStep(
  root: HTMLElement | null,
  elementStep: Readonly<Record<string, number>>,
  step: number,
): void {
  if (root === null) return;
  const elements = root.querySelectorAll<SVGGElement>('[data-id]');
  elements.forEach((element) => {
    const id = element.getAttribute('data-id') ?? '';
    const first = elementStep[id] ?? 1;
    element.style.setProperty('--step', String(first));
    element.style.opacity = first <= step ? '1' : '0';
  });
}

const LearnPanel: React.FC<LearnPanelProps> = ({
  initialProject,
  initialPersona,
  initialStep,
  onParamsChange,
  onOpenCitation,
}) => {
  const [projects, setProjects] = useState<readonly ProjectInfo[] | null>(null);
  const [projectId, setProjectId] = useState<string | null>(initialProject);
  const [persona, setPersona] = useState<Persona>(initialPersona);
  const [tour, setTour] = useState<LearnTour | null>(null);
  const [diagram, setDiagram] = useState<LearnDiagram | null>(null);
  const [glossary, setGlossary] = useState<readonly GlossaryEntry[]>([]);
  const [stepIndex, setStepIndex] = useState(1);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const diagramRef = useRef<HTMLDivElement | null>(null);
  const pendingStep = useRef<number | null>(initialStep);

  // The project list comes from the same tool the Overview reads; a server that cannot answer leaves the panel
  // with one sentence rather than an empty select.
  useEffect(() => {
    let cancelled = false;
    listProjects()
      .then((list) => {
        if (cancelled) return;
        setProjects(list);
        setProjectId((current) => {
          if (current !== null) return current;
          return list[0]?.id ?? null;
        });
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setProjects([]);
        setError(describeError(loadError));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Plan the tour for the selected project and persona. The diagram rides in the same reply, so a step change
  // never fetches again and a link never calls a model.
  useEffect(() => {
    if (projectId === null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlaying(false);
    void callToolJson<LearnTourReply>('learn_tour', { projectId, persona, diagram: true })
      .then((reply) => {
        if (cancelled) return;
        if (reply === null || reply.tour === undefined) {
          setTour(null);
          setDiagram(null);
          setGlossary([]);
          setError(
            reply !== null && typeof reply.error === 'string'
              ? reply.error
              : 'The tour could not be planned for this project.',
          );
          return;
        }
        setTour(reply.tour);
        setDiagram(reply.diagram ?? null);
        setGlossary(reply.glossary ?? []);
        setAnswers({});
        const wanted = pendingStep.current ?? 1;
        pendingStep.current = null;
        setStepIndex(Math.min(Math.max(1, wanted), Math.max(1, reply.tour.steps.length)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, persona]);

  const steps = tour?.steps ?? [];
  const step = steps[stepIndex - 1] ?? null;

  // Reveal the diagram up to the open step; hidden elements keep their data so nothing is rebuilt.
  useEffect(() => {
    if (diagram === null) return;
    revealDiagramStep(diagramRef.current, diagram.elementStep, stepIndex);
  }, [diagram, stepIndex]);

  // Play advances one step per interval and stops at the last; a reader who prefers reduced motion gets the end
  // frame at once instead of a moving sequence.
  useEffect(() => {
    if (!playing || tour === null || tour.steps.length === 0) return;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setStepIndex(tour.steps.length);
      setPlaying(false);
      return;
    }
    const timer = setInterval(() => {
      setStepIndex((current) => Math.min(current + 1, tour.steps.length));
    }, PLAY_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [playing, tour]);

  useEffect(() => {
    if (playing && tour !== null && stepIndex >= tour.steps.length) setPlaying(false);
  }, [playing, stepIndex, tour]);

  const goToStep = useCallback(
    (next: number) => {
      if (tour === null) return;
      const clamped = Math.min(Math.max(1, next), Math.max(1, tour.steps.length));
      setStepIndex(clamped);
      setPlaying(false);
      onParamsChange({ project: projectId, persona, step: clamped });
    },
    [onParamsChange, persona, projectId, tour],
  );

  const changeProject = useCallback(
    (value: string) => {
      setProjectId(value);
      setStepIndex(1);
      onParamsChange({ project: value, persona, step: null });
    },
    [onParamsChange, persona],
  );

  const changePersona = useCallback(
    (value: Persona) => {
      setPersona(value);
      setStepIndex(1);
      onParamsChange({ project: projectId, persona: value, step: null });
    },
    [onParamsChange, projectId],
  );

  const answerQuiz = useCallback((order: number, option: number) => {
    setAnswers((current) => ({ ...current, [order]: option }));
  }, []);

  const diagramStyle = useMemo(() => {
    if (diagram === null) return '';
    return `${diagram.reducedMotion}\n.learn-diagram svg{width:100%;height:auto;display:block}\n.learn-diagram .node,.learn-diagram .edge{transition:opacity 300ms ease}`;
  }, [diagram]);

  const answer = step === null ? undefined : answers[step.order];

  return (
    <section className="learn-panel" aria-label="Learn">
      <header className="learn-header">
        <h2>Learn this codebase</h2>
        <p className="text-muted">
          A cited tour planned from the graph. Every line is evidence, and nothing here calls a
          model.
        </p>
        <div className="learn-controls">
          <label htmlFor="learn-project">Project</label>
          <select
            id="learn-project"
            value={projectId ?? ''}
            onChange={(event) => changeProject(event.target.value)}
          >
            {(projects ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
            {projectId !== null && !(projects ?? []).some((entry) => entry.id === projectId) && (
              <option value={projectId}>{projectId}</option>
            )}
          </select>
          <label htmlFor="learn-persona">Persona</label>
          <select
            id="learn-persona"
            value={persona}
            onChange={(event) => changePersona(event.target.value as Persona)}
          >
            {PERSONAS.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
          {tour !== null && (
            <span className="learn-meta">
              {steps.length} steps · persona {tour.persona} · graph {tour.graphVersion.slice(0, 12)}
            </span>
          )}
        </div>
      </header>

      {error !== null && (
        <div className="learn-error" role="alert">
          {error}
        </div>
      )}

      {projects !== null && projects.length === 0 && error === null && (
        <p className="learn-empty">Index a repository and its tour will appear here.</p>
      )}

      {loading && <p className="learn-loading">Planning the tour…</p>}

      {!loading && tour !== null && step !== null && (
        <div className="learn-body">
          <nav className="learn-steps" aria-label="Tour steps">
            {steps.map((entry) => (
              <button
                key={entry.order}
                type="button"
                className={
                  entry.order === step.order ? 'learn-step-button active' : 'learn-step-button'
                }
                aria-current={entry.order === step.order ? 'step' : undefined}
                onClick={() => goToStep(entry.order)}
              >
                {entry.order}
              </button>
            ))}
          </nav>

          <article className="learn-step" data-step={step.order}>
            <h3>
              {step.order}. {step.title}
            </h3>
            <p className="learn-step-meta">
              Step {step.order} of {steps.length} · about {step.estimateSeconds}s
            </p>
            <p className="learn-goal">{step.goal}</p>
            <p className="learn-why">{step.whyHere}</p>
            <ul className="learn-facts">
              {step.facts.map((fact) => (
                <li key={`${fact.filePath}:${String(fact.line)}`}>
                  <button
                    type="button"
                    className="learn-citation"
                    title={`Open ${fact.filePath} in the graph`}
                    disabled={step.nodeIds.length === 0}
                    onClick={() => {
                      const first = step.nodeIds[0];
                      if (first !== undefined) onOpenCitation(tour.projectId, first);
                    }}
                  >
                    <code>
                      {fact.filePath}:{fact.line}
                    </code>
                  </button>
                </li>
              ))}
            </ul>
            {step.quiz !== undefined && (
              <fieldset className="learn-quiz">
                <legend>{step.quiz.question}</legend>
                <ol>
                  {step.quiz.options.map((option, index) => (
                    <li key={option}>
                      <button
                        type="button"
                        className={
                          answer === undefined
                            ? 'learn-quiz-option'
                            : `learn-quiz-option${index === step.quiz?.correctIndex ? ' correct' : answer === index ? ' wrong' : ''}`
                        }
                        aria-pressed={answer === index}
                        onClick={() => answerQuiz(step.order, index)}
                      >
                        {option}
                      </button>
                    </li>
                  ))}
                </ol>
                {answer !== undefined && (
                  <p className="learn-quiz-feedback" role="status">
                    {answer === step.quiz.correctIndex ? 'Correct' : 'Not quite'} —{' '}
                    {step.quiz.because}
                  </p>
                )}
              </fieldset>
            )}
          </article>

          <div className="learn-transport">
            <button
              type="button"
              className="secondary"
              disabled={step.order <= 1}
              onClick={() => goToStep(step.order - 1)}
            >
              Previous
            </button>
            <button
              type="button"
              className="secondary"
              disabled={step.order >= steps.length}
              onClick={() => goToStep(step.order + 1)}
            >
              Next
            </button>
            <button
              type="button"
              className="primary"
              aria-pressed={playing}
              disabled={steps.length <= 1}
              onClick={() => {
                if (!playing && step.order >= steps.length) setStepIndex(1);
                setPlaying((current) => !current);
              }}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
          </div>

          {diagram !== null && (
            <>
              <style>{diagramStyle}</style>
              <figure className="learn-diagram">
                <div ref={diagramRef} dangerouslySetInnerHTML={{ __html: diagram.svg }} />
                <figcaption>
                  The tour drawn step by step — step {step.order} of {steps.length}
                </figcaption>
              </figure>
            </>
          )}

          {glossary.length > 0 && (
            <section className="learn-glossary" aria-label="Project glossary">
              <h3>Project glossary</h3>
              <dl>
                {glossary.map((entry) => (
                  <div key={entry.term} className="learn-glossary-entry">
                    <dt>
                      <code>{entry.term}</code>
                      <span className="learn-glossary-kind">{entry.kind}</span>
                    </dt>
                    <dd>
                      {entry.definition}{' '}
                      {entry.whereInRepo.map((fact) => (
                        <code key={`${fact.filePath}:${String(fact.line)}`}>
                          {fact.filePath}:{fact.line}
                        </code>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      )}
    </section>
  );
};

export default LearnPanel;
