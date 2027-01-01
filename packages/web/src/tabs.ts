// @code-analyzer/web — the tab table
//
// **One ordered table of tabs, so the navigation and the panels agree on what exists.** The Overview tab draws a
// button for every place a reader can go; a second list of tab names beside the first would be a second source of
// truth that goes stale the round after a tab is added. `Tab` is derived from this table, so a label without a
// panel is a type error rather than a button that does nothing.

export const TAB_LABELS = {
  overview: 'Overview',
  graph: 'Graph',
  search: 'Search',
  dashboard: 'Dashboard',
  architecture: 'Architecture',
  'cross-repo': 'Cross-Repo',
  'pr-review': 'PR Review',
  ask: 'Ask',
  learn: 'Learn',
  'dead-code': 'Dead Code',
  tools: 'Tools',
  'repo-groups': 'Repo Groups',
  'hitl-review': 'HITL Review',
  telemetry: 'Telemetry',
} as const;

export type Tab = keyof typeof TAB_LABELS;

/** The order the navigation renders, with the first screen first. */
export const TAB_ORDER: readonly Tab[] = [
  'overview',
  'graph',
  'search',
  'dashboard',
  'architecture',
  'cross-repo',
  'pr-review',
  'ask',
  'learn',
  'dead-code',
  'tools',
  'repo-groups',
  'hitl-review',
  'telemetry',
];
