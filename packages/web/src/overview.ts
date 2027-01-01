// @code-analyzer/web — the Overview's content and its small pure helpers
//
// The Overview is the first screen the product shows: six lanes (the user stories the capability register is
// grouped by), the pipeline an answer travels, and the live numbers the server reports. The copy is the product's
// own description of what it does; **no measurement, corpus or benchmark number lives here**, so the product can
// ship without carrying the evaluation side's vocabulary.
import type { HealthResponse, LanguageCount, ProjectInfo } from './api/client';
import type { Tab } from './tabs';

export interface CapabilityLane {
  readonly id: string;
  /** The user's ask, in the first person, as the register's section heading states it. */
  readonly ask: string;
  readonly title: string;
  readonly capabilities: readonly string[];
  /** The tab that does this work. */
  readonly tab: Tab;
  readonly action: string;
  /** Tabs a reader of this lane is likely to want next. */
  readonly related: readonly Tab[];
}

/**
 * Six lanes, one per user story. Each capability line is a promise the product keeps on a named surface; the lane's
 * button opens the tab that shows it, so the overview is a map rather than a brochure.
 */
export const CAPABILITY_LANES: readonly CapabilityLane[] = [
  {
    id: 'review',
    ask: 'As a developer opening a pull request, I want a review I can act on.',
    title: 'Review a pull request',
    capabilities: [
      'Five review lanes over one diff, each told what it is looking for',
      'Findings ranked so the first comment read is the most actionable',
      'Every comment quotes the code it is about, traceable to file, range and revision',
      'A review spends a stated budget and stops at a ceiling',
    ],
    tab: 'pr-review',
    action: 'Open PR Review',
    related: ['ask', 'hitl-review'],
  },
  {
    id: 'languages',
    ask: 'As a maintainer, I want the review to be right about my language.',
    title: 'Right about my language',
    capabilities: [
      '33 language providers, 11 of them with a per-language defect checklist',
      'A name in a type position is a dependency (Java, Python, Kotlin)',
      'A Kotlin parameter type resolves the call across files',
      'A Groovy property access or a GString interpolation is a real call edge',
    ],
    tab: 'search',
    action: 'Open Search',
    related: ['graph', 'architecture'],
  },
  {
    id: 'surfaces',
    ask: 'As an agent, I want one answer from whichever surface I ask.',
    title: 'One answer from every surface',
    capabilities: [
      '63 MCP tools behind one registry and one context',
      'Index a checkout, then ask where a token is parsed',
      'The CLI, the HTTP API, the browser and the MCP server read the same graph',
      'A human reviews, annotates and closes a task without leaving the browser',
    ],
    tab: 'ask',
    action: 'Open Ask',
    related: ['learn', 'tools', 'graph', 'hitl-review'],
  },
  {
    id: 'platform',
    ask: 'As a platform owner, I want several repositories and several languages.',
    title: 'Many repositories, many languages',
    capabilities: [
      'Cross-repository impact from a real workspace',
      'A question across two repositories and three languages is answered in one pass',
      'Incremental re-index: a push re-scans only the files it changed',
      'An architecture map pinned to reopenable locators',
    ],
    tab: 'cross-repo',
    action: 'Open Cross-Repo',
    related: ['architecture', 'repo-groups'],
  },
  {
    id: 'security',
    ask: 'As a security owner, I want to know what the code exposes.',
    title: 'Know what the code exposes',
    capabilities: [
      'Dead code and unreachable functions, with the root that keeps each name alive',
      'Published API and tests counted as roots only when the caller says so',
      'Taint tracked across HTTP links between services',
      'Every finding names the file, line and reason a reader can check',
    ],
    tab: 'dead-code',
    action: 'Open Dead Code',
    related: ['dashboard'],
  },
  {
    id: 'evidence',
    ask: 'As a researcher, I want every answer to be checkable.',
    title: 'Every answer is checkable',
    capabilities: [
      'Every MCP tool the server exposes, runnable from the browser with its own arguments',
      'A tool reply is shown as it arrived, not summarised away',
      'The server hands a store-backed tool its own indexed graph',
      'A question and its answer stay on the screen beside each other',
    ],
    tab: 'tools',
    action: 'Open the Tool Workbench',
    related: ['dashboard', 'telemetry'],
  },
];

export interface PipelineStage {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly tab: Tab;
}

/** The path a file takes to become an answer. Every stage opens the tab that shows it. */
export const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    id: 'index',
    label: 'Index',
    detail: 'Parse every file with its language provider',
    tab: 'dashboard',
  },
  {
    id: 'graph',
    label: 'Graph store',
    detail: 'Nodes, edges and call sites in one store',
    tab: 'graph',
  },
  {
    id: 'architecture',
    label: 'Architecture map',
    detail: 'Subsystems, layers and boundaries',
    tab: 'architecture',
  },
  {
    id: 'question',
    label: 'Question',
    detail: 'Natural-language answers over the graph',
    tab: 'ask',
  },
  {
    id: 'review',
    label: 'Review',
    detail: 'Findings on a diff, quoted and ranked',
    tab: 'pr-review',
  },
  {
    id: 'dead-code',
    label: 'Dead code',
    detail: 'What no root can reach, and why',
    tab: 'dead-code',
  },
  {
    id: 'tools',
    label: 'MCP tools',
    detail: 'Every tool the server exposes, called here',
    tab: 'tools',
  },
];

export interface QuickAction {
  readonly label: string;
  readonly tab: Tab;
}

/** The six things a reader opens the product to do, each one click from the first screen. */
export const QUICK_ACTIONS: readonly QuickAction[] = [
  { label: 'Search symbols', tab: 'search' },
  { label: 'Ask a question', tab: 'ask' },
  { label: 'Review a diff', tab: 'pr-review' },
  { label: 'Find dead code', tab: 'dead-code' },
  { label: 'Browse the graph', tab: 'graph' },
  { label: 'Run a tool', tab: 'tools' },
];

export type ServerState = 'checking' | 'online' | 'degraded' | 'offline';

/**
 * The server's state as the first screen states it.
 *
 * **A failed request outranks a stale answer**: the hook keeps the last successful payload when a later poll fails,
 * so a payload on hand does not mean the server is answering now. `unhealthy` is reported as offline for the same
 * reason it is reported at all — the tile beside it is about whether the process can answer.
 */
export function serverState(
  health: HealthResponse | null,
  loading: boolean,
  error: string | null,
): ServerState {
  if (error !== null) return 'offline';
  if (loading) return 'checking';
  if (health === null) return 'offline';
  if (health.status === 'ok') return 'online';
  if (health.status === 'degraded') return 'degraded';
  return 'offline';
}

/** Uptime from milliseconds, at the largest two units that fit: `45s`, `12m`, `3h 5m`, `2d 4h`. */
export function formatUptime(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/**
 * A count with thousands separators, written rather than formatted by the runtime's default locale.
 *
 * **`toLocaleString()` reads the host's locale**, so the same number renders as `1,247` on one machine and
 * `1 247` on another and a screenshot test disagrees with the browser it was taken from. Grouping by threes is the
 * page's one convention and it is written down here.
 */
export function formatCount(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
}

/** One lane as a filter leaves it: the lane and only the capabilities that matched, in declaration order. */
export interface MatchedLane {
  readonly lane: CapabilityLane;
  readonly capabilities: readonly string[];
}

/**
 * The six lanes narrowed by what the reader typed into the first screen's filter.
 *
 * **A blank query returns every lane whole**, and a non-blank one survives only when at least one of its
 * capabilities contains the text, case-insensitively, carrying only the lines that matched. A lane with nothing
 * to show is dropped rather than drawn empty, so the count above the grid is the number of lanes on screen.
 */
export function filterCapabilityLanes(query: string): readonly MatchedLane[] {
  const needle = query.trim().toLowerCase();
  if (needle === '')
    return CAPABILITY_LANES.map((lane) => ({ lane, capabilities: lane.capabilities }));
  const matched: MatchedLane[] = [];
  for (const lane of CAPABILITY_LANES) {
    const capabilities = lane.capabilities.filter((capability) =>
      capability.toLowerCase().includes(needle),
    );
    if (capabilities.length > 0) matched.push({ lane, capabilities });
  }
  return matched;
}

/** One indexed project as the first screen draws it, with a bar that is its share of the largest index. */
export interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly nodes: number;
  readonly edges: number;
  readonly files: number;
  /** Real per-language node counts the server recorded, in the order it reported them. */
  readonly languages: readonly LanguageCount[];
  /** A one-line rendering of those counts, or '' when the server reported no languages. */
  readonly languageLabel: string;
  /** Node share in whole percent against the largest project, 0–100; every bar is 0 when nothing is counted. */
  readonly share: number;
}

/**
 * The projects `list_projects` reports, each with counts the screen can print and a bar measured against the
 * largest index in the list. A project the server reported without a count reads `0` in that column — the server
 * sent no number, and the bar only claims what the counts say.
 */
export function projectRows(projects: readonly ProjectInfo[]): readonly ProjectRow[] {
  const largest = projects.reduce((max, project) => Math.max(max, project.nodeCount ?? 0), 0);
  return projects.map((project) => {
    const nodes = project.nodeCount ?? 0;
    const languages = project.languages ?? [];
    return {
      id: project.id,
      name: project.name,
      status: project.status,
      nodes,
      edges: project.edgeCount ?? 0,
      files: project.fileCount ?? 0,
      languages,
      languageLabel: languages.map((entry) => `${entry.language} ${entry.nodeCount}`).join(' · '),
      share: largest > 0 ? Math.round((nodes / largest) * 100) : 0,
    };
  });
}

/** Narrow indexed repositories to those whose recorded languages contain `lang`, case-insensitively. */
export function filterProjectRows(
  rows: readonly ProjectRow[],
  lang: string | null | undefined,
): readonly ProjectRow[] {
  const needle = (lang ?? '').trim().toLowerCase();
  if (needle === '') return rows;
  return rows.filter((row) =>
    row.languages.some((entry) => entry.language.toLowerCase() === needle),
  );
}
