import React, { useCallback, useEffect, useState } from 'react';

import { type CommandItem } from './commands';
import ArchitecturePanel from './components/ArchitecturePanel';
import AskPanel, {
  toAskEvidenceOnly,
  toAskProject,
  toAskWorkspace,
  type AskViewParams,
} from './components/AskPanel';
import CommandPalette from './components/CommandPalette';
import CrossRepoDashboard from './components/CrossRepoDashboard';
import Dashboard from './components/Dashboard';
import DeadCodePanel from './components/DeadCodePanel';
import GraphExplorer from './components/GraphExplorer';
import HitlReviewPanel from './components/HitlReviewPanel';
import LearnPanel, { toPersona, toStep, type LearnViewParams } from './components/LearnPanel';
import Onboarding, { onboardingVisible } from './components/Onboarding';
import OverviewPanel from './components/OverviewPanel';
import PRReviewPanel from './components/PRReviewPanel';
import RepoGroupManager from './components/RepoGroupManager';
import SearchView from './components/SearchView';
import TelemetryPanel, { type TelemetryFilters } from './components/TelemetryPanel';
import ToolWorkbench from './components/ToolWorkbench';
import { buildParams, formatRoute, parseRoute, routeTitle, type Route } from './routing';
import { TAB_LABELS, TAB_ORDER, type Tab } from './tabs';

/** The view the address bar names; an empty or unknown hash is the Overview, the map, not one of the rooms. */
const readRoute = (): Route => parseRoute(window.location.hash);

/** What the Ask composer should hold for a route: the question a link or a palette row named, else nothing. */
const questionOf = (route: Route): string | null =>
  route.tab === 'ask' ? (route.params['q'] ?? null) : null;

/** What a navigation can carry beside the tab: Ask takes a question, Search a query, Graph a repository scope. */
interface NavigateOptions {
  readonly question?: string | null;
  readonly query?: string | null;
  readonly project?: string | null;
  readonly node?: string | null;
}

/** The one parameter a navigation carries: Ask's question, Search's query, Graph's repository, nothing elsewhere. */
function navigationParams(tab: Tab, options: NavigateOptions): Route['params'] {
  if (tab === 'ask') return buildParams('ask', { q: options.question ?? null });
  if (tab === 'search') return buildParams('search', { q: options.query ?? null });
  if (tab === 'graph')
    return buildParams('graph', { project: options.project ?? null, node: options.node ?? null });
  return {};
}

const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(readRoute);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(() =>
    questionOf(readRoute()),
  );
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() =>
    onboardingVisible(
      window.location.search,
      typeof localStorage === 'undefined' ? null : localStorage,
    ),
  );
  const activeTab = route.tab;

  // **The address bar is the source of truth for a view.** A reload, a shared link, Back, Forward and a hand-edited
  // hash all arrive as a hash change or a popstate; both read the hash again rather than trusting an event payload.
  useEffect(() => {
    const sync = (): void => {
      const next = readRoute();
      setRoute(next);
      setPendingQuestion(questionOf(next));
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  // Each open tab names the browser tab, so a row of open views reads as a list of places.
  useEffect(() => {
    document.title = routeTitle(activeTab);
  }, [activeTab]);

  // Ctrl+K and ⌘K both open the palette; a second press closes it again.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // **Every door writes the same route**: a nav button, an Overview lane, the command palette. A tab carries only
  // its own parameters, and a route the address bar already names adds no history entry.
  const navigate = useCallback((tab: Tab, options: NavigateOptions = {}): void => {
    const next: Route = { tab, params: navigationParams(tab, options) };
    setRoute(next);
    setPendingQuestion(questionOf(next));
    const hash = formatRoute(next);
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  }, []);

  // **A filter change refines the open view in place.** The tab's own parameters are rebuilt from the change and
  // written with `replaceState`, so typing in Search or Telemetry, or picking a language or a severity, keeps the
  // address bar shareable without filling Back with one entry per keystroke.
  const applyParams = useCallback(
    (tab: Tab, values: Readonly<Record<string, string | null>>): void => {
      const next: Route = { tab, params: buildParams(tab, values) };
      setRoute(next);
      const hash = formatRoute(next);
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
    },
    [],
  );

  const setSearchParams = useCallback(
    (query: string, type: string): void => {
      applyParams('search', { q: query, type: type === 'all' ? null : type });
    },
    [applyParams],
  );

  const setDeadCodeLanguage = useCallback(
    (language: string): void => {
      applyParams('dead-code', { lang: language === 'all' ? null : language });
    },
    [applyParams],
  );

  const setTelemetryFilters = useCallback(
    (filters: TelemetryFilters): void => {
      applyParams('telemetry', {
        name: filters.name,
        attr: filters.attribute,
        value: filters.value,
      });
    },
    [applyParams],
  );

  const setReviewSeverity = useCallback(
    (severity: string): void => {
      applyParams('pr-review', { severity: severity === 'all' ? null : severity });
    },
    [applyParams],
  );

  const setHitlTask = useCallback(
    (taskId: string): void => {
      applyParams('hitl-review', { task: taskId });
    },
    [applyParams],
  );

  // **The Overview's two filters are view state too**: the capability filter and the language that narrows the
  // indexed repositories each rewrite the address bar in place while keeping the other key, so a reader can share
  // the exact narrowed first screen without turning it into a different tab or running a tool.
  const setOverviewFilter = useCallback(
    (filter: string): void => {
      applyParams('overview', {
        filter,
        lang: route.params['lang'] ?? null,
      });
    },
    [applyParams, route],
  );

  const setOverviewLang = useCallback(
    (lang: string): void => {
      applyParams('overview', {
        filter: route.params['filter'] ?? null,
        lang,
      });
    },
    [applyParams, route],
  );

  // **A tool call recipe is view state too**: the selected tool, the catalog filter and the JSON arguments the
  // runner holds are all written into the address bar in place. Picking another tool starts a fresh recipe, while
  // typing a filter or editing the arguments keeps the other keys — so a shared link opens the exact tool with its
  // exact arguments and runs nothing until the reader presses Run tool.
  const setTool = useCallback(
    (name: string): void => {
      applyParams('tools', {
        tool: name,
        filter: route.params['filter'] ?? null,
        args: null,
      });
    },
    [applyParams, route],
  );

  const setToolFilter = useCallback(
    (filter: string): void => {
      applyParams('tools', {
        tool: route.params['tool'] ?? null,
        filter,
        args: route.params['args'] ?? null,
      });
    },
    [applyParams, route],
  );

  const setToolArgs = useCallback(
    (args: string | null): void => {
      applyParams('tools', {
        tool: route.params['tool'] ?? null,
        filter: route.params['filter'] ?? null,
        args,
      });
    },
    [applyParams, route],
  );

  // **The question, its two switches and the pinned repository are view state too**: a typed question, `Search
  // every repository`, `Evidence only` and the repository select each rewrite the address bar in place, so a
  // reader can share the question they asked and the repository it was pinned to.
  const setAskParams = useCallback(
    (params: AskViewParams): void => {
      applyParams('ask', {
        q: params.question,
        scope: params.workspace ? 'workspace' : null,
        evidence: params.evidenceOnly ? '1' : null,
        project: params.project,
      });
    },
    [applyParams],
  );

  // **A citation is a span from the answer to the code**: opening one lands on Search with that symbol typed,
  // the same route the palette's code-search row writes.
  const openCitation = useCallback(
    (name: string): void => {
      navigate('search', { query: name });
    },
    [navigate],
  );

  // **A repository row is a door**: opening one lands on Graph scoped to that project, and the row's link is
  // shareable like any other view.
  const openProject = useCallback(
    (projectId: string): void => {
      navigate('graph', { project: projectId });
    },
    [navigate],
  );

  // **The graph's scope and inspected node are view state too**: each keeps the other key, so widening or
  // narrowing the inspection never silently drops what the reader was looking at.
  const setGraphProject = useCallback(
    (projectId: string | null): void => {
      applyParams('graph', { project: projectId, node: route.params['node'] ?? null });
    },
    [applyParams, route],
  );

  const setGraphNode = useCallback(
    (nodeId: string | null): void => {
      applyParams('graph', { project: route.params['project'] ?? null, node: nodeId });
    },
    [applyParams, route],
  );

  // **A node is a door into the other rooms**: Ask gets a question, Search gets the symbol, and neither link
  // submits a model call or a tool call by itself — the reader presses Ask or Search.
  const openAskFromGraph = useCallback(
    (label: string): void => {
      navigate('ask', { question: `Explain ${label}` });
    },
    [navigate],
  );

  // **The workspace is view state too**: the cross-repository question and the selected repository group each
  // rewrite the address bar in place, so a shared link opens the same question and the same group.
  const setCrossRepoQuery = useCallback(
    (query: string): void => {
      applyParams('cross-repo', { q: query });
    },
    [applyParams],
  );

  const setRepoGroup = useCallback(
    (groupId: string | null): void => {
      applyParams('repo-groups', { group: groupId });
    },
    [applyParams],
  );

  // **The Learn view's three parameters are view state too**: the toured repository, the reader persona and the
  // open step each rewrite the address bar in place, so a shared link opens the same tour at the same step.
  const setLearnParams = useCallback(
    (params: LearnViewParams): void => {
      applyParams('learn', {
        project: params.project,
        persona: params.persona === 'junior' ? null : params.persona,
        step: params.step === null || params.step === 1 ? null : String(params.step),
      });
    },
    [applyParams],
  );

  // **A citation chip in the tour is a door to the graph**: it opens `#/graph?project=<id>&node=<nodeId>` with the
  // node inspected, and writes nothing but the route.
  const openLearnCitation = useCallback(
    (projectId: string, nodeId: number): void => {
      navigate('graph', { project: projectId, node: String(nodeId) });
    },
    [navigate],
  );

  // **Closing the tour overlay strips `?onboard=force` from the query**, so a reload after Start exploring opens the
  // Overview rather than the overlay again.
  const closeOnboarding = useCallback((): void => {
    setOnboardingOpen(false);
    if (window.location.search !== '') {
      const query = new URLSearchParams(window.location.search);
      if (query.has('onboard')) {
        query.delete('onboard');
        const rest = query.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${rest === '' ? '' : `?${rest}`}${window.location.hash}`,
        );
      }
    }
  }, []);

  const runCommand = (item: CommandItem): void => {
    setPaletteOpen(false);
    if (item.kind === 'search') {
      navigate('search', { query: item.query });
      return;
    }
    navigate(item.tab, { question: item.question });
  };

  const clearPendingQuestion = useCallback(() => {
    setPendingQuestion(null);
  }, []);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Code Analyzer</h1>
        <button
          type="button"
          className="command-palette__open"
          aria-label="Open the command palette"
          title="Command palette (Ctrl/⌘ K)"
          onClick={() => setPaletteOpen(true)}
        >
          ⌘K
        </button>
        <nav className="tab-nav">
          {TAB_ORDER.map((tab) => (
            <button
              key={tab}
              type="button"
              className={activeTab === tab ? 'active' : ''}
              aria-current={activeTab === tab ? 'page' : undefined}
              onClick={() => navigate(tab)}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </nav>
      </header>
      <main className="app-main">
        {activeTab === 'overview' && (
          <OverviewPanel
            onNavigate={navigate}
            onOpenProject={openProject}
            initialFilter={route.params['filter'] ?? null}
            initialLang={route.params['lang'] ?? null}
            onFilterChange={setOverviewFilter}
            onLangChange={setOverviewLang}
          />
        )}
        {activeTab === 'graph' && (
          <GraphExplorer
            initialProject={route.params['project'] ?? null}
            onProjectChange={setGraphProject}
            initialNode={route.params['node'] ?? null}
            onNodeSelect={setGraphNode}
            onAskNode={openAskFromGraph}
            onSearchNode={openCitation}
          />
        )}
        {activeTab === 'search' && (
          <SearchView
            initialQuery={route.params['q'] ?? ''}
            initialType={route.params['type'] ?? null}
            onParamsChange={setSearchParams}
          />
        )}
        {activeTab === 'dashboard' && <Dashboard />}
        {activeTab === 'architecture' && <ArchitecturePanel />}
        {activeTab === 'cross-repo' && (
          <CrossRepoDashboard
            onNavigate={navigate}
            initialQuery={route.params['q'] ?? null}
            onQueryChange={setCrossRepoQuery}
          />
        )}
        {activeTab === 'pr-review' && (
          <PRReviewPanel
            initialSeverity={route.params['severity'] ?? null}
            onSeverityChange={setReviewSeverity}
          />
        )}
        {activeTab === 'ask' && (
          <AskPanel
            initialQuestion={pendingQuestion}
            initialWorkspace={toAskWorkspace(route.params['scope'])}
            initialEvidenceOnly={toAskEvidenceOnly(route.params['evidence'])}
            initialProject={toAskProject(route.params['project'])}
            onInitialQuestionUsed={clearPendingQuestion}
            onParamsChange={setAskParams}
            onOpenCitation={openCitation}
            onOpenProject={openProject}
          />
        )}
        {activeTab === 'learn' && (
          <LearnPanel
            initialProject={route.params['project'] ?? null}
            initialPersona={toPersona(route.params['persona'] ?? null)}
            initialStep={toStep(route.params['step'] ?? null)}
            onParamsChange={setLearnParams}
            onOpenCitation={openLearnCitation}
          />
        )}
        {activeTab === 'dead-code' && (
          <DeadCodePanel
            initialLanguage={route.params['lang'] ?? null}
            onLanguageChange={setDeadCodeLanguage}
          />
        )}
        {activeTab === 'tools' && (
          <ToolWorkbench
            initialTool={route.params['tool'] ?? null}
            initialFilter={route.params['filter'] ?? null}
            initialArgs={route.params['args'] ?? null}
            onToolSelect={setTool}
            onFilterChange={setToolFilter}
            onArgsChange={setToolArgs}
          />
        )}
        {activeTab === 'repo-groups' && (
          <RepoGroupManager
            onNavigate={navigate}
            initialGroupId={route.params['group'] ?? null}
            onGroupSelect={setRepoGroup}
          />
        )}
        {activeTab === 'hitl-review' && (
          <HitlReviewPanel
            initialTaskId={route.params['task'] ?? null}
            onTaskSelect={setHitlTask}
          />
        )}
        {activeTab === 'telemetry' && (
          <TelemetryPanel
            initialName={route.params['name'] ?? ''}
            initialAttribute={route.params['attr'] ?? ''}
            initialValue={route.params['value'] ?? ''}
            onFiltersChange={setTelemetryFilters}
          />
        )}
      </main>
      {onboardingOpen && (
        <Onboarding onClose={closeOnboarding} onStartTour={() => navigate('learn')} />
      )}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onRun={runCommand} />}
    </div>
  );
};

export { TAB_LABELS, TAB_ORDER, type Tab, type LearnViewParams };
export default App;
