// @code-analyzer/web — the address-bar route tests
import { describe, expect, it } from 'vitest';

import { DEFAULT_ROUTE, formatRoute, parseRoute, routeTitle, type Route } from '../routing';
import { TAB_ORDER } from '../tabs';

describe('parseRoute', () => {
  it('answers the Overview for an empty, bare or unknown hash', () => {
    expect(parseRoute('')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/not-a-tab')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/ask/extra')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('not-a-tab')).toEqual(DEFAULT_ROUTE);
    expect(DEFAULT_ROUTE).toEqual({ tab: 'overview', question: null });
  });

  it('reads every tab name, with or without its leading slash', () => {
    for (const tab of TAB_ORDER) {
      expect(parseRoute(`#/${tab}`)).toEqual({ tab, question: null });
      expect(parseRoute(`#${tab}`)).toEqual({ tab, question: null });
    }
  });

  it('honours a q parameter only on Ask, and treats a blank one as no question', () => {
    expect(parseRoute('#/dead-code?q=hello')).toEqual({ tab: 'dead-code', question: null });
    expect(parseRoute('#/ask')).toEqual({ tab: 'ask', question: null });
    expect(parseRoute('#ask')).toEqual({ tab: 'ask', question: null });
    expect(parseRoute('#/ask?q=')).toEqual({ tab: 'ask', question: null });
    expect(parseRoute('#/ask?q=%20%20')).toEqual({ tab: 'ask', question: null });
    expect(parseRoute('#/ask?x=1')).toEqual({ tab: 'ask', question: null });
  });

  it('decodes the question a shared link carries', () => {
    expect(parseRoute('#/ask?q=How+is+the+session+token+parsed%3F')).toEqual({
      tab: 'ask',
      question: 'How is the session token parsed?',
    });
    expect(parseRoute('#/ask?x=1&q=a%2Bb')).toEqual({ tab: 'ask', question: 'a+b' });
  });
});

describe('formatRoute', () => {
  it('writes the tab, and drops a question that is not Ask or is blank', () => {
    expect(formatRoute({ tab: 'overview', question: null })).toBe('#/overview');
    expect(formatRoute({ tab: 'dead-code', question: null })).toBe('#/dead-code');
    expect(formatRoute({ tab: 'dead-code', question: 'dropped' })).toBe('#/dead-code');
    expect(formatRoute({ tab: 'ask', question: null })).toBe('#/ask');
    expect(formatRoute({ tab: 'ask', question: '' })).toBe('#/ask');
    expect(formatRoute({ tab: 'ask', question: '   ' })).toBe('#/ask');
  });

  it('encodes a question so the URLSearchParams round trip survives', () => {
    expect(formatRoute({ tab: 'ask', question: 'How is the session token parsed?' })).toBe(
      '#/ask?q=How+is+the+session+token+parsed%3F',
    );
  });

  it('round-trips every tab and a question with reserved characters', () => {
    for (const tab of TAB_ORDER) {
      const route: Route = { tab, question: null };
      expect(parseRoute(formatRoute(route))).toEqual(route);
    }
    const question = 'a+b=c&d?e';
    const route: Route = { tab: 'ask', question };
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});

describe('routeTitle', () => {
  it('names the tab, a middle dot and the product', () => {
    expect(routeTitle('overview')).toBe('Overview · Code Analyzer');
    expect(routeTitle('dead-code')).toBe('Dead Code · Code Analyzer');
    expect(routeTitle('ask')).toBe('Ask · Code Analyzer');
    expect(routeTitle('telemetry')).toBe('Telemetry · Code Analyzer');
  });
});
