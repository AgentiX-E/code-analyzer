// @code-analyzer/web — the address bar as a view: the open tab and, on Ask, the question
//
// **A view is a place, so the address bar carries it.** The shell reads its first tab — and, on Ask, the question
// to write into the composer — from `window.location.hash`, writes every navigation back as a history entry, and a
// reload or a shared link opens the same view. The route is a hash, so one static bundle is served from any path
// without a server rewrite, and Back/Forward move between visited views the way they move between pages.

import { TAB_LABELS, type Tab } from './tabs';

export interface Route {
  readonly tab: Tab;
  /** The question a deep link writes into the Ask composer; null on every other tab and when none was given. */
  readonly question: string | null;
}

export const DEFAULT_ROUTE: Route = { tab: 'overview', question: null };

/** The one title an open tab gives both the browser tab and a history entry. */
export function routeTitle(tab: Tab): string {
  return `${TAB_LABELS[tab]} · Code Analyzer`;
}

function isTab(value: string): value is Tab {
  return Object.prototype.hasOwnProperty.call(TAB_LABELS, value);
}

/**
 * Read a hash into a route. Anything that is not one of the thirteen tabs — an empty hash, an unknown name, a path
 * with extra segments — is the Overview; a `q` parameter is honoured only on Ask, and a blank one is no question.
 * `#/ask?q=…` and `#ask?q=…` parse the same.
 */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryAt = raw.indexOf('?');
  const path = (queryAt === -1 ? raw : raw.slice(0, queryAt)).replace(/^\/+|\/+$/gu, '');
  if (!isTab(path)) return DEFAULT_ROUTE;
  if (path !== 'ask') return { tab: path, question: null };
  const query = queryAt === -1 ? '' : raw.slice(queryAt + 1);
  const question = new URLSearchParams(query).get('q');
  if (question === null || question.trim() === '') return { tab: 'ask', question: null };
  return { tab: 'ask', question };
}

/**
 * Write a route as a hash. The question travels only on Ask and a blank one is dropped, so `parseRoute` of the
 * result is the route that was written.
 */
export function formatRoute(route: Route): string {
  const base = `#/${route.tab}`;
  const question = route.question;
  if (route.tab !== 'ask' || question === null || question.trim() === '') return base;
  return `${base}?${new URLSearchParams({ q: question }).toString()}`;
}
