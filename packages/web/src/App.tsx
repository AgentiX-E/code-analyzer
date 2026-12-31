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
import { TAB_LABELS, TAB_ORDER, type Tab } from './tabs';

/** The shell opens on the Overview: the first screen is the map, not one of the rooms. */
const DEFAULT_TAB: Tab = 'overview';

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>(DEFAULT_TAB);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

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

  const runCommand = (item: CommandItem): void => {
    setPaletteOpen(false);
    setPendingQuestion(item.question ?? null);
    setActiveTab(item.tab);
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
              onClick={() => setActiveTab(tab)}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </nav>
      </header>
      <main className="app-main">
        {activeTab === 'overview' && <OverviewPanel onNavigate={setActiveTab} />}
        {activeTab === 'graph' && <GraphExplorer />}
        {activeTab === 'search' && <SearchView />}
        {activeTab === 'dashboard' && <Dashboard />}
        {activeTab === 'architecture' && <ArchitecturePanel />}
        {activeTab === 'cross-repo' && <CrossRepoDashboard onNavigate={setActiveTab} />}
        {activeTab === 'pr-review' && <PRReviewPanel />}
        {activeTab === 'ask' && (
          <AskPanel
            initialQuestion={pendingQuestion}
            onInitialQuestionUsed={clearPendingQuestion}
          />
        )}
        {activeTab === 'dead-code' && <DeadCodePanel />}
        {activeTab === 'tools' && <ToolWorkbench />}
        {activeTab === 'repo-groups' && <RepoGroupManager onNavigate={setActiveTab} />}
        {activeTab === 'hitl-review' && <HitlReviewPanel />}
        {activeTab === 'telemetry' && <TelemetryPanel />}
      </main>
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onRun={runCommand} />}
    </div>
  );
};

export { TAB_LABELS, TAB_ORDER, type Tab };
export default App;
