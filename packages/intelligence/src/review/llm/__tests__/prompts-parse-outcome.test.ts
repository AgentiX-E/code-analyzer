// The detailed parse variants: the findings are the same array the short functions always returned, and the
// failure names why it is empty. These are the two states a zero-comment review used to confuse.

import { describe, expect, it } from 'vitest';

import {
  parseFusedResponse,
  parseFusedResponseDetailed,
  parseLLMResponse,
  parseLLMResponseDetailed,
} from '../prompts.js';

const FINDING = {
  path: 'src/load.ts',
  startLine: 4,
  endLine: 4,
  severity: 'high',
  category: 'bug',
  title: 'unguarded read',
  description: 'read() may throw',
};

describe('parseLLMResponseDetailed', () => {
  it('returns the parsed findings and no failure for the contracted shape', () => {
    const answer = parseLLMResponseDetailed(JSON.stringify({ findings: [FINDING] }));
    expect(answer.failure).toBeUndefined();
    expect(answer.value).toHaveLength(1);
    expect(answer.value[0]!.title).toBe('unguarded read');
    expect(parseLLMResponse(JSON.stringify({ findings: [FINDING] }))).toEqual(answer.value);
  });

  it('reads a fenced answer the same way', () => {
    const fenced = '```json\n{"findings":[]}\n```';
    expect(parseLLMResponseDetailed(fenced)).toEqual({ value: [] });
  });

  it('reports invalid-json, or truncated when the completion hit its ceiling', () => {
    expect(parseLLMResponseDetailed('prose, no json').failure).toEqual({ reason: 'invalid-json' });
    expect(parseLLMResponseDetailed('{"findings":[', { truncated: true }).failure).toEqual({
      reason: 'truncated',
    });
    expect(parseLLMResponse('prose').length).toBe(0);
  });

  it('refuses a JSON value that is not an object', () => {
    for (const raw of ['[]', 'null', '42', '"a string"']) {
      expect(parseLLMResponseDetailed(raw).failure).toEqual({ reason: 'not-object' });
    }
  });

  it('reports missing-findings when the object carries no array under the key', () => {
    expect(parseLLMResponseDetailed('{}').failure).toEqual({ reason: 'missing-findings' });
    expect(parseLLMResponseDetailed('{"findings":"nope"}').failure).toEqual({
      reason: 'missing-findings',
    });
  });
});

describe('parseFusedResponseDetailed', () => {
  it('returns one list per named lane and no failure for the fused shape', () => {
    const raw = JSON.stringify({
      answers: [
        { lane: 'security', findings: [FINDING] },
        { lane: 'architecture', findings: [] },
      ],
    });
    const answer = parseFusedResponseDetailed(raw);
    expect(answer.failure).toBeUndefined();
    expect([...answer.value.keys()]).toEqual(['security']);
    expect(answer.value.get('security')).toHaveLength(1);
    expect(parseFusedResponse(raw)).toEqual(answer.value);
  });

  it('still accepts the single-array shape under both top-level keys', () => {
    const topLevel = JSON.stringify({ findings: [FINDING] });
    const fromFindings = parseFusedResponseDetailed(topLevel);
    expect(fromFindings.failure).toBeUndefined();
    expect(fromFindings.value.get('')).toHaveLength(1);

    const both = parseFusedResponseDetailed(
      JSON.stringify({ answers: [{ lane: 'testing', findings: [FINDING] }], findings: [FINDING] }),
    );
    expect([...both.value.keys()].sort()).toEqual(['', 'testing']);
  });

  it('skips entries in answers that are not objects', () => {
    const answer = parseFusedResponseDetailed(
      JSON.stringify({ answers: [null, 3, 'x', { lane: 'security', findings: [FINDING] }] }),
    );
    expect(answer.failure).toBeUndefined();
    expect(answer.value.get('security')).toHaveLength(1);
  });

  it('reports invalid-json, truncated, not-object and missing-findings', () => {
    expect(parseFusedResponseDetailed('not json').failure).toEqual({ reason: 'invalid-json' });
    expect(parseFusedResponseDetailed('{"answers":[', { truncated: true }).failure).toEqual({
      reason: 'truncated',
    });
    expect(parseFusedResponseDetailed('[]').failure).toEqual({ reason: 'not-object' });
    expect(parseFusedResponseDetailed('{}').failure).toEqual({ reason: 'missing-findings' });
    expect(parseFusedResponseDetailed('{"answers":[]}').failure).toBeUndefined();
    expect(parseFusedResponse('not json').size).toBe(0);
  });
});
