// @code-analyzer/web — the Learn tab owns its three parameters in the address bar
import { describe, expect, it } from 'vitest';

import { TAB_PARAMS, buildParams, formatRoute, parseRoute, routeTitle } from '../routing';
import { TAB_LABELS } from '../tabs';

describe('the Learn route', () => {
  it('declares the learn tab beside the others with its own keys', () => {
    expect(TAB_LABELS.learn).toBe('Learn');
    expect(TAB_PARAMS.learn).toEqual(['project', 'persona', 'step']);
    expect(routeTitle('learn')).toBe('Learn · Code Analyzer');
  });

  it('parses only its own keys and writes them back in the declared order', () => {
    const route = parseRoute('#/learn?step=2&project=p1&persona=lead&node=7&q=hello');
    expect(route).toEqual({
      tab: 'learn',
      params: { project: 'p1', persona: 'lead', step: '2' },
    });
    expect(formatRoute(route)).toBe('#/learn?project=p1&persona=lead&step=2');
    expect(parseRoute(formatRoute(route))).toEqual(route);
    expect(parseRoute('#learn?persona=pm')).toEqual({
      tab: 'learn',
      params: { persona: 'pm' },
    });
    expect(parseRoute('#/learn?project=&step=')).toEqual({ tab: 'learn', params: {} });
    expect(buildParams('learn', { project: 'p1', persona: null, step: '3', node: '9' })).toEqual({
      project: 'p1',
      step: '3',
    });
  });
});
