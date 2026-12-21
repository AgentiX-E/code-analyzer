// @code-analyzer/verify — R-301: invariant candidates discovered from explicit test assertions.
//
// A business rule is not guessed from a token in the implementation. This module reads only explicit
// negative assertions (`expect(state).not.toBe('done')`, `assert state != "DONE"`, JUnit/Swift
// `assertNotEquals` / `XCTAssertNotEqual`, Hamcrest `assertThat(state, not(equalTo("DONE")))`,
// AssertJ `assertThat(state).isNotEqualTo(...)`, Spock `then:` comparisons bound by a `where:` data
// pipe or data table, Python unittest `assertNotEqual`) in a test file and proposes them as
// CANDIDATES. Nothing reaches a verdict until a
// caller explicitly accepts each candidate by id; an undecided or rejected candidate contributes zero
// invariants. Every candidate is anchored to `testFile:line` and carries a deterministic id, so an
// acceptance record can be reviewed and replayed.

import { createHash } from 'node:crypto';

import {
  extractArktsFsm,
  extractFsm,
  extractGroovyFsm,
  extractJavaFsm,
  extractJavaScriptFsm,
  extractKotlinFsm,
  extractPythonFsm,
  extractSwiftFsm,
} from '@code-analyzer/intelligence';

import type { ExtractedFsm, FsmInvariant, FormalLanguage } from '@code-analyzer/intelligence';

type Extractor = (input: {
  readonly name: string;
  readonly file: string;
  readonly source: string;
  readonly initial: string;
  readonly invariants: readonly FsmInvariant[];
}) => ExtractedFsm;

const EXTRACTORS: Readonly<Record<FormalLanguage, Extractor>> = {
  typescript: extractFsm,
  javascript: extractJavaScriptFsm,
  java: extractJavaFsm,
  python: extractPythonFsm,
  groovy: extractGroovyFsm,
  kotlin: extractKotlinFsm,
  swift: extractSwiftFsm,
  arkts: extractArktsFsm,
};

/** One explicit test assertion that forbids reaching a state of the machine source. */
export interface InvariantCandidate {
  readonly id: string;
  readonly lang: FormalLanguage;
  readonly sourceFile: string;
  readonly testFile: string;
  readonly line: number;
  readonly anchor: string;
  readonly invariant: FsmInvariant;
}

export interface DiscoverInput {
  readonly lang: FormalLanguage;
  readonly sourceFile: string;
  readonly source: string;
  readonly testFile: string;
  readonly testSource: string;
}

export type CandidateDecision = 'accepted' | 'rejected' | 'undecided';

export interface ResolvedCandidates {
  readonly accepted: readonly InvariantCandidate[];
  readonly rejected: readonly InvariantCandidate[];
  readonly undecided: readonly InvariantCandidate[];
  /** Only accepted candidates become invariants; undecided and rejected ones never enter a verdict. */
  readonly invariants: readonly FsmInvariant[];
}

function trimTrailing(token: string, chars: string): string {
  let end = token.length;
  while (end > 0 && chars.includes(token[end - 1]!)) end -= 1;
  return token.slice(0, end);
}

/** Turn a trimmed literal (`'done'`, `"DONE"`) or identifier (`PayState.DONE`, `.done`) into a token. */
function tokenOf(raw: string): string | undefined {
  let text = trimTrailing(raw.trim(), ';,)');
  if (text.length >= 2) {
    const quote = text[0]!;
    if ((quote === '"' || quote === "'" || quote === '`') && text[text.length - 1] === quote) {
      text = text.slice(1, -1);
    }
  }
  return /^\.?[A-Za-z_][A-Za-z0-9_.]*$/.test(text) ? text : undefined;
}

function readQuoted(text: string): string | undefined {
  const quote = text[0];
  if (quote !== '"' && quote !== "'" && quote !== '`') return undefined;
  const close = text.indexOf(quote, 1);
  if (close === -1) return undefined;
  return text.slice(1, close);
}

function lastSegmentOf(text: string): string {
  const dot = text.lastIndexOf('.');
  return dot === -1 ? text : text.slice(dot + 1);
}

function isStateExpression(text: string): boolean {
  const segment = lastSegmentOf(trimTrailing(text.trim(), ');'));
  return segment.toLowerCase().endsWith('state');
}

function stateArgumentOf(inside: string): string | undefined {
  const comma = inside.indexOf(',');
  if (comma === -1) return undefined;
  const left = inside.slice(0, comma).trim();
  const right = inside.slice(comma + 1).trim();
  if (right.includes(',')) return undefined;
  const leftIsState = isStateExpression(left);
  const rightIsState = isStateExpression(right);
  if (leftIsState === rightIsState) return undefined;
  return leftIsState ? right : left;
}

function callToken(line: string, name: string): string | undefined {
  const open = line.indexOf(`${name}(`);
  if (open === -1) return undefined;
  const close = line.lastIndexOf(')');
  if (close <= open) return undefined;
  const inside = line.slice(open + name.length + 1, close);
  const arg = stateArgumentOf(inside);
  return arg === undefined ? undefined : tokenOf(arg);
}

function comparisonToken(expression: string, operator: string): string | undefined {
  const at = expression.indexOf(operator);
  if (at === -1) return undefined;
  const left = expression.slice(0, at);
  const right = expression.slice(at + operator.length);
  if (!isStateExpression(left)) return undefined;
  const beforeComment = right.indexOf('#') === -1 ? right : right.slice(0, right.indexOf('#'));
  return tokenOf(beforeComment);
}

function operatorToken(line: string, keyword: string, operator: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith(keyword)) return undefined;
  return comparisonToken(trimmed.slice(keyword.length), operator);
}

/**
 * Read the two assertion-library matchers that name a forbidden state inside a call:
 * Hamcrest `assertThat(payment.state, not(equalTo("DONE")))` and AssertJ
 * `assertThat(payment.state).isNotEqualTo(PayState.DONE)`. Anything else on the line is refused.
 */
function assertThatToken(line: string): string | undefined {
  const marker = 'assertThat(';
  const open = line.indexOf(marker);
  if (open === -1) return undefined;
  const rest = line.slice(open + marker.length);
  const close = rest.indexOf(')');
  const comma = rest.indexOf(',');
  if (comma !== -1 && (close === -1 || comma < close)) {
    if (!isStateExpression(rest.slice(0, comma))) return undefined;
    const matcher = rest.slice(comma + 1).trim();
    const prefix = 'not(equalTo(';
    if (!matcher.startsWith(prefix)) return undefined;
    const inner = matcher.slice(prefix.length);
    const end = inner.indexOf(')');
    if (end === -1) return undefined;
    return tokenOf(inner.slice(0, end));
  }
  if (close === -1) return undefined;
  if (!isStateExpression(rest.slice(0, close))) return undefined;
  const after = rest.slice(close + 1);
  const call = '.isNotEqualTo(';
  if (!after.startsWith(call)) return undefined;
  return tokenOf(after.slice(call.length));
}

const SPOCK_BLOCK_END = new Set(['when:', 'given:', 'expect:', 'where:', 'setup:', 'cleanup:']);

/** Blocks that end a Spock `where:` data section (a second `where:` starts a new section). */
const SPOCK_WHERE_END = new Set([
  'then:',
  'when:',
  'given:',
  'expect:',
  'where:',
  'setup:',
  'cleanup:',
]);

const SPOCK_METHOD = /^(?:def|void|public|private|protected)\b/;

interface WhereBlock {
  readonly startLine: number;
  readonly values: ReadonlyMap<string, readonly string[]>;
}

/** Parse the literal list of a data pipe (`forbidden << ['DONE', 'FAILED']`); reject any other item. */
function parseWhereList(content: string): readonly string[] | undefined {
  const values: string[] = [];
  for (const item of content.split(',')) {
    const token = tokenOf(item);
    if (token === undefined) return undefined;
    values.push(token);
  }
  return values;
}

function addBindings(map: Map<string, string[]>, name: string, values: readonly string[]): void {
  const existing = map.get(name) ?? [];
  for (const value of values) {
    if (!existing.includes(value)) existing.push(value);
  }
  map.set(name, existing);
}

/**
 * Read a Spock `where:` section: data pipes (`name << [..]`) and pipe-separated data tables
 * (`varA | varB` header followed by rows). Only literal string or identifier tokens are bound; any
 * other expression is ignored so the grammar never evaluates a test's code.
 */
function parseWhereBlock(lines: readonly string[], startLine: number): WhereBlock {
  const values = new Map<string, string[]>();
  let header: readonly string[] | undefined;
  for (let index = startLine + 1; index < lines.length; index += 1) {
    const trimmed = lines[index]!.trim();
    if (SPOCK_WHERE_END.has(trimmed) || trimmed.startsWith('}') || SPOCK_METHOD.test(trimmed))
      break;
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*')) {
      header = undefined;
      continue;
    }
    const pipe = /^([A-Za-z_]\w*)\s*<<\s*\[(.*?)\]\s*$/.exec(trimmed);
    if (pipe !== null) {
      header = undefined;
      const bound = parseWhereList(pipe[2]!);
      if (bound !== undefined) addBindings(values, pipe[1]!, bound);
      continue;
    }
    if (!trimmed.includes('|')) {
      header = undefined;
      continue;
    }
    const cells = trimmed.split('|').map((cell) => cell.trim());
    if (header === undefined) {
      if (cells.every((cell) => /^[A-Za-z_]\w*$/.test(cell))) header = cells;
      continue;
    }
    if (cells.length !== header.length) {
      header = undefined;
      continue;
    }
    header.forEach((name, column) => {
      const token = tokenOf(cells[column]!);
      if (token !== undefined) addBindings(values, name, [token]);
    });
  }
  return { startLine, values };
}

function whereBlocksOf(lines: readonly string[]): readonly WhereBlock[] {
  const blocks: WhereBlock[] = [];
  lines.forEach((raw, index) => {
    if (raw.trim() === 'where:') blocks.push(parseWhereBlock(lines, index));
  });
  return blocks;
}

/** The bindings of the nearest following `where:` block in the same method, if any. */
function bindingsForLine(
  lines: readonly string[],
  blocks: readonly WhereBlock[],
  lineIndex: number,
): ReadonlyMap<string, readonly string[]> | undefined {
  const next = blocks.find((block) => block.startLine > lineIndex);
  if (next === undefined) return undefined;
  for (let index = lineIndex + 1; index < next.startLine; index += 1) {
    if (SPOCK_METHOD.test(lines[index]!.trim())) return undefined;
  }
  return next.values;
}

/** Track whether a Spock line sits in a `then:` block, where a bare comparison is the assertion. */
function spockThenState(line: string, inThen: boolean): boolean {
  const trimmed = line.trim();
  if (trimmed.startsWith('then:')) return true;
  if (inThen && trimmed.startsWith('and:')) return true;
  if (SPOCK_BLOCK_END.has(trimmed)) return false;
  return inThen;
}

/** Read one explicit negative assertion for a language. Comment lines never produce a candidate. */
function assertionToken(
  line: string,
  lang: FormalLanguage,
  bareComparison = false,
): string | undefined {
  const trimmed = line.trim();
  if (
    trimmed === '' ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/*')
  ) {
    return undefined;
  }
  switch (lang) {
    case 'typescript':
    case 'javascript':
    case 'arkts': {
      for (const marker of ['.not.toBe(', '.not.toEqual(']) {
        const at = trimmed.indexOf(marker);
        if (at !== -1) {
          const prefix = trimmed.slice(0, at);
          const open = prefix.lastIndexOf('(');
          const receiver = open === -1 ? prefix : prefix.slice(open + 1);
          if (!isStateExpression(receiver)) return undefined;
          return readQuoted(trimmed.slice(at + marker.length));
        }
      }
      for (const call of ['assert.notStrictEqual(', 'assert.notEqual(']) {
        const at = trimmed.indexOf(call);
        if (at !== -1) return callToken(trimmed, call.slice(0, -1));
      }
      return undefined;
    }
    case 'java':
    case 'kotlin':
      return callToken(trimmed, 'assertNotEquals') ?? assertThatToken(trimmed);
    case 'swift':
      return callToken(trimmed, 'XCTAssertNotEqual');
    case 'python':
      return callToken(trimmed, 'assertNotEqual') ?? operatorToken(trimmed, 'assert ', '!=');
    case 'groovy':
      return (
        operatorToken(trimmed, 'assert ', '!=') ??
        (bareComparison ? comparisonToken(trimmed, '!=') : undefined)
      );
  }
}

function statesOf(lang: FormalLanguage, sourceFile: string, source: string): readonly string[] {
  const extract = EXTRACTORS[lang];
  if (extract === undefined)
    throw new Error(`unsupported spec discovery language '${String(lang)}'`);
  const extracted = extract({
    name: 'discovery',
    file: sourceFile,
    source,
    initial: '',
    invariants: [],
  });
  return extracted.ir.states.filter((state) => state !== '');
}

function canonicalState(token: string, states: readonly string[]): string | undefined {
  const base = lastSegmentOf(token).toLowerCase();
  return states.find((state) => state.toLowerCase() === base);
}

function candidateId(
  lang: string,
  sourceFile: string,
  testFile: string,
  line: number,
  state: string,
): string {
  return createHash('sha256')
    .update([lang, sourceFile, testFile, String(line), state].join('|'))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Scan a test file for explicit negative state assertions and map each token to a state that the
 * machine extractor actually found in the source. An assertion about an unknown state is ignored:
 * the scanner never invents a state for a rule.
 */
export function discoverInvariantCandidates(input: DiscoverInput): readonly InvariantCandidate[] {
  const states = statesOf(input.lang, input.sourceFile, input.source);
  const candidates: InvariantCandidate[] = [];
  const lines = input.testSource.split('\n');
  const whereBlocks = input.lang === 'groovy' ? whereBlocksOf(lines) : [];
  let inThen = false;
  lines.forEach((raw, index) => {
    if (input.lang === 'groovy') inThen = spockThenState(raw, inThen);
    const token = assertionToken(raw, input.lang, inThen);
    if (token === undefined) return;
    const bound =
      input.lang === 'groovy' && inThen
        ? bindingsForLine(lines, whereBlocks, index)?.get(token)
        : undefined;
    const values = bound ?? [token];
    const seen = new Set<string>();
    for (const value of values) {
      const state = canonicalState(value, states);
      if (state === undefined || seen.has(state)) continue;
      seen.add(state);
      const line = index + 1;
      const id = candidateId(input.lang, input.sourceFile, input.testFile, line, state);
      candidates.push({
        id,
        lang: input.lang,
        sourceFile: input.sourceFile,
        testFile: input.testFile,
        line,
        anchor: raw.trim(),
        invariant: { id: `Inv-${id.slice(0, 12)}`, forbidden: [state] },
      });
    }
  });
  return candidates;
}

/**
 * Apply an explicit decision table keyed by candidate id. Unknown ids, unknown decisions and
 * duplicate objects are rejected rather than silently ignored.
 */
export function resolveCandidates(
  candidates: readonly InvariantCandidate[],
  decisions: Readonly<Record<string, CandidateDecision>>,
): ResolvedCandidates {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  if (byId.size !== candidates.length) throw new Error('duplicate candidate id');
  for (const [id, decision] of Object.entries(decisions)) {
    if (!byId.has(id)) throw new Error(`decision references unknown candidate '${id}'`);
    if (decision !== 'accepted' && decision !== 'rejected' && decision !== 'undecided') {
      throw new Error(
        `decision for candidate '${id}' must be 'accepted', 'rejected' or 'undecided'`,
      );
    }
  }
  const accepted: InvariantCandidate[] = [];
  const rejected: InvariantCandidate[] = [];
  const undecided: InvariantCandidate[] = [];
  for (const candidate of candidates) {
    const decision = decisions[candidate.id];
    if (decision === 'accepted') accepted.push(candidate);
    else if (decision === 'rejected') rejected.push(candidate);
    else undecided.push(candidate);
  }
  return {
    accepted,
    rejected,
    undecided,
    invariants: accepted.map((candidate) => candidate.invariant),
  };
}
