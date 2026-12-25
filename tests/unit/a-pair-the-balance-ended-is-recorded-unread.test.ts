/**
 * **As a researcher, a pre-registered pair that the account ended is recorded as unread, not as a verdict** (R-346,
 * §408).
 *
 * §407 fixed the pair and its rule before either draw ran; D1 stopped at 34 of 50 pull requests on a provider `402
 * Insufficient Balance` and D2 was cancelled while queued. These cases hold the record to that fact: the section says
 * `unread`, names both runs and the spend, leaves the §407 rule and every default exactly where they were, and the
 * register row 188 carries the note instead of a verdict it does not have.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const contract = readFileSync('docs/EVAL-CONTRACT.md', 'utf8');
const register = readFileSync('docs/CAPABILITY-REGISTER.md', 'utf8');

const rawSection = (() => {
  const start = contract.indexOf('### 408 R-346');
  expect(start).toBeGreaterThan(-1);
  const rest = contract.slice(start);
  const next = rest.indexOf('\n### 409 ');
  return next === -1 ? rest : rest.slice(0, next);
})();

const section = rawSection.replace(/\s+/gu, ' ');

describe('the section 407 pair is recorded unread, not refused', () => {
  it('names the verdict, both runs, and the provider error that ended D1', () => {
    expect(section).toContain('two-pass-corroborated-first-unread');
    expect(section).toContain('51798587753');
    expect(section).toContain('51798595259');
    expect(section).toContain('402 Insufficient Balance');
    expect(section).toContain('34 of 50 pull requests');
  });

  it('records the spend and the fact that the run ceiling was not the limit', () => {
    expect(section).toContain('1.203686333999998 USD');
    expect(section).toContain('2228 calls');
    expect(section).toContain('max_usd: 4.5');
    expect(section).toContain('D2 was still queued');
  });

  it('says no reading exists and that the section 407 rule is untouched', () => {
    expect(section).toContain('No reading.');
    expect(section).toContain('produces neither `confirmed` nor `refused`');
    const seven = contract.indexOf('### 407 R-345');
    expect(seven).toBeGreaterThan(-1);
    expect(seven).toBeLessThan(contract.indexOf('### 408 R-346'));
    const rules = contract.slice(seven, contract.indexOf('### 408 R-346'));
    expect(rules).toContain('two-pass-corroborated-first-confirmed');
    expect(rules).toContain('two-pass-corroborated-first-refused');
  });

  it('keeps the shipped defaults where they were', () => {
    expect(section).toContain('SHIPPED_AGENT_OPTIONS');
    expect(section).toContain('passes: 1');
    expect(section).toContain("fold: 'off'");
    expect(section).toContain('discovery: 0');
    expect(section).toContain('corroboratedFirst: false');
  });

  it('lets register row 188 carry the note a reader can find', () => {
    const row = register.split('\n').find((line) => /^\|\s*188\s*\|/.test(line));
    expect(row).toBeDefined();
    expect(row).toContain('§408 records it unread');
    expect(row).toContain('51798587753');
    expect(row).toContain('51798595259');
  });
});
