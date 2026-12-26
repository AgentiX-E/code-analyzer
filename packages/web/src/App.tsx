import React, { useState } from 'react';

import ArchitecturePanel from './components/ArchitecturePanel';
import AskPanel from './components/AskPanel';
import CrossRepoDashboard from './components/CrossRepoDashboard';
import Dashboard from './components/Dashboard';
import DeadCodePanel from './components/DeadCodePanel';
import GraphExplorer from './components/GraphExplorer';
import HitlReviewPanel from './components/HitlReviewPanel';
import PRReviewPanel from './components/PRReviewPanel';
import RepoGroupManager from './components/RepoGroupManager';
import SearchView from './components/SearchView';
import ToolWorkbench from './components/ToolWorkbench';

type Tab =
  | 'graph'
  | 'search'
  | 'dashboard'
  | 'architecture'
  | 'cross-repo'
  | 'pr-review'
  | 'ask'
  | 'dead-code'
  | 'tools'
  | 'repo-groups'
  | 'hitl-review';

const TAB_LABELS: Record<Tab, string> = {
  graph: 'Graph',
  search: 'Search',
  dashboard: 'Dashboard',
  architecture: 'Architecture',
  'cross-repo': 'Cross-Repo',
  'pr-review': 'PR Review',
  ask: 'Ask',
  'dead-code': 'Dead Code',
  tools: 'Tools',
  'repo-groups': 'Repo Groups',
  'hitl-review': 'HITL Review',
};

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('graph');

  return (
    <div className="app">
      <header className="app-header">
        <h1>Code Analyzer</h1>
        <nav className="tab-nav">
          {(Object.keys(TAB_LABELS) as Tab[]).map((tab) => (
            <button
              key={tab}
              className={activeTab === tab ? 'active' : ''}
              onClick={() => setActiveTab(tab)}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </nav>
      </header>
      <main className="app-main">
        {activeTab === 'graph' && <GraphExplorer />}
        {activeTab === 'search' && <SearchView />}
        {activeTab === 'dashboard' && <Dashboard />}
        {activeTab === 'architecture' && <ArchitecturePanel />}
        {activeTab === 'cross-repo' && <CrossRepoDashboard />}
        {activeTab === 'pr-review' && <PRReviewPanel />}
        {activeTab === 'ask' && <AskPanel />}
        {activeTab === 'dead-code' && <DeadCodePanel />}
        {activeTab === 'tools' && <ToolWorkbench />}
        {activeTab === 'repo-groups' && <RepoGroupManager />}
        {activeTab === 'hitl-review' && <HitlReviewPanel />}
      </main>
    </div>
  );
};

export default App;
