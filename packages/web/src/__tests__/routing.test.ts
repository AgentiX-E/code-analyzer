// @code-analyzer/web — the address-bar route tests
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ROUTE,
  TAB_PARAMS,
  buildParams,
  formatRoute,
  parseRoute,
  routeTitle,
  type Route,
} from '../routing';
import { TAB_ORDER, type Tab } from '../tabs';

const at = (tab: Tab): Route => ({ tab, params: {} });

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
      expect(TAB_PARAMS[tab]).toBeDefined();
      expect(parseRoute(`#/${tab}`)).toEqual(at(tab));
      expect(parseRoute(`#${tab}`)).toEqual(at(tab));
    }
  });

  it('reads only the parameters a tab honours and drops a key belonging to another tab', () => {
    expect(parseRoute('#/ask?q=hello&type=function&lang=java&severity=high&name=x')).toEqual({
      tab: 'ask',
      params: { q: 'hello' },
    });
    expect(
      parseRoute('#/ask?q=hello&scope=workspace&evidence=1&type=function&lang=java&name=x'),
    ).toEqual({
      tab: 'ask',
      params: { q: 'hello', scope: 'workspace', evidence: '1' },
    });
    expect(
      parseRoute('#/ask?project=landing&q=hello&scope=workspace&evidence=1&type=function'),
    ).toEqual({
      tab: 'ask',
      params: { q: 'hello', scope: 'workspace', evidence: '1', project: 'landing' },
    });
    expect(parseRoute('#/search?q=order&type=function&lang=java&name=x')).toEqual({
      tab: 'search',
      params: { q: 'order', type: 'function' },
    });
    expect(parseRoute('#/dead-code?lang=java&q=order&type=function')).toEqual({
      tab: 'dead-code',
      params: { lang: 'java' },
    });
    expect(
      parseRoute('#/telemetry?name=mcp.tool&attr=deployment.environment&value=fixture'),
    ).toEqual({
      tab: 'telemetry',
      params: { name: 'mcp.tool', attr: 'deployment.environment', value: 'fixture' },
    });
    expect(parseRoute('#/pr-review?severity=high&q=order&lang=java')).toEqual({
      tab: 'pr-review',
      params: { severity: 'high' },
    });
    expect(parseRoute('#/hitl-review?task=task-2&q=order&lang=java&severity=high')).toEqual({
      tab: 'hitl-review',
      params: { task: 'task-2' },
    });
    expect(parseRoute('#/tools?tool=review_pr&q=order&lang=java&severity=high')).toEqual({
      tab: 'tools',
      params: { tool: 'review_pr' },
    });
    expect(parseRoute('#/tools?filter=graph&tool=review_pr&q=order&lang=java')).toEqual({
      tab: 'tools',
      params: { tool: 'review_pr', filter: 'graph' },
    });
    expect(
      parseRoute(
        '#/tools?args=%7B%22query%22%3A%22order%22%7D&tool=search_graph&filter=search&q=order',
      ),
    ).toEqual({
      tab: 'tools',
      params: { tool: 'search_graph', filter: 'search', args: '{"query":"order"}' },
    });
    expect(parseRoute('#/overview?filter=kotlin&q=order&tool=review_pr')).toEqual({
      tab: 'overview',
      params: { filter: 'kotlin' },
    });
    expect(parseRoute('#/overview?filter=kotlin&lang=java&q=order&tool=review_pr')).toEqual({
      tab: 'overview',
      params: { filter: 'kotlin', lang: 'java' },
    });
    expect(parseRoute('#/overview?q=order&severity=high')).toEqual(at('overview'));
    expect(parseRoute('#/graph?q=order&lang=java&severity=high')).toEqual(at('graph'));
    expect(parseRoute('#/graph?project=landing&q=order&tool=review_pr')).toEqual({
      tab: 'graph',
      params: { project: 'landing' },
    });
    expect(parseRoute('#/graph?project=landing&node=OrderService&q=order&tool=review_pr')).toEqual({
      tab: 'graph',
      params: { project: 'landing', node: 'OrderService' },
    });
    expect(parseRoute('#/graph?node=OrderService&filter=kotlin')).toEqual({
      tab: 'graph',
      params: { node: 'OrderService' },
    });
    expect(parseRoute('#/cross-repo?q=order&lang=java&group=g1')).toEqual({
      tab: 'cross-repo',
      params: { q: 'order' },
    });
    expect(parseRoute('#/repo-groups?group=g1&q=order&tool=review_pr')).toEqual({
      tab: 'repo-groups',
      params: { group: 'g1' },
    });
  });

  it('treats a blank parameter as no parameter', () => {
    expect(parseRoute('#/ask')).toEqual(at('ask'));
    expect(parseRoute('#ask')).toEqual(at('ask'));
    expect(parseRoute('#/ask?q=')).toEqual(at('ask'));
    expect(parseRoute('#/ask?q=%20%20')).toEqual(at('ask'));
    expect(parseRoute('#/ask?scope=%20&evidence=%09')).toEqual(at('ask'));
    expect(parseRoute('#/ask?x=1')).toEqual(at('ask'));
    expect(parseRoute('#/ask?scope=workspace')).toEqual({
      tab: 'ask',
      params: { scope: 'workspace' },
    });
    expect(parseRoute('#/ask?evidence=1&q=%20')).toEqual({
      tab: 'ask',
      params: { evidence: '1' },
    });
    expect(parseRoute('#/ask?project=')).toEqual(at('ask'));
    expect(parseRoute('#/ask?project=%20%20')).toEqual(at('ask'));
    expect(parseRoute('#/search?q=&type=%20')).toEqual(at('search'));
    expect(parseRoute('#/search?q=%20&type=class')).toEqual({
      tab: 'search',
      params: { type: 'class' },
    });
    expect(parseRoute('#/dead-code?lang=')).toEqual(at('dead-code'));
    expect(parseRoute('#/dead-code?lang=%09')).toEqual(at('dead-code'));
    expect(parseRoute('#/telemetry?name=&attr=%20&value=%09')).toEqual(at('telemetry'));
    expect(parseRoute('#/telemetry?name=span&value=7')).toEqual({
      tab: 'telemetry',
      params: { name: 'span', value: '7' },
    });
    expect(parseRoute('#/pr-review?severity=')).toEqual(at('pr-review'));
    expect(parseRoute('#/pr-review?severity=%20%20')).toEqual(at('pr-review'));
    expect(parseRoute('#/hitl-review?task=')).toEqual(at('hitl-review'));
    expect(parseRoute('#/hitl-review?task=%20')).toEqual(at('hitl-review'));
    expect(parseRoute('#/tools?tool=')).toEqual(at('tools'));
    expect(parseRoute('#/tools?tool=%20%20')).toEqual(at('tools'));
    expect(parseRoute('#/tools?filter=')).toEqual(at('tools'));
    expect(parseRoute('#/tools?filter=%09')).toEqual(at('tools'));
    expect(parseRoute('#/tools?filter=graph&tool=%20')).toEqual({
      tab: 'tools',
      params: { filter: 'graph' },
    });
    expect(parseRoute('#/tools?args=')).toEqual(at('tools'));
    expect(parseRoute('#/tools?args=%20%20')).toEqual(at('tools'));
    expect(parseRoute('#/tools?tool=search_graph&args=%09')).toEqual({
      tab: 'tools',
      params: { tool: 'search_graph' },
    });
    expect(parseRoute('#/overview?filter=')).toEqual(at('overview'));
    expect(parseRoute('#/overview?filter=%20%20')).toEqual(at('overview'));
    expect(parseRoute('#/overview?lang=%20')).toEqual(at('overview'));
    expect(parseRoute('#/overview?tool=review_pr')).toEqual(at('overview'));
    expect(parseRoute('#/tools?q=review')).toEqual(at('tools'));
    expect(parseRoute('#/graph?project=')).toEqual(at('graph'));
    expect(parseRoute('#/graph?project=%20%20')).toEqual(at('graph'));
    expect(parseRoute('#/graph?node=')).toEqual(at('graph'));
    expect(parseRoute('#/graph?node=%20%20')).toEqual(at('graph'));
    expect(parseRoute('#/graph?project=landing&node=%09')).toEqual({
      tab: 'graph',
      params: { project: 'landing' },
    });
    expect(parseRoute('#/graph?tool=review_pr')).toEqual(at('graph'));
    expect(parseRoute('#/cross-repo?q=')).toEqual(at('cross-repo'));
    expect(parseRoute('#/cross-repo?q=%20%20')).toEqual(at('cross-repo'));
    expect(parseRoute('#/cross-repo?group=g1')).toEqual(at('cross-repo'));
    expect(parseRoute('#/repo-groups?group=')).toEqual(at('repo-groups'));
    expect(parseRoute('#/repo-groups?group=%09')).toEqual(at('repo-groups'));
    expect(parseRoute('#/repo-groups?q=order')).toEqual(at('repo-groups'));
  });

  it('decodes the question, query, filters and language a shared link carries', () => {
    expect(parseRoute('#/ask?q=How+is+the+session+token+parsed%3F')).toEqual({
      tab: 'ask',
      params: { q: 'How is the session token parsed?' },
    });
    expect(parseRoute('#/ask?q=How+is+it&scope=workspace&evidence=1')).toEqual({
      tab: 'ask',
      params: { q: 'How is it', scope: 'workspace', evidence: '1' },
    });
    expect(parseRoute('#/ask?x=1&q=a%2Bb')).toEqual({ tab: 'ask', params: { q: 'a+b' } });
    expect(parseRoute('#/ask?q=a&project=org%2Frepo')).toEqual({
      tab: 'ask',
      params: { q: 'a', project: 'org/repo' },
    });
    expect(parseRoute('#/search?q=create+order&type=function')).toEqual({
      tab: 'search',
      params: { q: 'create order', type: 'function' },
    });
    expect(parseRoute('#/dead-code?lang=java')).toEqual({
      tab: 'dead-code',
      params: { lang: 'java' },
    });
    expect(parseRoute('#/telemetry?name=code_analyzer.mcp.tool.calls')).toEqual({
      tab: 'telemetry',
      params: { name: 'code_analyzer.mcp.tool.calls' },
    });
    expect(parseRoute('#/pr-review?severity=critical')).toEqual({
      tab: 'pr-review',
      params: { severity: 'critical' },
    });
    expect(parseRoute('#/hitl-review?task=review%2Fqueued')).toEqual({
      tab: 'hitl-review',
      params: { task: 'review/queued' },
    });
    expect(parseRoute('#/tools?tool=review%2Fpr')).toEqual({
      tab: 'tools',
      params: { tool: 'review/pr' },
    });
    expect(parseRoute('#/tools?tool=review_pr&filter=create+order')).toEqual({
      tab: 'tools',
      params: { tool: 'review_pr', filter: 'create order' },
    });
    expect(
      parseRoute('#/tools?tool=search_graph&args=%7B%22query%22%3A%22create+order%22%7D'),
    ).toEqual({
      tab: 'tools',
      params: { tool: 'search_graph', args: '{"query":"create order"}' },
    });
    expect(parseRoute('#/overview?filter=Right+about+my+language')).toEqual({
      tab: 'overview',
      params: { filter: 'Right about my language' },
    });
    expect(parseRoute('#/overview?lang=arkTS&filter=Right+about+my+language')).toEqual({
      tab: 'overview',
      params: { filter: 'Right about my language', lang: 'arkTS' },
    });
    expect(parseRoute('#/graph?project=org%2Frepo')).toEqual({
      tab: 'graph',
      params: { project: 'org/repo' },
    });
    expect(parseRoute('#/graph?project=landing&node=org%2FOrderService')).toEqual({
      tab: 'graph',
      params: { project: 'landing', node: 'org/OrderService' },
    });
    expect(parseRoute('#/cross-repo?q=create+order')).toEqual({
      tab: 'cross-repo',
      params: { q: 'create order' },
    });
    expect(parseRoute('#/repo-groups?group=org%2Fplatform')).toEqual({
      tab: 'repo-groups',
      params: { group: 'org/platform' },
    });
  });
});

describe('buildParams', () => {
  it('keeps only the tab keys that are non-blank, in the declared order', () => {
    expect(buildParams('search', { type: 'function', q: 'order', lang: 'java' })).toEqual({
      q: 'order',
      type: 'function',
    });
    expect(buildParams('telemetry', { value: '7', name: 'span', attr: 'env', q: 'x' })).toEqual({
      name: 'span',
      attr: 'env',
      value: '7',
    });
    expect(buildParams('pr-review', { severity: 'high', q: 'x' })).toEqual({ severity: 'high' });
    expect(
      buildParams('ask', { evidence: '1', q: 'order', scope: 'workspace', lang: 'java' }),
    ).toEqual({ q: 'order', scope: 'workspace', evidence: '1' });
    expect(buildParams('ask', { evidence: null, q: 'order', scope: undefined })).toEqual({
      q: 'order',
    });
    expect(
      buildParams('ask', {
        project: 'landing',
        evidence: '1',
        q: 'order',
        scope: 'workspace',
        lang: 'java',
      }),
    ).toEqual({ q: 'order', scope: 'workspace', evidence: '1', project: 'landing' });
    expect(buildParams('ask', { project: '  ', q: 'order' })).toEqual({ q: 'order' });
    expect(buildParams('hitl-review', { task: 'hitl-queued', q: 'x' })).toEqual({
      task: 'hitl-queued',
    });
    expect(buildParams('tools', { tool: 'review_pr', q: 'x', lang: 'java' })).toEqual({
      tool: 'review_pr',
    });
    expect(buildParams('tools', { filter: 'graph', tool: 'review_pr', q: 'x' })).toEqual({
      tool: 'review_pr',
      filter: 'graph',
    });
    expect(
      buildParams('tools', {
        args: '{"query":"order"}',
        filter: 'graph',
        tool: 'review_pr',
        q: 'x',
      }),
    ).toEqual({
      tool: 'review_pr',
      filter: 'graph',
      args: '{"query":"order"}',
    });
    expect(buildParams('tools', { args: '   ', tool: 'review_pr' })).toEqual({
      tool: 'review_pr',
    });
    expect(buildParams('tools', { args: null, filter: 'graph' })).toEqual({ filter: 'graph' });
    expect(buildParams('tools', { tool: '   ', filter: 'graph' })).toEqual({ filter: 'graph' });
    expect(buildParams('overview', { filter: 'kotlin', q: 'x' })).toEqual({ filter: 'kotlin' });
    expect(buildParams('overview', { filter: '   ' })).toEqual({});
    expect(buildParams('overview', { lang: 'java', filter: 'kotlin', q: 'x' })).toEqual({
      filter: 'kotlin',
      lang: 'java',
    });
    expect(buildParams('overview', { lang: '   ' })).toEqual({});
    expect(buildParams('tools', { tool: '   ' })).toEqual({});
    expect(buildParams('graph', { q: 'order', lang: 'java' })).toEqual({});
    expect(buildParams('graph', { project: 'landing', q: 'order' })).toEqual({
      project: 'landing',
    });
    expect(buildParams('graph', { node: 'OrderService', project: 'landing', q: 'order' })).toEqual({
      project: 'landing',
      node: 'OrderService',
    });
    expect(buildParams('graph', { node: 'OrderService' })).toEqual({ node: 'OrderService' });
    expect(buildParams('graph', { project: '   ' })).toEqual({});
    expect(buildParams('graph', { node: '   ' })).toEqual({});
    expect(buildParams('cross-repo', { q: 'order', group: 'g1', lang: 'java' })).toEqual({
      q: 'order',
    });
    expect(buildParams('cross-repo', { q: '   ' })).toEqual({});
    expect(buildParams('repo-groups', { group: 'g1', q: 'order' })).toEqual({ group: 'g1' });
    expect(buildParams('repo-groups', { group: null })).toEqual({});
  });

  it('drops a null, undefined or blank candidate', () => {
    expect(buildParams('search', { q: null, type: undefined })).toEqual({});
    expect(buildParams('search', { q: '   ', type: '\t' })).toEqual({});
    expect(buildParams('search', { q: 'order', type: null })).toEqual({ q: 'order' });
  });
});

describe('formatRoute', () => {
  it('writes the tab and drops a key the tab does not own or that is blank', () => {
    expect(formatRoute(at('overview'))).toBe('#/overview');
    expect(formatRoute({ tab: 'overview', params: { q: 'q', type: 'class' } })).toBe('#/overview');
    expect(formatRoute({ tab: 'dead-code', params: { question: 'dropped' } })).toBe('#/dead-code');
    expect(formatRoute({ tab: 'dead-code', params: { lang: 'java' } })).toBe(
      '#/dead-code?lang=java',
    );
    expect(formatRoute({ tab: 'dead-code', params: { lang: '   ' } })).toBe('#/dead-code');
    expect(formatRoute(at('ask'))).toBe('#/ask');
    expect(formatRoute({ tab: 'ask', params: { q: '' } })).toBe('#/ask');
    expect(formatRoute({ tab: 'ask', params: { q: '   ' } })).toBe('#/ask');
    expect(
      formatRoute({ tab: 'ask', params: { evidence: '1', scope: 'workspace', q: 'order' } }),
    ).toBe('#/ask?q=order&scope=workspace&evidence=1');
    expect(formatRoute({ tab: 'ask', params: { scope: '   ' } })).toBe('#/ask');
    expect(
      formatRoute({
        tab: 'ask',
        params: { project: 'landing', evidence: '1', scope: 'workspace', q: 'order' },
      }),
    ).toBe('#/ask?q=order&scope=workspace&evidence=1&project=landing');
    expect(formatRoute({ tab: 'ask', params: { project: 'landing' } })).toBe(
      '#/ask?project=landing',
    );
    expect(formatRoute({ tab: 'ask', params: { project: '   ' } })).toBe('#/ask');
    expect(formatRoute({ tab: 'ask', params: { lang: 'java', type: 'function' } })).toBe('#/ask');
    expect(formatRoute(at('search'))).toBe('#/search');
    expect(formatRoute({ tab: 'search', params: { q: '   ', type: '' } })).toBe('#/search');
    expect(formatRoute({ tab: 'search', params: { q: 'order' } })).toBe('#/search?q=order');
    expect(formatRoute({ tab: 'search', params: { type: 'function' } })).toBe(
      '#/search?type=function',
    );
    expect(formatRoute({ tab: 'search', params: { q: 'order', type: 'function' } })).toBe(
      '#/search?q=order&type=function',
    );
    expect(
      formatRoute({ tab: 'telemetry', params: { value: '7', name: 'span', attr: 'env' } }),
    ).toBe('#/telemetry?name=span&attr=env&value=7');
    expect(formatRoute({ tab: 'telemetry', params: { name: 'only' } })).toBe(
      '#/telemetry?name=only',
    );
    expect(formatRoute({ tab: 'pr-review', params: { severity: 'high' } })).toBe(
      '#/pr-review?severity=high',
    );
    expect(formatRoute({ tab: 'hitl-review', params: { q: 'dropped' } })).toBe('#/hitl-review');
    expect(formatRoute({ tab: 'hitl-review', params: { task: '   ' } })).toBe('#/hitl-review');
    expect(formatRoute({ tab: 'hitl-review', params: { task: 'hitl-queued' } })).toBe(
      '#/hitl-review?task=hitl-queued',
    );
    expect(formatRoute({ tab: 'tools', params: { q: 'dropped' } })).toBe('#/tools');
    expect(formatRoute({ tab: 'tools', params: { tool: '   ' } })).toBe('#/tools');
    expect(formatRoute({ tab: 'tools', params: { tool: 'review_pr' } })).toBe(
      '#/tools?tool=review_pr',
    );
    expect(formatRoute({ tab: 'tools', params: { tool: 'review_pr', filter: 'graph' } })).toBe(
      '#/tools?tool=review_pr&filter=graph',
    );
    expect(formatRoute({ tab: 'tools', params: { tool: '   ', filter: 'graph' } })).toBe(
      '#/tools?filter=graph',
    );
    expect(formatRoute({ tab: 'tools', params: { args: '   ' } })).toBe('#/tools');
    expect(
      formatRoute({
        tab: 'tools',
        params: { args: '{"query":"order"}', filter: 'search', tool: 'search_graph' },
      }),
    ).toBe('#/tools?tool=search_graph&filter=search&args=%7B%22query%22%3A%22order%22%7D');
    expect(formatRoute({ tab: 'overview', params: { filter: 'kotlin', q: 'dropped' } })).toBe(
      '#/overview?filter=kotlin',
    );
    expect(
      formatRoute({ tab: 'overview', params: { lang: 'java', filter: 'kotlin', q: 'dropped' } }),
    ).toBe('#/overview?filter=kotlin&lang=java');
    expect(formatRoute({ tab: 'overview', params: { filter: '   ' } })).toBe('#/overview');
    expect(formatRoute({ tab: 'graph', params: { project: 'landing', q: 'dropped' } })).toBe(
      '#/graph?project=landing',
    );
    expect(
      formatRoute({ tab: 'graph', params: { node: 'OrderService', project: 'landing', q: 'x' } }),
    ).toBe('#/graph?project=landing&node=OrderService');
    expect(formatRoute({ tab: 'graph', params: { node: 'OrderService' } })).toBe(
      '#/graph?node=OrderService',
    );
    expect(formatRoute({ tab: 'graph', params: { project: '   ' } })).toBe('#/graph');
    expect(formatRoute({ tab: 'graph', params: { node: '   ' } })).toBe('#/graph');
    expect(formatRoute({ tab: 'cross-repo', params: { q: 'order', group: 'g1' } })).toBe(
      '#/cross-repo?q=order',
    );
    expect(formatRoute({ tab: 'cross-repo', params: { q: '   ' } })).toBe('#/cross-repo');
    expect(formatRoute({ tab: 'repo-groups', params: { group: 'g1', q: 'order' } })).toBe(
      '#/repo-groups?group=g1',
    );
    expect(formatRoute({ tab: 'repo-groups', params: { group: '' } })).toBe('#/repo-groups');
  });

  it('encodes every value so the URLSearchParams round trip survives', () => {
    expect(formatRoute({ tab: 'ask', params: { q: 'How is the session token parsed?' } })).toBe(
      '#/ask?q=How+is+the+session+token+parsed%3F',
    );
    expect(formatRoute({ tab: 'search', params: { q: 'create order', type: 'class' } })).toBe(
      '#/search?q=create+order&type=class',
    );
    expect(formatRoute({ tab: 'telemetry', params: { name: 'a b', value: 'c&d=e' } })).toBe(
      '#/telemetry?name=a+b&value=c%26d%3De',
    );
  });

  it('round-trips every tab and every parameter with reserved characters', () => {
    for (const tab of TAB_ORDER) {
      const route = at(tab);
      expect(parseRoute(formatRoute(route))).toEqual(route);
    }
    const routes: Route[] = [
      { tab: 'ask', params: { q: 'a+b=c&d?e' } },
      { tab: 'ask', params: { q: 'a+b=c&d?e', scope: 'workspace', evidence: '1' } },
      { tab: 'ask', params: { scope: 'workspace' } },
      { tab: 'ask', params: { project: 'org/repo' } },
      {
        tab: 'ask',
        params: { q: 'a+b=c&d?e', scope: 'workspace', evidence: '1', project: 'a+b=c&d?e' },
      },
      { tab: 'search', params: { q: 'a+b=c&d?e', type: 'function' } },
      { tab: 'search', params: { q: 'only a query' } },
      { tab: 'search', params: { type: 'interface' } },
      { tab: 'dead-code', params: { lang: 'java' } },
      { tab: 'graph', params: { project: 'landing' } },
      { tab: 'graph', params: { project: 'org/repo' } },
      { tab: 'graph', params: { node: 'a+b=c&d?e' } },
      { tab: 'graph', params: { project: 'org/repo', node: 'a+b=c&d?e' } },
      {
        tab: 'telemetry',
        params: { name: 'mcp.tool', attr: 'deployment.environment', value: 'a+b' },
      },
      { tab: 'pr-review', params: { severity: 'critical' } },
      { tab: 'hitl-review', params: { task: 'review/queued?x=1' } },
      { tab: 'tools', params: { tool: 'review/pr?x=1' } },
      { tab: 'tools', params: { tool: 'review/pr?x=1', filter: 'a+b=c&d?e' } },
      {
        tab: 'tools',
        params: {
          tool: 'search_graph',
          filter: 'search',
          args: '{"query":"a+b=c&d?e","nested":{"x":1}}',
        },
      },
      { tab: 'overview', params: { filter: 'a+b=c&d?e' } },
      { tab: 'cross-repo', params: { q: 'a+b=c&d?e' } },
      { tab: 'repo-groups', params: { group: 'org/group?x=1' } },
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
    expect(routeTitle('pr-review')).toBe('PR Review · Code Analyzer');
    expect(routeTitle('tools')).toBe('Tools · Code Analyzer');
    expect(routeTitle('cross-repo')).toBe('Cross-Repo · Code Analyzer');
    expect(routeTitle('repo-groups')).toBe('Repo Groups · Code Analyzer');
  });
});
