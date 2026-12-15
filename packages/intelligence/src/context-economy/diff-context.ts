// @code-analyzer/intelligence — a conservative projection of a diff's unchanged context lines
//
// **Why this compressor exists.** R-267 implemented the context-economy contract (eight byte-level invariants, a
// versioned corpus) and R-268 wires it into the review prompt path behind an off-by-default switch so a paid arm can
// measure both the saved bytes and the answer change before any default moves. The target is a unified diff: every
// added and removed line is a change and is copied verbatim, while the unchanged lines a hunk carries on either side of
// a change are context. **Dropping most of a run of unchanged lines and replacing it with one line-numbered marker is
// the projection**, and every kept line is declared as a copied span in UTF-8 byte coordinates.
//
// **Why line numbers are in the marker.** A finding is placed in the new file by counting lines from the hunk header,
// and a projection that deleted context without saying which new-file line came next would shift every line after the
// deletion. The marker names the next new-file line so the coordinates stay recoverable; a run whose replacement would
// not be strictly smaller is kept whole, so the projection cannot grow a payload on a short hunk.
//
// **What is deliberately not projected.** The diff's target lines, its hunk headers, its file headers, and any line
// outside a hunk are untouched. The invariants in `projection.ts` still run over the result: a compressor bug yields the
// original string with a receipt naming the reason.

import type { Compression, CopiedSpan } from './projection.js';

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

type Piece =
  | { readonly kind: 'copy'; readonly index: number }
  | { readonly kind: 'marker'; readonly text: string };

function markerFor(dropped: number, nextNewLine: number): string {
  return `... [${String(dropped)} unchanged context line${dropped === 1 ? '' : 's'} omitted; next new-file line is ${String(nextNewLine)}] ...`;
}

/**
 * **Project unchanged diff context lines, keeping every change line and every coordinate.**
 *
 * For a run of more than two context lines inside a hunk, at most one line adjacent to each neighbouring change is
 * kept: the last line of a leading run, the first line of a trailing run, and both ends of a run between two changes.
 * The omitted lines are replaced by a single marker. A run whose replacement is not byte-smaller than the original run
 * is kept whole. Lines outside hunks, hunk headers, file headers, added lines and removed lines are copied verbatim.
 */
export function diffContextCompressor(original: string): Compression {
  const lines = original.split('\n');
  const sourceStarts: number[] = new Array<number>(lines.length);
  let sourceByte = 0;
  for (let at = 0; at < lines.length; at += 1) {
    sourceStarts[at] = sourceByte;
    sourceByte += byteLength(lines[at]!) + (at < lines.length - 1 ? 1 : 0);
  }

  const pieces: Piece[] = [];
  let inHunk = false;
  let nextNewLine = 0;
  let at = 0;

  while (at < lines.length) {
    const line = lines[at]!;
    const header = HUNK_HEADER.exec(line);
    if (header !== null) {
      inHunk = true;
      nextNewLine = Number(header[1]);
      pieces.push({ kind: 'copy', index: at });
      at += 1;
      continue;
    }
    if (line.startsWith('diff --git ') || line.startsWith('@@')) {
      // A second `@@` header that did not match the regex is still a header and ends the previous hunk.
      inHunk = false;
      pieces.push({ kind: 'copy', index: at });
      at += 1;
      continue;
    }
    if (!inHunk) {
      pieces.push({ kind: 'copy', index: at });
      at += 1;
      continue;
    }
    if (line.startsWith(' ')) {
      let end = at;
      while (end < lines.length && lines[end]!.startsWith(' ')) end += 1;
      const runLength = end - at;
      // `at` is always past the hunk header inside a hunk, so the clamp only keeps the index type-safe.
      const previous = lines[Math.max(0, at - 1)]!;
      const next = end < lines.length ? lines[end]! : '';
      const previousIsChange = previous.startsWith('+') || previous.startsWith('-');
      const nextIsChange = next.startsWith('+') || next.startsWith('-');
      if (runLength > 2 && (previousIsChange || nextIsChange)) {
        const kept = new Set<number>();
        if (nextIsChange) kept.add(end - 1);
        if (previousIsChange) kept.add(at);
        const candidate: Piece[] = [];
        let cursor = at;
        for (const keep of [...kept].sort((left, right) => left - right)) {
          if (keep > cursor) {
            candidate.push({
              kind: 'marker',
              text: markerFor(keep - cursor, nextNewLine + (keep - at)),
            });
          }
          candidate.push({ kind: 'copy', index: keep });
          cursor = keep + 1;
        }
        if (cursor < end) {
          candidate.push({
            kind: 'marker',
            text: markerFor(end - cursor, nextNewLine + runLength),
          });
        }
        const candidateText = candidate
          .map((piece) => (piece.kind === 'copy' ? lines[piece.index]! : piece.text))
          .join('\n');
        const originalText = lines.slice(at, end).join('\n');
        if (byteLength(candidateText) < byteLength(originalText)) {
          pieces.push(...candidate);
        } else {
          for (let index = at; index < end; index += 1) pieces.push({ kind: 'copy', index });
        }
      } else {
        for (let index = at; index < end; index += 1) pieces.push({ kind: 'copy', index });
      }
      // Context lines advance the new-file counter whether or not they were copied.
      nextNewLine += runLength;
      at = end;
      continue;
    }
    if (line.startsWith('+')) nextNewLine += 1;
    pieces.push({ kind: 'copy', index: at });
    at += 1;
  }

  const outLines: string[] = [];
  const spans: CopiedSpan[] = [];
  let outputByte = 0;
  for (let position = 0; position < pieces.length; position += 1) {
    if (position > 0) outputByte += 1;
    const piece = pieces[position]!;
    if (piece.kind === 'marker') {
      outputByte += byteLength(piece.text);
      outLines.push(piece.text);
      continue;
    }
    const text = lines[piece.index]!;
    const bytes = byteLength(text);
    if (bytes > 0) {
      spans.push({
        from: outputByte,
        to: outputByte + bytes,
        sourceFrom: sourceStarts[piece.index]!,
        sourceTo: sourceStarts[piece.index]! + bytes,
      });
    }
    outputByte += bytes;
    outLines.push(text);
  }

  return { text: outLines.join('\n'), spans };
}
