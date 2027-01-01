// @code-analyzer/web — the address bar as a view: the tab, and every filter that narrows what the tab shows
//
// **A view is a place, so the address bar carries it.** The shell reads its first tab — and the parameters that
// narrow a view: the question, its two switches and the repository it is pinned to on Ask, the query and type
// filter of Search, the language
// filter of the Dead Code record, the task selected on the HITL Review surface, the catalog filter and the tool
// selected in the Tool Workbench, the capability filter of the Overview, the repository the Graph is scoped to and
// the node inspected in it, the repository, reader persona and open step of the Learn tour, the name/attribute/value
// row of Telemetry, the severity chips of PR Review, the cross-repository question and
// the repository group selected in Repo Groups, the language narrowing the Overview's indexed repositories, and
// the JSON recipe of the tool selected in Tools — from
// `window.location.hash`, writes every navigation back as a
// history entry, and a reload or a shared link opens the same view narrowed the same way. The route is a hash, so
// one static bundle is served from any path without a server rewrite, and Back/Forward move between visited views
// the way they move between pages.
//
// **One table says which keys a tab owns.** `TAB_PARAMS` is read by both `parseRoute` and `formatRoute`, so a
// tab cannot read a key the hash never writes or write a key it never reads; a foreign key in a shared link is
// dropped rather than carried into another tab, and a blank value is no value.

import { TAB_LABELS, type Tab } from './tabs';

/** A tab's own parameters: the keys it honours, each present only when non-blank. */
export type RouteParams = Readonly<Record<string, string>>;

export interface Route {
  readonly tab: Tab;
  /** Only the parameters this tab honours; empty on a bare tab. */
  readonly params: RouteParams;
}

/** The parameters each tab owns, in the order a hash writes them. The one declaration parse and format share. */
export const TAB_PARAMS: Readonly<Record<Tab, readonly string[]>> = {
  overview: ['filter', 'lang'],
  graph: ['project', 'node'],
  search: ['q', 'type'],
  dashboard: [],
  architecture: [],
  'cross-repo': ['q'],
  'pr-review': ['severity'],
  ask: ['q', 'scope', 'evidence', 'project'],
  learn: ['project', 'persona', 'step'],
  'dead-code': ['lang'],
  tools: ['tool', 'filter', 'args'],
  'repo-groups': ['group'],
  'hitl-review': ['task'],
  telemetry: ['name', 'attr', 'value'],
};

export const DEFAULT_ROUTE: Route = { tab: 'overview', params: {} };

/** The one title an open tab gives both the browser tab and a history entry. */
export function routeTitle(tab: Tab): string {
  return `${TAB_LABELS[tab]} · Code Analyzer`;
}

function isTab(value: string): value is Tab {
  return Object.prototype.hasOwnProperty.call(TAB_LABELS, value);
}

/** One parameter as a route reads it: an absent or blank value is no value. */
function readParam(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  if (value === null || value.trim() === '') return null;
  return value;
}

/** A value as a hash writes it: null, undefined and blank are omitted, so the round trip is exact. */
function isWritten(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim() !== '';
}

/**
 * Keep one tab's own non-blank parameters from a map of candidates, in the tab's declared key order. The shell
 * builds the parameters of a filter change through this, so a key the tab does not own is never written.
 */
export function buildParams(
  tab: Tab,
  values: Readonly<Record<string, string | null | undefined>>,
): RouteParams {
  const params: Record<string, string> = {};
  for (const key of TAB_PARAMS[tab]) {
    const value = values[key];
    if (isWritten(value)) params[key] = value;
  }
  return params;
}

/**
 * Read a hash into a route. Anything that is not one of the fourteen tabs — an empty hash, an unknown name, a path
 * with extra segments — is the Overview. A tab reads only the keys `TAB_PARAMS` gives it: `q`, `scope`,
 * `evidence` and `project` on Ask are the question, its two switches and the repository the question is pinned
 * to, `q` and `type` on Search are the query and the type
 * filter, `project`, `persona` and `step` on Learn are the toured repository, the reader persona and the open step,
 * `lang` on Dead Code is the language,
 * `project` and `node` on Graph are the repository it is scoped to and the node inspected in it, `task` on HITL
 * Review is the selected review task,
 * `tool`, `filter` and `args` on Tools are the selected tool, the catalog filter and the JSON recipe that tool
 * would be run with, `filter` and `lang` on Overview are the capability filter and the language narrowing the
 * indexed repositories, `q` on Cross-Repo is the question across
 * repositories, `group` on Repo Groups is the selected repository group, `name`/`attr`/`value` on Telemetry are
 * the filter row, `severity` on PR Review is the severity chip; a blank value is no value and a key
 * belonging to another tab is dropped. `#/ask?q=…` and `#ask?q=…` parse the same.
 */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryAt = raw.indexOf('?');
  const path = (queryAt === -1 ? raw : raw.slice(0, queryAt)).replace(/^\/+|\/+$/gu, '');
  if (!isTab(path)) return DEFAULT_ROUTE;
  if (queryAt === -1) return { tab: path, params: {} };
  const given = new URLSearchParams(raw.slice(queryAt + 1));
  const params: Record<string, string> = {};
  for (const key of TAB_PARAMS[path]) {
    const value = readParam(given, key);
    if (value !== null) params[key] = value;
  }
  return { tab: path, params };
}

/**
 * Write a route as a hash. A tab writes only the parameters it honours and drops a blank one, so `parseRoute` of
 * the result is the route that was written.
 */
export function formatRoute(route: Route): string {
  const base = `#/${route.tab}`;
  const query = new URLSearchParams();
  for (const key of TAB_PARAMS[route.tab]) {
    const value = route.params[key];
    if (isWritten(value)) query.set(key, value);
  }
  const serialized = query.toString();
  return serialized === '' ? base : `${base}?${serialized}`;
}
