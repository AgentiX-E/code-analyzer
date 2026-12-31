// @code-analyzer/web — the address-bar route tests
import { describe, expect, it } from 'vitest';

import { DEFAULT_ROUTE, formatRoute, parseRoute, routeTitle, type Route } from '../routing';
import { TAB_ORDER, type Tab } from '../tabs';

const at = (tab: Tab): Route => ({ tab, question: null, query: null, type: null, language: null });

describe('parseRoute', () => {
  it('answers the Overview for an empty, bare or unknown hash', () => {
    expect(parseRoute('')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/not-a-tab')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/ask/extra')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('not-a-tab')).toEqual(DEFAULT_ROUTE);
    expect(DEFAULT_ROUTE).toEqual(at('overview'));
  });

  it('reads every tab name, with or without its leading slash', () => {
    for (const tab of TAB_ORDER) {
      expect(parseRoute(`#/${tab}`)).toEqual(at(tab));
      expect(parseRoute(`#${tab}`)).toEqual(at(tab));
    }
  });

  it('reads only the parameters a tab honours and drops a key belonging to another tab', () => {
    expect(parseRoute('#/ask?q=hello&type=function&lang=java')).toEqual({
      ...at('ask'),
      question: 'hello',
    });
    expect(parseRoute('#/search?q=order&type=function&lang=java')).toEqual({
      ...at('search'),
      query: 'order',
      type: 'function',
    });
    expect(parseRoute('#/dead-code?lang=java&q=order&type=function')).toEqual({
      ...at('dead-code'),
      language: 'java',
    });
    expect(parseRoute('#/graph?q=order&lang=java')).toEqual(at('graph'));
    expect(parseRoute('#/telemetry?x=1')).toEqual(at('telemetry'));
  });

  it('treats a blank parameter as no parameter', () => {
    expect(parseRoute('#/ask')).toEqual(at('ask'));
    expect(parseRoute('#ask')).toEqual(at('ask'));
    expect(parseRoute('#/ask?q=')).toEqual(at('ask'));
    expect(parseRoute('#/ask?q=%20%20')).toEqual(at('ask'));
    expect(parseRoute('#/ask?x=1')).toEqual(at('ask'));
    expect(parseRoute('#/search?q=&type=%20')).toEqual(at('search'));
    expect(parseRoute('#/search?q=%20&type=class')).toEqual({ ...at('search'), type: 'class' });
    expect(parseRoute('#/dead-code?lang=')).toEqual(at('dead-code'));
    expect(parseRoute('#/dead-code?lang=%09')).toEqual(at('dead-code'));
  });

  it('decodes the question, query and language a shared link carries', () => {
    expect(parseRoute('#/ask?q=How+is+the+session+token+parsed%3F')).toEqual({
      ...at('ask'),
      question: 'How is the session token parsed?',
    });
    expect(parseRoute('#/ask?x=1&q=a%2Bb')).toEqual({ ...at('ask'), question: 'a+b' });
    expect(parseRoute('#/search?q=create+order&type=function')).toEqual({
      ...at('search'),
      query: 'create order',
      type: 'function',
    });
    expect(parseRoute('#/dead-code?lang=java')).toEqual({ ...at('dead-code'), language: 'java' });
  });
});

describe('formatRoute', () => {
  it('writes the tab and drops a parameter the tab does not honour or that is blank', () => {
    expect(formatRoute(at('overview'))).toBe('#/overview');
    expect(formatRoute({ ...at('overview'), question: 'q', query: 'q', type: 'class' })).toBe(
      '#/overview',
    );
    expect(formatRoute({ ...at('dead-code'), question: 'dropped' })).toBe('#/dead-code');
    expect(formatRoute({ ...at('dead-code'), language: 'java' })).toBe('#/dead-code?lang=java');
    expect(formatRoute({ ...at('dead-code'), language: '   ' })).toBe('#/dead-code');
    expect(formatRoute(at('ask'))).toBe('#/ask');
    expect(formatRoute({ ...at('ask'), question: '' })).toBe('#/ask');
    expect(formatRoute({ ...at('ask'), question: '   ' })).toBe('#/ask');
    expect(formatRoute(at('search'))).toBe('#/search');
    expect(formatRoute({ ...at('search'), query: '   ', type: '' })).toBe('#/search');
    expect(formatRoute({ ...at('search'), query: 'order' })).toBe('#/search?q=order');
    expect(formatRoute({ ...at('search'), type: 'function' })).toBe('#/search?type=function');
    expect(formatRoute({ ...at('search'), query: 'order', type: 'function' })).toBe(
      '#/search?q=order&type=function',
    );
  });

  it('encodes a question so the URLSearchParams round trip survives', () => {
    expect(formatRoute({ ...at('ask'), question: 'How is the session token parsed?' })).toBe(
      '#/ask?q=How+is+the+session+token+parsed%3F',
    );
    expect(formatRoute({ ...at('search'), query: 'create order', type: 'class' })).toBe(
      '#/search?q=create+order&type=class',
    );
  });

  it('round-trips every tab and every parameter with reserved characters', () => {
    for (const tab of TAB_ORDER) {
      const route = at(tab);
      expect(parseRoute(formatRoute(route))).toEqual(route);
    }
    const routes: Route[] = [
      { ...at('ask'), question: 'a+b=c&d?e' },
      { ...at('search'), query: 'a+b=c&d?e', type: 'function' },
      { ...at('search'), query: 'only a query' },
      { ...at('search'), type: 'interface' },
      { ...at('dead-code'), language: 'java' },
    ];
    for (const route of routes) {
      expect(parseRoute(formatRoute(route))).toEqual(route);
    }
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
