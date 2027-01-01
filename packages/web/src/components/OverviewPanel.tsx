// @code-analyzer/web — the Overview panel: the product's first screen
//
// Six lanes (the user stories the register is grouped by), the repositories the graph is holding, the live numbers
// the server reports, the pipeline an answer travels, and one click to every tab that does the work. **The numbers
// are the server's own**: health comes from `/api/v1/health` through `useApiHealth`, counts from `index_status` /
// `list_projects` through `useGraphStats`, the project list from `useProjectList`, and the tool count from
// `/api/v1/tools/list` through `useToolList`. A value that has not arrived renders as `—` with its reason, never as
// `0`: zero is a number the store can report and "not read yet" is not that number.
import React, { useEffect, useState } from 'react';

import { useApiHealth, useGraphStats, useProjectList, useToolList } from '../hooks';
import {
  CAPABILITY_LANES,
  PIPELINE_STAGES,
  QUICK_ACTIONS,
  filterCapabilityLanes,
  filterProjectRows,
  formatCount,
  formatUptime,
  projectRows,
  serverState,
  type ServerState,
} from '../overview';
import { TAB_LABELS, type Tab } from '../tabs';

export interface OverviewPanelProps {
  /** Open a tab. The panel does not own the active tab; the shell does. */
  onNavigate: (tab: Tab) => void;
  /** Open the Graph scoped to one indexed repository. The shell owns the address bar. */
  onOpenProject: (projectId: string) => void;
  /** The capability filter a link names, or null for a bare tab. */
  initialFilter?: string | null;
  /** Called when the reader changes the capability filter, so the shell can write it into the address bar. */
  onFilterChange?: (filter: string) => void;
  /** The language a link names, narrowing the indexed repositories, or null for a bare tab. */
  initialLang?: string | null;
  /** Called when the reader picks or clears a language, so the shell can write it into the address bar. */
  onLangChange?: (lang: string) => void;
}

const STATUS_LABEL: Record<ServerState, string> = {
  checking: 'Checking the server',
  online: 'Server online',
  degraded: 'Server degraded',
  offline: 'Server unreachable',
};

const DASH = '—';

interface LiveTile {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}

const OverviewPanel: React.FC<OverviewPanelProps> = ({
  onNavigate,
  onOpenProject,
  initialFilter = null,
  onFilterChange,
  initialLang = null,
  onLangChange,
}) => {
  const health = useApiHealth(15_000);
  const stats = useGraphStats();
  const projects = useProjectList();
  const tools = useToolList();
  const [filter, setFilter] = useState(initialFilter ?? '');
  const [lang, setLang] = useState(initialLang ?? '');

  // **A link can name the filter too**: the box initialises from it and follows a new one, so a shared URL
  // opens the same narrowed map; typing reports the text and the shell writes it back in place.
  useEffect(() => {
    setFilter(initialFilter ?? '');
  }, [initialFilter]);

  // **A link can name the language too**: a shared `#/overview?lang=kotlin` narrows the indexed repositories
  // to the ones whose recorded nodes actually carry that language. Clicking a language chip or clearing it only
  // reports the new value; no effect fetches a tool or runs a model.
  useEffect(() => {
    setLang(initialLang ?? '');
  }, [initialLang]);

  const changeFilter = (next: string): void => {
    setFilter(next);
    onFilterChange?.(next);
  };

  const changeLang = (next: string): void => {
    setLang(next);
    onLangChange?.(next);
  };

  const state = serverState(health.data, health.loading, health.error);
  const healthData = health.data;
  const statsData = stats.data;
  const toolsData = tools.data;
  const categoryCount = Object.keys(tools.byCategory).length;

  // **The filter is a narrowing of the map, not a destination**: the address bar still names the Overview, and
  // carries what narrows it (`#/overview?filter=kotlin`); clearing the box (or the empty state's button) puts all
  // six lanes back and drops the parameter.
  const lanes = filterCapabilityLanes(filter);
  const totalCapabilities = CAPABILITY_LANES.reduce(
    (count, lane) => count + lane.capabilities.length,
    0,
  );
  const matchedCapabilities = lanes.reduce((count, entry) => count + entry.capabilities.length, 0);
  const projectList = filterProjectRows(projectRows(projects.data), lang);
  const trimmedFilter = filter.trim();
  const trimmedLang = lang.trim();

  const statsHint = stats.loading
    ? 'reading the index…'
    : stats.error !== null
      ? 'index unavailable'
      : 'in the graph store';
  const toolsHint = tools.loading
    ? 'reading the registry…'
    : tools.error !== null
      ? 'tool list unavailable'
      : 'behind one registry';

  const tiles: readonly LiveTile[] = [
    {
      id: 'nodes',
      label: 'Graph nodes',
      value: statsData === null ? DASH : formatCount(statsData.nodes),
      hint: statsHint,
    },
    {
      id: 'edges',
      label: 'Call edges',
      value: statsData === null ? DASH : formatCount(statsData.edges),
      hint: statsHint,
    },
    {
      id: 'files',
      label: 'Files',
      value: statsData === null ? DASH : formatCount(statsData.files),
      hint: statsHint,
    },
    {
      id: 'tools',
      label: 'MCP tools',
      value: tools.loading || tools.error !== null ? DASH : formatCount(toolsData.length),
      hint: toolsHint,
    },
    {
      id: 'categories',
      label: 'Tool categories',
      value: tools.loading || tools.error !== null ? DASH : formatCount(categoryCount),
      hint: toolsHint,
    },
    {
      id: 'uptime',
      label: 'Uptime',
      value: healthData === null ? DASH : formatUptime(healthData.uptime),
      hint: health.error !== null ? 'health unavailable' : 'since the process started',
    },
  ];

  return (
    <div className="overview">
      <section className="overview-hero" aria-labelledby="overview-title">
        <div className="overview-hero__copy">
          <p className="overview-hero__eyebrow">code-analyzer</p>
          <h2 id="overview-title">One graph, every answer.</h2>
          <p className="overview-hero__lede">
            Index a checkout once, then ask, review or prove from the same graph — in the browser,
            the CLI, or an agent&rsquo;s tool call.
          </p>
          <div className="overview-hero__status">
            <span className={`overview-pill overview-pill--${state}`} role="status">
              <span className="overview-pill__dot" aria-hidden="true" />
              {STATUS_LABEL[state]}
            </span>
            {healthData !== null && (
              <span className="overview-hero__meta">
                {healthData.name} {healthData.version} · {healthData.environment}
              </span>
            )}
          </div>
          <div className="overview-quick" aria-label="Quick actions">
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.tab}
                type="button"
                className="overview-quick__button"
                onClick={() => onNavigate(action.tab)}
              >
                {action.label}
              </button>
            ))}
          </div>
        </div>
        <dl className="overview-tiles" aria-label="Live server numbers">
          {tiles.map((tile) => (
            <div key={tile.id} className="overview-tile">
              <dt className="overview-tile__label">{tile.label}</dt>
              <dd className="overview-tile__value">{tile.value}</dd>
              <dd className="overview-tile__hint">{tile.hint}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="overview-section" aria-labelledby="overview-projects-title">
        <header className="overview-section__header">
          <h3 id="overview-projects-title">Indexed repositories</h3>
          <p>Every project the graph is holding right now, and how much of it there is.</p>
          {trimmedLang !== '' && (
            <p className="overview-projects__language">
              <span>Language: {trimmedLang}</span>{' '}
              <button
                type="button"
                className="overview-projects__open"
                onClick={() => changeLang('')}
              >
                Clear language
              </button>
            </p>
          )}
        </header>
        {projects.error !== null ? (
          <p className="overview-projects__note">The project list is unavailable right now.</p>
        ) : projects.loading ? (
          <p className="overview-projects__note">Reading the indexed projects…</p>
        ) : projectList.length === 0 ? (
          <p className="overview-projects__note">
            {trimmedLang !== '' ? (
              <>
                <span>No indexed repository contains language “{trimmedLang}”.</span>{' '}
                <button
                  type="button"
                  className="overview-projects__open"
                  onClick={() => changeLang('')}
                >
                  Clear the language filter
                </button>
              </>
            ) : (
              <>
                <span>No repository is indexed yet.</span>{' '}
                <button
                  type="button"
                  className="overview-projects__open"
                  onClick={() => onNavigate('dashboard')}
                >
                  Open Dashboard &rarr;
                </button>
              </>
            )}
          </p>
        ) : (
          <ul className="overview-projects" aria-label="Indexed repositories">
            {projectList.map((project) => (
              <li key={project.id} className="overview-projects__item">
                <button
                  type="button"
                  className="overview-project"
                  onClick={() => onOpenProject(project.id)}
                >
                  <span className="overview-project__head">
                    <span className="overview-project__name">{project.name}</span>
                    <span className="overview-project__status">{project.status}</span>
                  </span>
                  <span
                    className="overview-project__bar"
                    role="img"
                    aria-label={`${project.name}: ${formatCount(project.nodes)} nodes`}
                  >
                    <span
                      className="overview-project__fill"
                      style={{ width: `${String(project.share)}%` }}
                    />
                  </span>
                  <span className="overview-project__counts">
                    <span>{formatCount(project.nodes)} nodes</span>
                    <span>{formatCount(project.edges)} call edges</span>
                    <span>{formatCount(project.files)} files</span>
                  </span>
                  <span className="overview-project__door">Open in Graph &rarr;</span>
                </button>
                {project.languages.length > 0 && (
                  <div className="overview-project__languages" aria-label="Recorded languages">
                    {project.languages.map((entry) => (
                      <button
                        key={entry.language}
                        type="button"
                        className="overview-project__lang"
                        aria-label={`Filter repositories by ${entry.language}`}
                        aria-pressed={entry.language.toLowerCase() === trimmedLang.toLowerCase()}
                        onClick={() => changeLang(entry.language)}
                      >
                        {entry.language} &middot; {formatCount(entry.nodeCount)} nodes
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="overview-section" aria-labelledby="overview-lanes-title">
        <header className="overview-section__header">
          <h3 id="overview-lanes-title">Six things you can ask it to do</h3>
          <p>Every lane opens the tab that does the work.</p>
        </header>
        <div className="overview-filter">
          <input
            type="search"
            className="overview-filter__input"
            aria-label="Filter capabilities"
            placeholder="Filter what it can do — a language, a surface, a question…"
            value={filter}
            onChange={(event) => changeFilter(event.target.value)}
          />
          <span className="overview-filter__count" aria-live="polite">
            {lanes.length} of {CAPABILITY_LANES.length} lanes · {matchedCapabilities} of{' '}
            {totalCapabilities} promises
          </span>
        </div>
        {lanes.length === 0 ? (
          <p className="overview-lanes__empty">
            <span>No capability in the six lanes matches “{trimmedFilter}”.</span>{' '}
            <button
              type="button"
              className="overview-lanes__clear"
              onClick={() => changeFilter('')}
            >
              Clear the filter
            </button>
          </p>
        ) : (
          <div className="overview-lanes">
            {lanes.map(({ lane, capabilities }) => (
              <article key={lane.id} className="overview-lane">
                <p className="overview-lane__ask">{lane.ask}</p>
                <h4 className="overview-lane__title">{lane.title}</h4>
                <ul className="overview-lane__capabilities">
                  {capabilities.map((capability) => (
                    <li key={capability}>{capability}</li>
                  ))}
                </ul>
                <footer className="overview-lane__footer">
                  <button
                    type="button"
                    className="overview-lane__open"
                    onClick={() => onNavigate(lane.tab)}
                  >
                    {lane.action} &rarr;
                  </button>
                  <div className="overview-lane__related">
                    {lane.related.map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        className="overview-chip"
                        onClick={() => onNavigate(tab)}
                      >
                        {TAB_LABELS[tab]} &nearr;
                      </button>
                    ))}
                  </div>
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="overview-section" aria-labelledby="overview-flow-title">
        <header className="overview-section__header">
          <h3 id="overview-flow-title">How an answer travels</h3>
          <p>A file becomes a node, a node becomes an edge, an edge becomes an answer.</p>
        </header>
        <ol className="overview-flow">
          {PIPELINE_STAGES.map((stage, index) => (
            <li key={stage.id} className="overview-flow__stage">
              <button
                type="button"
                className="overview-flow__button"
                onClick={() => onNavigate(stage.tab)}
              >
                <span className="overview-flow__step" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="overview-flow__label">{stage.label}</span>
                <span className="overview-flow__detail">{stage.detail}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
};

export default OverviewPanel;
