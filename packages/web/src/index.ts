// @code-analyzer/web — Package entry point
// Exports API client, hooks, and components for use as a library or standalone app.

export * from './api/client';
export * from './hooks';
export { default as App } from './App';
export { default as GraphExplorer } from './components/GraphExplorer';
export { default as SearchView } from './components/SearchView';
export { default as Dashboard } from './components/Dashboard';
export { default as CrossRepoDashboard } from './components/CrossRepoDashboard';
export { default as PRReviewPanel } from './components/PRReviewPanel';
export { default as RepoGroupManager } from './components/RepoGroupManager';
export { default as AskPanel } from './components/AskPanel';
export { default as DeadCodePanel } from './components/DeadCodePanel';
export { default as ToolWorkbench } from './components/ToolWorkbench';
export { default as OverviewPanel } from './components/OverviewPanel';
export { default as LearnPanel } from './components/LearnPanel';
export { default as Onboarding } from './components/Onboarding';
export { TAB_LABELS, TAB_ORDER, type Tab } from './tabs';
export {
  CAPABILITY_LANES,
  PIPELINE_STAGES,
  QUICK_ACTIONS,
  formatCount,
  formatUptime,
  serverState,
  type CapabilityLane,
  type PipelineStage,
  type QuickAction,
  type ServerState,
} from './overview';
