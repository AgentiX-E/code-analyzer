// @code-analyzer/intelligence — the two implementations of the host boundary
//
// **The real provider delegates to the same engines the CLI uses**, so a host that calls
// `reviewPullRequest` gets the eight-lens swarm's synthesis, `indexRepository` gets the symbol-and-import index, and
// `localizeFault` reads the same lexer the review reads for "which declaration is this line in". None of those
// engines knows what a host is; this module only translates their vocabulary to the published contract.
//
// **The reference provider is deterministic and fixture-driven.** It exists because a host integration test should not
// need a built workspace to exercise the boundary: supply the shapes you expect, and both providers satisfy the same
// JSON schema. Its defaults are explicit empty documents marked `degraded: true`, never a fabricated clean review
// presented as analysis.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';

import {
  HOST_CONTRACT_VERSION,
  HOST_ENGINE_UPSTREAM,
  HOST_REFERENCE_UPSTREAM,
  HostContractError,
  describeHost,
  hostDecisionOf,
  stableJson,
} from './contract.js';
import { DiffParser } from '../review/diff-parser.js';
import { buildRepoIndex } from '../review/index/repo-index.js';
import { buildSymbolIndex, symbolAt } from '../review/index/symbols.js';
import { ReviewSwarm } from '../review/review-swarm.js';
import { walkSourceFiles } from '../search/file-tree.js';

import type {
  HostDescribeResult,
  HostDetectOptions,
  HostDetection,
  HostIndexEdge,
  HostIndexFile,
  HostIndexImport,
  HostIndexRequest,
  HostIndexResult,
  HostLocalizeRequest,
  HostLocalizeResult,
  HostProvider,
  HostReviewComment,
  HostReviewRequest,
  HostReviewResult,
  HostSourceFile,
} from './contract.js';
import type { RepoIndexOptions } from '../review/index/repo-index.js';
import type { FileSymbolIndex } from '../review/index/symbols.js';
import type { LensFinding } from '../review/review-lenses.js';
import type { GitDiff } from '@code-analyzer/shared';

/** Ceiling on files a `localizeFault` call reads from disk when the host does not pass them. */
export const MAX_LOCALIZE_FILES = 10_000;

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Repository-relative POSIX path; backslashes and a leading `./` are normalised away. */
function normalisePath(path: string): string {
  let normalised = path.replaceAll('\\', '/');
  while (normalised.startsWith('./')) normalised = normalised.slice(2);
  return normalised;
}

function requireRepository(request: { repository: unknown }): string {
  if (typeof request.repository !== 'string' || request.repository.trim().length === 0) {
    throw new HostContractError('E_CODE_ANALYZER_INPUT', 'repository must be a non-empty string');
  }
  return request.repository;
}

function checkedFiles(files: unknown, field: string): HostSourceFile[] {
  if (!Array.isArray(files)) {
    throw new HostContractError('E_CODE_ANALYZER_INPUT', `${field} must be an array of files`);
  }
  const checked: HostSourceFile[] = [];
  for (const entry of files) {
    if (
      entry === null ||
      typeof entry !== 'object' ||
      typeof (entry as Record<string, unknown>)['path'] !== 'string' ||
      typeof (entry as Record<string, unknown>)['text'] !== 'string'
    ) {
      throw new HostContractError(
        'E_CODE_ANALYZER_INPUT',
        `${field} entries must be { path: string, text: string }`,
      );
    }
    const file = entry as HostSourceFile;
    checked.push({ path: normalisePath(file.path), text: file.text });
  }
  return checked;
}

/** Unique normalized files, sorted by path; the last entry for a path wins. */
function uniqueSortedFiles(files: readonly HostSourceFile[]): HostSourceFile[] {
  const byPath = new Map<string, string>();
  for (const file of files) byPath.set(normalisePath(file.path), file.text);
  return [...byPath.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([path, text]) => ({ path, text }));
}

function reviewIdOf(request: HostReviewRequest): string {
  const files = checkedFiles(request.files ?? [], 'files').sort((left, right) =>
    compareText(left.path, right.path),
  );
  const canonical = {
    repository: request.repository,
    prNumber: request.prNumber ?? null,
    title: request.title ?? null,
    commit: request.commit ?? null,
    diff: request.diff ?? null,
    files,
  };
  return `review-${sha256(stableJson(canonical)).slice(0, 16)}`;
}

function indexDigestOf(request: HostIndexRequest): string {
  const files = uniqueSortedFiles(request.files);
  return sha256(
    stableJson({
      repository: request.repository,
      commit: request.commit ?? null,
      files,
    }),
  );
}

function diffsOfRequest(request: HostReviewRequest): GitDiff[] {
  const diffText = typeof request.diff === 'string' ? request.diff : '';
  if (diffText.trim().length > 0) {
    const parsed = new DiffParser().parseUnifiedDiff(diffText);
    if (parsed.length === 0) {
      throw new HostContractError(
        'E_CODE_ANALYZER_INPUT',
        'diff produced no file hunks; pass a unified diff or files',
      );
    }
    return parsed;
  }
  const files = checkedFiles(request.files ?? [], 'files');
  if (files.length === 0) {
    throw new HostContractError(
      'E_CODE_ANALYZER_INPUT',
      'reviewPullRequest needs a non-empty diff or files',
    );
  }
  return files.map((file) => {
    const lineCount = Math.max(1, file.text.split('\n').length);
    return {
      filePath: file.path,
      oldHash: '',
      newHash: '',
      ranges: [
        {
          oldStart: 1,
          oldEnd: lineCount,
          newStart: 1,
          newEnd: lineCount,
          changeType: 'modified',
        },
      ],
      changeType: 'modified',
    };
  });
}

function compareComments(left: HostReviewComment, right: HostReviewComment): number {
  return (
    compareText(left.file, right.file) ||
    left.line - right.line ||
    compareText(left.rule, right.rule) ||
    compareText(left.message, right.message)
  );
}

/**
 * Map the swarm's comments onto the six published review-comment fields. Exported from this module (not the package
 * entry point) so the mapping's ordering and fallbacks can be unit-tested with synthetic swarm output.
 */
export function hostCommentsOf(
  result: Awaited<ReturnType<ReviewSwarm['review']>>,
): HostReviewComment[] {
  const findings = new Map<string, LensFinding>();
  for (const report of result.lensReports) {
    for (const finding of report.findings) findings.set(finding.id, finding);
  }
  return result.comments
    .map((comment): HostReviewComment => {
      const finding = findings.get(comment.id);
      return {
        file: normalisePath(comment.path),
        line: Math.max(1, comment.startLine),
        severity: comment.severity,
        rule: finding?.evidence.ruleId ?? String(comment.category),
        message:
          finding === undefined ? comment.content : `${finding.title}: ${finding.description}`,
        excerpt: comment.existingCode,
      };
    })
    .sort(compareComments);
}

interface ParsedFrame {
  file: string;
  line: number;
  symbol: string | null;
}

function normaliseFramePath(path: string): string {
  let normalised = path.trim().replaceAll('\\', '/');
  if (normalised.startsWith('file://')) normalised = normalised.slice('file://'.length);
  while (normalised.startsWith('./')) normalised = normalised.slice(2);
  return normalised;
}

/** Remove angle-bracket generic segments in one left-to-right pass rather than a backtracking tag pattern. */
function stripAngleTags(input: string): string {
  let out = '';
  let at = 0;
  while (at < input.length) {
    const ch = input.charAt(at);
    if (ch !== '<') {
      out += ch;
      at += 1;
      continue;
    }
    const close = input.indexOf('>', at + 1);
    if (close < 0) {
      out += ch;
      at += 1;
      continue;
    }
    at = close + 1;
  }
  return out;
}

/** The function portion of a frame, without trailing generic noise. */
function frameFunction(raw: string): string | null {
  const trimmed = stripAngleTags(raw.trim());
  return trimmed.length === 0 ? null : trimmed;
}

interface FrameLocation {
  readonly file: string;
  readonly line: number;
  readonly index: number;
  readonly length: number;
}

function isFramePathChar(ch: string): boolean {
  return /[\w./\\@$+-]/u.test(ch);
}

function isFrameExtensionChar(ch: string): boolean {
  return /[A-Za-z0-9_]/u.test(ch);
}

function isFrameLetter(ch: string): boolean {
  return /[A-Za-z]/u.test(ch);
}

function isFrameDigit(ch: string): boolean {
  return /[0-9]/u.test(ch);
}

/** Whether the body is `path.ext` with a non-empty stem, a final dot and extension characters to the end. */
function hasFrameExtension(body: string): boolean {
  const dot = body.lastIndexOf('.');
  if (dot <= 0 || dot === body.length - 1) return false;
  for (let at = dot + 1; at < body.length; at += 1) {
    if (!isFrameExtensionChar(body.charAt(at))) return false;
  }
  return true;
}

/**
 * **A stack-frame location in one linear scan.** The former regular expression was flagged for polynomial worst
 * cases on hostile frame text; this walk keeps the same greedy path and optional `X:` drive prefix, and skips a
 * failed path run so each character is read a bounded number of times.
 */
function parseFrameLocation(frame: string): FrameLocation | null {
  let at = 0;
  while (at < frame.length) {
    let cursor = at;
    const drive = isFrameLetter(frame.charAt(cursor)) && frame.charAt(cursor + 1) === ':';
    if (drive) cursor += 2;
    const pathStart = cursor;
    while (cursor < frame.length && isFramePathChar(frame.charAt(cursor))) cursor += 1;
    if (cursor === pathStart) {
      at += 1;
      continue;
    }
    const file = frame.slice(at, cursor);
    const body = drive ? file.slice(2) : file;
    if (hasFrameExtension(body) && frame.charAt(cursor) === ':') {
      let digitsEnd = cursor + 1;
      while (digitsEnd < frame.length && isFrameDigit(frame.charAt(digitsEnd))) digitsEnd += 1;
      if (digitsEnd > cursor + 1) {
        let length = digitsEnd - at;
        if (frame.charAt(digitsEnd) === ':') {
          let columnEnd = digitsEnd + 1;
          while (columnEnd < frame.length && isFrameDigit(frame.charAt(columnEnd))) {
            columnEnd += 1;
          }
          if (columnEnd > digitsEnd + 1) length = columnEnd - at;
        }
        return { file, line: Number(frame.slice(cursor + 1, digitsEnd)), index: at, length };
      }
    }
    // A failed run can still start a drive-prefixed match at the letter right before the colon.
    if (
      !drive &&
      cursor > at &&
      frame.charAt(cursor) === ':' &&
      isFrameLetter(frame.charAt(cursor - 1))
    ) {
      at = cursor - 1;
    } else {
      at = cursor + 1;
    }
  }
  return null;
}

/**
 * **Three stack-frame dialects, one parser.** Python writes `File "x.py", line 12, in run`; V8 writes
 * `at run (src/x.ts:12:3)`; the JVM and Kotlin write `com.x.Foo.run(Foo.java:12)`. A frame that names no location is
 * not a frame and returns `null` rather than a guessed path.
 */
function parseStackFrame(raw: string): ParsedFrame | null {
  const frame = raw.trim();
  if (frame.length === 0) return null;

  const python = /File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+([^\s]+))?/u.exec(frame);
  if (python?.[1] !== undefined && python[2] !== undefined) {
    const symbol = python[3] === undefined ? null : frameFunction(python[3]);
    return { file: normaliseFramePath(python[1]), line: Number(python[2]), symbol };
  }

  const location = parseFrameLocation(frame);
  if (location === null) return null;

  const before = frame.slice(0, location.index);
  const after = frame.slice(location.index + location.length);
  let rawFunction: string | null = null;

  const atCall = /\bat\s+([\w.$<>]+)\s*\(/u.exec(frame);
  if (atCall?.[1] !== undefined) rawFunction = atCall[1];
  else {
    // `com.x.Foo.run(Foo.java:12)` and `Foo.run(x.ts:12)`: the callable sits immediately before the location's paren.
    const jvm = /([\w.$<>]+)\s*\($/u.exec(before);
    if (jvm?.[1] !== undefined) rawFunction = jvm[1];
    else if (after.startsWith(')')) rawFunction = null;
  }

  const symbol = rawFunction === null ? null : frameFunction(rawFunction);
  return { file: normaliseFramePath(location.file), line: location.line, symbol };
}

function matchRepositoryPath(candidate: string, files: readonly HostSourceFile[]): string | null {
  const needle = normaliseFramePath(candidate);
  const paths = files.map((file) => file.path);
  if (paths.includes(needle)) return needle;
  const suffix = `/${needle.replace(/^\/+/u, '')}`;
  const matches = paths
    .filter((path) => path.endsWith(suffix) || needle.endsWith(`/${path}`))
    .sort((left, right) => left.length - right.length || compareText(left, right));
  return matches[0] ?? null;
}

function frameSymbolIn(index: FileSymbolIndex, frameSymbol: string): string | null {
  const dot = frameSymbol.lastIndexOf('.');
  const last = dot < 0 ? frameSymbol : frameSymbol.slice(dot + 1);
  for (const symbol of index.symbols) {
    if (symbol.name === frameSymbol || symbol.name === last) return symbol.name;
  }
  return null;
}

function isTestPath(path: string): boolean {
  return (
    /(^|\/)(__tests__|tests?|spec)\//u.test(path) ||
    /\.(test|spec)\.[^/]+$/u.test(path) ||
    /(^|\/)test_[^/]+$/u.test(path) ||
    /_test\.[^/]+$/u.test(path) ||
    /[A-Z][A-Za-z0-9]*Test\.[^/]+$/u.test(path)
  );
}

function relatedTestsOf(
  files: readonly HostSourceFile[],
  targetPath: string | null,
  symbol: string | null,
): string[] {
  if (targetPath === null) return [];
  const stem = basename(targetPath, extname(targetPath));
  const needles = [stem, symbol].filter(
    (needle): needle is string => typeof needle === 'string' && needle.length >= 2,
  );
  return files
    .filter((file) => file.path !== targetPath && isTestPath(file.path))
    .filter((file) => needles.some((needle) => file.text.includes(needle)))
    .map((file) => file.path)
    .sort((left, right) => compareText(left, right));
}

function symptomTokens(request: HostLocalizeRequest): string[] {
  const text = [request.symptom, request.alertName, request.service]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLowerCase();
  const tokens = new Set<string>();
  for (const match of text.matchAll(/[a-z0-9_$]+/gu)) {
    const token = match[0];
    if (token.length >= 3) tokens.add(token);
  }
  return [...tokens].sort();
}

interface SymptomMatch {
  path: string;
  line: number;
  score: number;
}

function searchBySymptom(
  files: readonly HostSourceFile[],
  tokens: readonly string[],
  indexes: ReadonlyMap<string, FileSymbolIndex>,
): SymptomMatch | null {
  if (tokens.length === 0) return null;
  let best: SymptomMatch | null = null;
  const tokenSet = new Set(tokens);
  for (const file of files) {
    const lowerPath = file.path.toLowerCase();
    const lowerText = file.text.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (lowerPath.includes(token)) score += 5;
      let occurrences = 0;
      for (const line of lowerText.split('\n')) if (line.includes(token)) occurrences += 1;
      score += Math.min(occurrences, 5);
    }
    if (score <= 0) continue;
    // **Files arrive sorted by path** and a tie keeps the earlier one, so equal scores are deterministic without a
    // second comparison - and a second comparison on sorted input would only ever take one side of its branch.
    const index = indexes.get(file.path)!;
    let line = 1;
    let bestLineHits = 0;
    for (let at = 0; at < index.lines.length; at += 1) {
      const lower = index.lines[at]!.toLowerCase();
      let hits = 0;
      for (const token of tokenSet) if (lower.includes(token)) hits += 1;
      if (hits > bestLineHits) {
        bestLineHits = hits;
        line = at + 1;
      }
    }
    if (best === null || score > best.score) best = { path: file.path, line, score };
  }
  return best;
}

function localizeFilesOf(request: HostLocalizeRequest, maxFiles: number): HostSourceFile[] {
  if (request.files !== undefined) {
    return uniqueSortedFiles(checkedFiles(request.files, 'files'));
  }
  const directory = resolve(request.repository);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new HostContractError(
      'E_CODE_ANALYZER_INPUT',
      'localizeFault needs files or a repository directory path',
    );
  }
  const tree = walkSourceFiles(directory, { maxFiles });
  if (tree.truncated) {
    throw new HostContractError(
      'E_CODE_ANALYZER_INPUT',
      `repository has more than ${maxFiles} source files; pass files explicitly`,
    );
  }
  return tree.files.map((path) => ({
    path,
    text: readFileSync(join(directory, path), 'utf8'),
  }));
}

interface LocalizeOutcome {
  file: string | null;
  line: number | null;
  symbol: string | null;
  confidence: number;
  reason: string;
}

function localizeWithFrame(
  frame: ParsedFrame,
  files: readonly HostSourceFile[],
  indexes: ReadonlyMap<string, FileSymbolIndex>,
): LocalizeOutcome | null {
  const matched = matchRepositoryPath(frame.file, files);
  if (matched === null) return null;
  const index = indexes.get(matched)!;
  if (frame.line < 1) {
    return {
      file: matched,
      line: null,
      symbol: null,
      confidence: 0.3,
      reason: `stack frame names ${matched} with an invalid line ${frame.line}`,
    };
  }
  if (frame.line > index.lines.length) {
    return {
      file: matched,
      line: frame.line,
      symbol: null,
      confidence: 0.3,
      reason: `stack frame names ${matched}:${frame.line}, beyond the file's ${index.lines.length} lines`,
    };
  }
  const enclosing = symbolAt(index, frame.line);
  if (enclosing !== null) {
    return {
      file: matched,
      line: frame.line,
      symbol: enclosing.name,
      confidence: 0.95,
      reason: `stack frame resolves to ${matched}:${frame.line} inside ${enclosing.name}`,
    };
  }
  if (frame.symbol !== null) {
    const declared = frameSymbolIn(index, frame.symbol);
    if (declared !== null) {
      return {
        file: matched,
        line: frame.line,
        symbol: declared,
        confidence: 0.85,
        reason: `stack frame names ${matched}:${frame.line}; the frame function matches ${declared}`,
      };
    }
  }
  return {
    file: matched,
    line: frame.line,
    symbol: null,
    confidence: 0.6,
    reason: `stack frame resolves to ${matched}:${frame.line}, which is outside a declaration`,
  };
}

function locateOutcome(
  request: HostLocalizeRequest,
  files: readonly HostSourceFile[],
  indexes: ReadonlyMap<string, FileSymbolIndex>,
): LocalizeOutcome {
  const frame = typeof request.stackFrame === 'string' ? parseStackFrame(request.stackFrame) : null;
  let frameMiss: string | null = null;
  if (frame !== null) {
    const fromFrame = localizeWithFrame(frame, files, indexes);
    if (fromFrame !== null) return fromFrame;
    frameMiss = `stack frame file ${frame.file} is not in the repository`;
  }

  const tokens = symptomTokens(request);
  const match = searchBySymptom(files, tokens, indexes);
  const prefix = frameMiss === null ? '' : `${frameMiss}; `;
  if (match === null) {
    return {
      file: null,
      line: null,
      symbol: null,
      confidence: 0,
      reason:
        tokens.length === 0
          ? `${prefix}no stack frame and no symptom token to search for`
          : `${prefix}symptom tokens matched no file`,
    };
  }
  const index = indexes.get(match.path)!;
  const symbol = symbolAt(index, match.line)?.name ?? null;
  return {
    file: match.path,
    line: match.line,
    symbol,
    confidence: 0.35,
    reason: `${prefix}symptom tokens matched ${match.path}`,
  };
}

/** Options for the real provider; the detection root is passed through to `describe()`. */
export interface CodeAnalyzerProviderOptions extends HostDetectOptions {
  /**
   * Ceiling on source files read from disk for `localizeFault` when the request omits `files`. Defaults to
   * `MAX_LOCALIZE_FILES`; a checkout over the ceiling is refused with `E_CODE_ANALYZER_INPUT`, never truncated.
   */
  maxLocalizeFiles?: number;
}

/**
 * **The provider that runs the analyzer engines.** Detection is evaluated on every call, so a host that builds the
 * packages after creating the provider sees `degraded` turn off without reconstructing it.
 */
export function createCodeAnalyzerProvider(
  options: CodeAnalyzerProviderOptions = {},
): HostProvider {
  const status = (): HostDescribeResult => describeHost(options);
  const maxLocalizeFiles = options.maxLocalizeFiles ?? MAX_LOCALIZE_FILES;

  return {
    kind: 'code-analyzer',
    describe: status,
    async reviewPullRequest(request: HostReviewRequest): Promise<HostReviewResult> {
      requireRepository(request);
      const diffs = diffsOfRequest(request);
      const files = checkedFiles(request.files ?? [], 'files');
      const sourceContents = new Map(files.map((file) => [file.path, file.text]));
      const swarm = new ReviewSwarm(new InMemoryGraphStore());
      const result = await swarm.review(request.repository, diffs, sourceContents);
      const comments = hostCommentsOf(result);
      const critical = comments.filter((comment) => comment.severity === 'critical').length;
      const major = comments.filter((comment) => comment.severity === 'high').length;
      return {
        provider: 'code-analyzer',
        upstream: HOST_ENGINE_UPSTREAM,
        repository: request.repository,
        prNumber: request.prNumber ?? null,
        commit: request.commit ?? null,
        decision: hostDecisionOf(result.decision.recommendation),
        summary: {
          findings: comments.length,
          critical,
          major,
          mergeRecommendation: result.decision.recommendation,
          filesReviewed: new Set(diffs.map((diff) => diff.filePath)).size,
        },
        comments,
        reviewId: reviewIdOf(request),
        degraded: !status().available,
      };
    },
    async localizeFault(request: HostLocalizeRequest): Promise<HostLocalizeResult> {
      requireRepository(request);
      const files = localizeFilesOf(request, maxLocalizeFiles);
      const indexes = new Map<string, FileSymbolIndex>();
      for (const file of files) indexes.set(file.path, buildSymbolIndex(file.path, file.text));
      const outcome = locateOutcome(request, files, indexes);
      return {
        provider: 'code-analyzer',
        upstream: HOST_ENGINE_UPSTREAM,
        repository: request.repository,
        service: request.service ?? null,
        file: outcome.file,
        line: outcome.line,
        symbol: outcome.symbol,
        confidence: outcome.confidence,
        reason: outcome.reason,
        symptom: request.symptom ?? null,
        relatedTests: relatedTestsOf(files, outcome.file, outcome.symbol),
        degraded: !status().available,
      };
    },
    async indexRepository(request: HostIndexRequest): Promise<HostIndexResult> {
      requireRepository(request);
      const files = uniqueSortedFiles(checkedFiles(request.files, 'files'));
      const goMod =
        files.find((file) => file.path === 'go.mod') ??
        files.find((file) => file.path.endsWith('/go.mod'));
      const goModule =
        goMod === undefined ? null : (/^\s*module\s+(\S+)/mu.exec(goMod.text)?.[1] ?? null);
      const repoOptions: RepoIndexOptions = goModule === null ? {} : { goModule };
      const index = buildRepoIndex(files, repoOptions);
      const importsByPath = new Map<string, HostIndexImport[]>();
      for (const statement of index.imports) {
        const bucket = importsByPath.get(statement.fromPath) ?? [];
        bucket.push({
          specifier: statement.specifier,
          line: statement.line,
          target: statement.target,
          why: statement.why,
        });
        importsByPath.set(statement.fromPath, bucket);
      }
      const indexFiles: HostIndexFile[] = [...index.files.entries()]
        .sort(([left], [right]) => compareText(left, right))
        .map(([path, symbolIndex]) => ({
          path,
          symbols: symbolIndex.symbols.map((symbol) => ({
            name: symbol.name,
            kind: symbol.kind,
            startLine: symbol.startLine,
            endLine: symbol.endLine,
            exported: symbol.exported,
          })),
          imports: (importsByPath.get(path) ?? []).sort(
            (left, right) => left.line - right.line || compareText(left.specifier, right.specifier),
          ),
        }));
      const edgeKeys = new Set<string>();
      const edges: HostIndexEdge[] = [];
      for (const reference of index.references) {
        const key = `${reference.fromPath}\u0000${reference.toPath}`;
        if (edgeKeys.has(key)) continue;
        edgeKeys.add(key);
        edges.push({ from: reference.fromPath, to: reference.toPath });
      }
      edges.sort(
        (left, right) => compareText(left.from, right.from) || compareText(left.to, right.to),
      );
      return {
        provider: 'code-analyzer',
        upstream: HOST_ENGINE_UPSTREAM,
        repository: request.repository,
        commit: request.commit ?? null,
        files: indexFiles,
        edges,
        digest: indexDigestOf(request),
        degraded: !status().available,
      };
    },
  };
}

/** A fixture value or a function producing one for a given request. */
export type ReferenceValue<T, R> = T | ((request: R) => T | Promise<T>);

/** Deterministic shapes a host integration test can supply to the reference provider. */
export interface ReferenceFixtures {
  describe?: HostDescribeResult;
  reviewPullRequest?: ReferenceValue<HostReviewResult, HostReviewRequest>;
  localizeFault?: ReferenceValue<HostLocalizeResult, HostLocalizeRequest>;
  indexRepository?: ReferenceValue<HostIndexResult, HostIndexRequest>;
}

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

async function fixtureValue<T, R>(
  fixture: ReferenceValue<T, R> | undefined,
  request: R,
): Promise<T | null> {
  if (fixture === undefined) return null;
  const value =
    typeof fixture === 'function'
      ? await (fixture as (input: R) => T | Promise<T>)(request)
      : fixture;
  return cloneValue(value);
}

function referenceDescribe(fixture: HostDescribeResult | undefined): HostDescribeResult {
  if (fixture !== undefined) return cloneValue(fixture);
  const detection: HostDetection = { found: false, built: false, root: null, packages: [] };
  return {
    provider: 'reference',
    contractVersion: HOST_CONTRACT_VERSION,
    available: false,
    detection,
    degraded: true,
    reason: 'reference provider selected; no code-analyzer installation was consulted',
  };
}

/**
 * **The deterministic reference provider.** Every method returns its fixture, or — when no fixture was supplied — an
 * explicit empty document whose `degraded` flag is `true`. It exists so a host can build and test its side of the
 * contract before any analyzer package is built; it never pretends to have reviewed code.
 */
export function createReferenceProvider(fixtures: ReferenceFixtures = {}): HostProvider {
  return {
    kind: 'reference',
    describe(): HostDescribeResult {
      return referenceDescribe(fixtures.describe);
    },
    async reviewPullRequest(request: HostReviewRequest): Promise<HostReviewResult> {
      requireRepository(request);
      const fixture = await fixtureValue(fixtures.reviewPullRequest, request);
      if (fixture !== null) return fixture;
      return {
        provider: 'reference',
        upstream: HOST_REFERENCE_UPSTREAM,
        repository: request.repository,
        prNumber: request.prNumber ?? null,
        commit: request.commit ?? null,
        decision: 'approve',
        summary: {
          findings: 0,
          critical: 0,
          major: 0,
          mergeRecommendation: 'approve',
          filesReviewed: request.files?.length ?? 0,
        },
        comments: [],
        reviewId: reviewIdOf(request),
        degraded: true,
      };
    },
    async localizeFault(request: HostLocalizeRequest): Promise<HostLocalizeResult> {
      requireRepository(request);
      const fixture = await fixtureValue(fixtures.localizeFault, request);
      if (fixture !== null) return fixture;
      return {
        provider: 'reference',
        upstream: HOST_REFERENCE_UPSTREAM,
        repository: request.repository,
        service: request.service ?? null,
        file: null,
        line: null,
        symbol: null,
        confidence: 0,
        reason: 'reference provider has no localization fixture',
        symptom: request.symptom ?? null,
        relatedTests: [],
        degraded: true,
      };
    },
    async indexRepository(request: HostIndexRequest): Promise<HostIndexResult> {
      requireRepository(request);
      checkedFiles(request.files, 'files');
      const fixture = await fixtureValue(fixtures.indexRepository, request);
      if (fixture !== null) return fixture;
      return {
        provider: 'reference',
        upstream: HOST_REFERENCE_UPSTREAM,
        repository: request.repository,
        commit: request.commit ?? null,
        files: [],
        edges: [],
        digest: indexDigestOf(request),
        degraded: true,
      };
    },
  };
}
