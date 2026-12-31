// @code-analyzer/web — the address bar as a view: the tab, the question, and the filters that narrow a view
//
// **A view is a place, so the address bar carries it.** The shell reads its first tab — and the parameters that
// narrow a view: the question written into the Ask composer, the query and type filter of Search, the language
// filter of the Dead Code record — from `window.location.hash`, writes every navigation back as a history entry,
// and a reload or a shared link opens the same view. The route is a hash, so one static bundle is served from any
// path without a server rewrite, and Back/Forward move between visited views the way they move between pages.
// Only the parameters a tab honours are read and written: a foreign key in a shared link is dropped rather than
// carried into another tab.

import { TAB_LABELS, type Tab } from './tabs';

export interface Route {
  readonly tab: Tab;
  /** Ask: the question a deep link writes into the composer; null on every other tab and when none was given. */
  readonly question: string | null;
  /** Search: the text typed into the search box; null on every other tab. */
  readonly query: string | null;
  /** Search: the selected type filter (`function`, `class`, …); null means every type. */
  readonly type: string | null;
  /** Dead Code: the selected language of the published record; null means every language. */
  readonly language: string | null;
}

export const DEFAULT_ROUTE: Route = {
  tab: 'overview',
  question: null,
  query: null,
  type: null,
  language: null,
};

/** The one title an open tab gives both the browser tab and a history entry. */
export function routeTitle(tab: Tab): string {
  return `${TAB_LABELS[tab]} · Code Analyzer`;
}

function isTab(value: string): value is Tab {
  return Object.prototype.hasOwnProperty.call(TAB_LABELS, value);
}

/** A route with no narrowing parameter set, for the tabs that carry none and for every fallback. */
function bare(tab: Tab): Route {
  return { tab, question: null, query: null, type: null, language: null };
}

/** One parameter as a route reads it: an absent or blank value is no value. */
function readParam(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  if (value === null || value.trim() === '') return null;
  return value;
}

/** A route field as a hash writes it: a null or blank field is omitted so the round trip is exact. */
function isWritten(value: string | null): value is string {
  return value !== null && value.trim() !== '';
}

/**
 * Read a hash into a route. Anything that is not one of the thirteen tabs — an empty hash, an unknown name, a path
 * with extra segments — is the Overview. Each tab reads only its own parameters: `q` on Ask is the question, `q`
 * and `type` on Search are the query and the type filter, `lang` on Dead Code is the language; a blank value is
 * no value and a key belonging to another tab is dropped. `#/ask?q=…` and `#ask?q=…` parse the same.
 */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryAt = raw.indexOf('?');
  const path = (queryAt === -1 ? raw : raw.slice(0, queryAt)).replace(/^\/+|\/+$/gu, '');
  if (!isTab(path)) return DEFAULT_ROUTE;
  if (queryAt === -1) return bare(path);
  const params = new URLSearchParams(raw.slice(queryAt + 1));
  if (path === 'ask') return { ...bare('ask'), question: readParam(params, 'q') };
  if (path === 'search') {
    return { ...bare('search'), query: readParam(params, 'q'), type: readParam(params, 'type') };
  }
  if (path === 'dead-code') return { ...bare('dead-code'), language: readParam(params, 'lang') };
  return bare(path);
}

/**
 * Write a route as a hash. A tab writes only the parameters it honours and drops a blank one, so `parseRoute` of
 * the result is the route that was written.
 */
export function formatRoute(route: Route): string {
  const base = `#/${route.tab}`;
  const params = new URLSearchParams();
  if (route.tab === 'ask' && isWritten(route.question)) params.set('q', route.question);
  if (route.tab === 'search') {
    if (isWritten(route.query)) params.set('q', route.query);
    if (isWritten(route.type)) params.set('type', route.type);
  }
  if (route.tab === 'dead-code' && isWritten(route.language)) params.set('lang', route.language);
  const query = params.toString();
  return query === '' ? base : `${base}?${query}`;
}
