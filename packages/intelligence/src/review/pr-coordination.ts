// @code-analyzer/intelligence — Cross-PR coordination (R-272)
//
// **The story.** Alice opens PR #1 and Bob opens PR #2 against the same base. Git reports both as mergeable in
// isolation, yet the two changes touch the same file, the same base lines, or the same design concept. A reviewer
// reading one PR cannot see the other; by the time the second PR is rebased the collision is expensive to unwind. This
// module compares normalised pull-request changes against their shared base and returns the conflict **plus the
// notifications both authors are owed**.
//
// **What it borrows.** The deterministic overlap lanes follow the two lanes Mira (Apache-2.0) ships — shared files /
// symbols for merge-conflict risk and title similarity for duplicate effort — with stacked branches suppressed the way
// Mira suppresses them. The semantic split between overlapping hunks, shared symbols, competing definitions and
// duplicate intent is grounded in the merge-conflict literature: Leuson Da Silva et al. (ICSME 2020) separate textual
// from behavioural interference, and ConflictLens (SEKE 2025) shows that semantic conflicts occur when concurrent
// changes violate each other's invariants even when a textual merge is clean. There is no model call: every finding is
// a deterministic fact about the two patches, which is what makes it replayable at zero cost.

import type {
  CrossPrConflictKind,
  PrConflictFinding,
  PrConflictNotification,
  PrCoordinationReport,
  PrFilePatch,
  PrRef,
  PullRequestChange,
} from '@code-analyzer/shared';

/** One added line from a patch, carrying the line number it occupies in the new file. */
export interface ParsedAddedLine {
  readonly text: string;
  readonly line: number;
}

/** One unified-diff hunk, with base (`-`) and new (`+`) coordinates kept separate. */
export interface ParsedHunk {
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
  readonly added: readonly ParsedAddedLine[];
  readonly removed: readonly string[];
  readonly context: readonly string[];
}

/** A parsed file change used by both coordination and precedent matching. */
export interface ParsedPrFile {
  readonly path: string;
  readonly hunks: readonly ParsedHunk[];
  readonly added: readonly ParsedAddedLine[];
  readonly removed: readonly string[];
  readonly addedTokens: ReadonlySet<string>;
  readonly changedTokens: ReadonlySet<string>;
  readonly addedDeclarations: ReadonlySet<string>;
}

/** Keywords that carry no identity in a diff and would make every pair look like it shares a symbol. */
const CODE_STOPWORDS = new Set([
  'async',
  'await',
  'boolean',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'default',
  'delete',
  'else',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'interface',
  'let',
  'new',
  'null',
  'number',
  'of',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'string',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
]);

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Split code or prose into lowercase identifier tokens, splitting camelCase and snake_case. */
export function codeTokens(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !CODE_STOPWORDS.has(token));
}

/** Extract declaration names introduced by added lines, across the languages this repository prioritises. */
export function declarationsOf(line: string): string[] {
  const found: string[] = [];
  const patterns: readonly RegExp[] = [
    /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|struct|fun|func)\s+([A-Za-z_$][\w$]*)/g,
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g,
    /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/g,
  ];
  for (const pattern of patterns) {
    for (const match of line.matchAll(pattern)) {
      const name = match[1] as string;
      if (name.length >= 3) found.push(name.toLowerCase());
    }
  }
  return found;
}

/** Parse every supplied file patch into hunks and identifier sets. */
export function parsePrFilePatches(files: readonly PrFilePatch[]): ParsedPrFile[] {
  const parsed: ParsedPrFile[] = [];
  for (const file of files) {
    const hunks: ParsedHunk[] = [];
    let current: {
      oldStart: number;
      oldEnd: number;
      newStart: number;
      newEnd: number;
      added: ParsedAddedLine[];
      removed: string[];
      context: string[];
    } | null = null;
    let newLine = 0;
    for (const raw of file.patch.split('\n')) {
      const header = HUNK_HEADER.exec(raw);
      if (header !== null) {
        const oldStart = Number(header[1]);
        const oldCount = header[2] === undefined ? 1 : Number(header[2]);
        const newStart = Number(header[3]);
        const newCount = header[4] === undefined ? 1 : Number(header[4]);
        current = {
          oldStart,
          oldEnd: oldCount === 0 ? oldStart : oldStart + oldCount - 1,
          newStart,
          newEnd: newCount === 0 ? newStart : newStart + newCount - 1,
          added: [],
          removed: [],
          context: [],
        };
        hunks.push(current);
        newLine = newStart;
        continue;
      }
      if (current === null) continue;
      if (raw.startsWith('+++') || raw.startsWith('---')) continue;
      if (raw.startsWith('+')) {
        current.added.push({ text: raw.slice(1), line: newLine });
        newLine += 1;
      } else if (raw.startsWith('-')) {
        current.removed.push(raw.slice(1));
      } else if (raw.startsWith(' ')) {
        current.context.push(raw.slice(1));
        newLine += 1;
      }
    }
    const added = hunks.flatMap((hunk) => [...hunk.added]);
    const removed = hunks.flatMap((hunk) => [...hunk.removed]);
    const addedTokens = new Set(added.flatMap((entry) => codeTokens(entry.text)));
    const changedTokens = new Set([...addedTokens, ...removed.flatMap((line) => codeTokens(line))]);
    const addedDeclarations = new Set(added.flatMap((entry) => declarationsOf(entry.text)));
    parsed.push({
      path: file.path,
      hunks,
      added,
      removed,
      addedTokens,
      changedTokens,
      addedDeclarations,
    });
  }
  return parsed;
}

interface PreparedChange {
  readonly change: PullRequestChange;
  readonly ref: PrRef;
  readonly files: Map<string, ParsedPrFile>;
}

function prepare(change: PullRequestChange): PreparedChange {
  const parsed = parsePrFilePatches(change.files);
  return {
    change,
    ref: {
      repo: change.repo,
      number: change.number,
      title: change.title,
      author: change.author,
    },
    files: new Map(parsed.map((file) => [file.path, file])),
  };
}

function normalizeBranch(ref: string): string {
  return ref.replace(/^refs\/heads\//, '').trim();
}

function overlapRange(a: ParsedHunk, b: ParsedHunk): boolean {
  return Math.max(a.oldStart, b.oldStart) <= Math.min(a.oldEnd, b.oldEnd);
}

interface PairSignal {
  readonly kind: CrossPrConflictKind;
  readonly paths: Set<string>;
  readonly evidence: string[];
}

const KIND_PRIORITY: Record<CrossPrConflictKind, number> = {
  merge_conflict: 3,
  competing_design: 2,
  semantic_interference: 1,
  duplicate_effort: 0,
};

const SEVERITY_BY_KIND: Record<CrossPrConflictKind, 'high' | 'medium'> = {
  merge_conflict: 'high',
  competing_design: 'high',
  semantic_interference: 'medium',
  duplicate_effort: 'medium',
};

const ACTION_BY_KIND: Record<CrossPrConflictKind, string> = {
  merge_conflict:
    'Rebase one pull request onto the other and split the overlapping lines before merging either.',
  competing_design:
    'Agree on one shared design/declaration and land it in the first pull request before the second.',
  semantic_interference:
    'Coordinate the shared symbols so both changes preserve each other’s invariants.',
  duplicate_effort:
    'Deduplicate the two pull requests into one implementation or stack them deliberately.',
};

function titleSimilarity(
  a: string,
  b: string,
): { readonly shared: readonly string[]; readonly jaccard: number } {
  const left = new Set(codeTokens(a));
  const right = new Set(codeTokens(b));
  const shared = [...left].filter((token) => right.has(token)).sort();
  const union = new Set([...left, ...right]);
  return { shared, jaccard: union.size === 0 ? 0 : shared.length / union.size };
}

/** Compare one prepared pair and return its strongest conflict signal, or null when the pair is clean. */
function comparePair(
  a: PreparedChange,
  b: PreparedChange,
): { readonly signal: PairSignal; readonly confidence: number } | null {
  const signals: PairSignal[] = [];
  const overlapPaths = new Set<string>();
  const overlapEvidence: string[] = [];
  const semanticPaths = new Set<string>();
  const semanticEvidence: string[] = [];

  for (const [path, fileA] of a.files) {
    const fileB = b.files.get(path);
    if (fileB === undefined) continue;
    for (const hunkA of fileA.hunks) {
      for (const hunkB of fileB.hunks) {
        if (!overlapRange(hunkA, hunkB)) continue;
        overlapPaths.add(path);
        overlapEvidence.push(
          `${path}: A edits base lines ${hunkA.oldStart}-${hunkA.oldEnd}; B edits base lines ${hunkB.oldStart}-${hunkB.oldEnd}`,
        );
      }
    }
    const sharedTokens = [...fileA.changedTokens]
      .filter((token) => fileB.changedTokens.has(token))
      .sort();
    if (sharedTokens.length > 0) {
      semanticPaths.add(path);
      semanticEvidence.push(`${path}: both touch ${sharedTokens.slice(0, 8).join(', ')}`);
    }
  }

  if (overlapPaths.size > 0) {
    signals.push({ kind: 'merge_conflict', paths: overlapPaths, evidence: overlapEvidence });
  }

  const declarationsA = new Set(
    [...a.files.values()].flatMap((file) => [...file.addedDeclarations]),
  );
  const declarationsB = new Set(
    [...b.files.values()].flatMap((file) => [...file.addedDeclarations]),
  );
  const sharedDeclarations = [...declarationsA].filter((name) => declarationsB.has(name)).sort();
  if (sharedDeclarations.length > 0) {
    signals.push({
      kind: 'competing_design',
      paths: new Set([...semanticPaths, ...overlapPaths]),
      evidence: [`both introduce the declaration(s): ${sharedDeclarations.slice(0, 8).join(', ')}`],
    });
  }

  if (semanticPaths.size > 0) {
    signals.push({
      kind: 'semantic_interference',
      paths: semanticPaths,
      evidence: semanticEvidence,
    });
  }

  const title = titleSimilarity(a.change.title, b.change.title);
  if (title.shared.length >= 2 && title.jaccard >= 0.5) {
    signals.push({
      kind: 'duplicate_effort',
      paths: new Set(),
      evidence: [`titles share ${title.shared.join(', ')} (Jaccard ${title.jaccard.toFixed(2)})`],
    });
  }

  if (signals.length === 0) return null;
  const strongest = [...signals].sort(
    (left, right) => KIND_PRIORITY[right.kind] - KIND_PRIORITY[left.kind],
  )[0]!;
  const confidence =
    strongest.kind === 'merge_conflict'
      ? 0.95
      : strongest.kind === 'competing_design'
        ? 0.85
        : strongest.kind === 'semantic_interference'
          ? Math.min(0.85, 0.55 + 0.05 * strongest.paths.size)
          : Math.min(0.85, 0.5 + 0.5 * title.jaccard);
  return { signal: strongest, confidence: Math.round(confidence * 100) / 100 };
}

function canonicalPair(
  a: PreparedChange,
  b: PreparedChange,
): readonly [PreparedChange, PreparedChange] {
  if (a.change.number <= b.change.number) return [a, b];
  return [b, a];
}

/**
 * Detect conflicts across a set of concurrent pull requests and produce one notification for each author of every
 * conflict. Pairs in different repositories, the same pull request twice and intentionally stacked branches are
 * reported as skipped rather than silently compared.
 */
export function detectCrossPrConflicts(
  pullRequests: readonly PullRequestChange[],
): PrCoordinationReport {
  const prepared = pullRequests.map(prepare);
  const conflicts: PrConflictFinding[] = [];
  const skippedPairs: { prA: PrRef; prB: PrRef; reason: string }[] = [];
  let checkedPairs = 0;

  for (let i = 0; i < prepared.length; i += 1) {
    for (let j = i + 1; j < prepared.length; j += 1) {
      const [left, right] = canonicalPair(prepared[i]!, prepared[j]!);
      const refA = left.ref;
      const refB = right.ref;
      if (refA.repo.toLowerCase() !== refB.repo.toLowerCase()) {
        skippedPairs.push({ prA: refA, prB: refB, reason: 'different repository' });
        continue;
      }
      if (refA.number === refB.number) {
        skippedPairs.push({ prA: refA, prB: refB, reason: 'same pull request' });
        continue;
      }
      const headA = normalizeBranch(left.change.headRef);
      const baseA = normalizeBranch(left.change.baseRef);
      const headB = normalizeBranch(right.change.headRef);
      const baseB = normalizeBranch(right.change.baseRef);
      if (headA === baseB || headB === baseA) {
        skippedPairs.push({ prA: refA, prB: refB, reason: 'stacked branches' });
        continue;
      }
      checkedPairs += 1;
      const compared = comparePair(left, right);
      if (compared === null) continue;
      const { signal, confidence } = compared;
      conflicts.push({
        prA: refA,
        prB: refB,
        kind: signal.kind,
        severity: SEVERITY_BY_KIND[signal.kind],
        confidence,
        paths: [...signal.paths].sort(),
        evidence: [...signal.evidence].sort(),
        summary: `PR #${refA.number} (@${refA.author}) and PR #${refB.number} (@${refB.author}) conflict as ${signal.kind}.`,
        suggestedAction: ACTION_BY_KIND[signal.kind],
      });
    }
  }

  const pairKey = (left: PrRef, right: PrRef, tail = ''): string =>
    `${left.repo}\u0000${String(left.number).padStart(8, '0')}\u0000${String(right.number).padStart(8, '0')}\u0000${tail}`;
  conflicts.sort((a, b) => pairKey(a.prA, a.prB).localeCompare(pairKey(b.prA, b.prB)));
  skippedPairs.sort((a, b) =>
    pairKey(a.prA, a.prB, a.reason).localeCompare(pairKey(b.prA, b.prB, b.reason)),
  );

  const notifications: PrConflictNotification[] = [];
  for (const conflict of conflicts) {
    for (const [recipientPr, counterpart] of [
      [conflict.prA, conflict.prB],
      [conflict.prB, conflict.prA],
    ] as const) {
      notifications.push({
        recipient: recipientPr.author,
        recipientPr,
        counterpart,
        kind: conflict.kind,
        severity: conflict.severity,
        message:
          `@${recipientPr.author}: your PR #${recipientPr.number} conflicts with PR #${counterpart.number} ` +
          `by @${counterpart.author} (${conflict.kind}). ${conflict.suggestedAction}`,
        evidence: conflict.evidence,
        suggestedAction: conflict.suggestedAction,
      });
    }
  }

  return { conflicts, notifications, checkedPairs, skippedPairs };
}
