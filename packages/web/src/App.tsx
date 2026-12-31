import React, { useCallback, useEffect, useState } from 'react';

import { type CommandItem } from './commands';
import ArchitecturePanel from './components/ArchitecturePanel';
import AskPanel from './components/AskPanel';
import CommandPalette from './components/CommandPalette';
import CrossRepoDashboard from './components/CrossRepoDashboard';
import Dashboard from './components/Dashboard';
import DeadCodePanel from './components/DeadCodePanel';
import GraphExplorer from './components/GraphExplorer';
import HitlReviewPanel from './components/HitlReviewPanel';
import OverviewPanel from './components/OverviewPanel';
import PRReviewPanel from './components/PRReviewPanel';
import RepoGroupManager from './components/RepoGroupManager';
import SearchView from './components/SearchView';
import TelemetryPanel from './components/TelemetryPanel';
import ToolWorkbench from './components/ToolWorkbench';
import { formatRoute, parseRoute, routeTitle, type Route } from './routing';
import { TAB_LABELS, TAB_ORDER, type Tab } from './tabs';

/** The view the address bar names; an empty or unknown hash is the Overview, the map, not one of the rooms. */
const readRoute = (): Route => parseRoute(window.location.hash);

const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(readRoute);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(() => readRoute().question);
  const activeTab = route.tab;

  // **The address bar is the source of truth for a view.** A reload, a shared link, Back, Forward and a hand-edited
  // hash all arrive as a hash change or a popstate; both read the hash again rather than trusting an event payload.
  useEffect(() => {
    const sync = (): void => {
      const next = readRoute();
      setRoute(next);
      setPendingQuestion(next.question);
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

  // **Every door writes the same route**: a nav button, an Overview lane, the command palette. The question travels
  // only on Ask, and a route the address bar already names adds no history entry.
  const navigate = useCallback((tab: Tab, question: string | null = null): void => {
    const next: Route = { tab, question: tab === 'ask' ? question : null };
    setRoute(next);
    setPendingQuestion(next.question);
    const hash = formatRoute(next);
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  }, []);

  const runCommand = (item: CommandItem): void => {
    setPaletteOpen(false);
    navigate(item.tab, item.question ?? null);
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
        {activeTab === 'overview' && <OverviewPanel onNavigate={navigate} />}
        {activeTab === 'graph' && <GraphExplorer />}
        {activeTab === 'search' && <SearchView />}
        {activeTab === 'dashboard' && <Dashboard />}
        {activeTab === 'architecture' && <ArchitecturePanel />}
        {activeTab === 'cross-repo' && <CrossRepoDashboard onNavigate={navigate} />}
        {activeTab === 'pr-review' && <PRReviewPanel />}
        {activeTab === 'ask' && (
          <AskPanel
            initialQuestion={pendingQuestion}
            onInitialQuestionUsed={clearPendingQuestion}
          />
        )}
        {activeTab === 'dead-code' && <DeadCodePanel />}
        {activeTab === 'tools' && <ToolWorkbench />}
        {activeTab === 'repo-groups' && <RepoGroupManager onNavigate={navigate} />}
        {activeTab === 'hitl-review' && <HitlReviewPanel />}
        {activeTab === 'telemetry' && <TelemetryPanel />}
      </main>
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onRun={runCommand} />}
    </div>
  );
};

export { TAB_LABELS, TAB_ORDER, type Tab };
export default App;
