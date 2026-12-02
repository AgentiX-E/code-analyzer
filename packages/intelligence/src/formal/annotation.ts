// @code-analyzer/intelligence — R-205: a grounded formal finding becomes a GitHub pull-request
// check-run annotation, and one that drifted from the source becomes NO annotation.
//
// **Why this exists.** R-198..204 built a trustworthy pipeline — cross-check, source grounding,
// SARIF, a reader report, a bundle and a CLI — but a `confirmed-finding` still could not appear on
// the pull request where a reviewer actually decides. The competitive norm settles the shape:
// reviewdog's `github-pr-annotations` reporter emits GitHub Actions workflow commands
// (`::error file=,line=,title=::message`) so a Runner posts the finding on the diff without a token
// that can write Checks; its `github-pr-check` reporter and conftest/cargo-deny's `--format sarif`
// emit the Checks API annotation object. This module produces BOTH shapes from one R-203 bundle.
//
// **The anti-fabrication invariant is the product difference.** A linter annotation says whatever
// the linter parsed, even when the source moved on. Ours is built only from a `confirmed-finding`
// whose every counterexample hop was replayed against the bytes on disk (R-200). A `holds`,
// `model-false-positive`, `disagree` or `budget-exceeded` verdict yields ZERO annotations in both
// shapes, and a confirmed violation with no grounded hop is skipped rather than given a made-up
// line — so a drifted finding can never become a red annotation on a PR.
//
// **Honest boundary.** This is a rendering surface over the one F2 extraction class, not new
// analysis. No network, no token, no Checks API call (the caller posts), no second extraction
// class, no liveness, no WASM, no leaderboard F1. It introduces no provider dependency.

import { fsmTraceV1 } from './sarif.js';

import type { FormalDelivery } from './deliver.js';

/** The annotation levels GitHub accepts on a check run. */
export type AnnotationLevel = 'error' | 'warning' | 'notice';

/** Optional rendering hints: the level and the reader sentences for a rule id. */
export interface AnnotationMeta {
  readonly level?: AnnotationLevel;
  readonly sentences?: Readonly<Record<string, string>>;
}

/** The domain annotation, pinned to one grounded hop. Camel-case; the Checks JSON maps to snake_case. */
export interface CheckRunAnnotation {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly level: AnnotationLevel;
  readonly title: string;
  readonly message: string;
  readonly fingerprint: string;
}

/**
 * Render every grounded violation of a delivery as one check-run annotation, pinned to its first
 * replayed hop. A non-`confirmed-finding` delivery yields an empty array; so does a confirmed
 * violation with no grounded hop (never invent a location).
 */
export function toCheckRunAnnotations(
  delivery: FormalDelivery,
  meta: AnnotationMeta,
): readonly CheckRunAnnotation[] {
  if (delivery.verdict.kind !== 'confirmed-finding') return [];
  const annotations: CheckRunAnnotation[] = [];
  for (const violation of delivery.verdict.violations) {
    const hop = violation.groundedHops[0];
    if (hop === undefined) continue;
    // Every anchor carries the repository-relative path from the validated spec's `file`; a hop
    // with no file cannot be produced by `deliverFormalVerdict`, so there is no fabricated fallback.
    const path = hop.anchor.file;
    const sentence = meta.sentences?.[violation.invariantId];
    const trace = violation.counterexample.join(' → ');
    const fingerprint = fsmTraceV1(violation.invariantId, violation.counterexample);
    const lead = sentence ?? violation.invariantId;
    const message =
      `${lead}: state can reach the forbidden condition through ${trace}. ` +
      `Replayed against the current source at ${path}:${hop.anchor.line}. ` +
      `fingerprint ${fingerprint}.`;
    annotations.push({
      path,
      startLine: hop.anchor.line,
      endLine: hop.anchor.line,
      level: meta.level ?? 'error',
      title: violation.invariantId,
      message,
      fingerprint,
    });
  }
  return annotations;
}

/** Escape a workflow-command PROPERTY value (`%`, CR, LF, `:`, `,`). */
function escapeProperty(value: string): string {
  return value
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C');
}

/** Escape a workflow-command DATA value (`%`, CR, LF) — colons are legal in the message body. */
function escapeData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/**
 * Render annotations as GitHub Actions workflow commands — the reviewdog
 * `github-pr-annotations` surface. One `::<level> file=,line=,endLine=,title=::<message>` line per
 * annotation; zero annotations render an empty string (a suppressed finding posts no PR noise).
 */
export function toAnnotationWorkflowCommands(annotations: readonly CheckRunAnnotation[]): string {
  return annotations
    .map((a) => {
      const props =
        `file=${escapeProperty(a.path)},` +
        `line=${a.startLine},` +
        `endLine=${a.endLine},` +
        `title=${escapeProperty(a.title)}`;
      return `::${a.level} ${props}::${escapeData(a.message)}`;
    })
    .join('\n');
}

/**
 * Render annotations as a JSON array of Checks API annotation objects (snake_case fields), ready
 * for a caller to POST to `POST /repos/{owner}/{repo}/check-runs/{id}/annotations`.
 */
export function toChecksAnnotationsJson(annotations: readonly CheckRunAnnotation[]): string {
  return JSON.stringify(
    annotations.map((a) => ({
      path: a.path,
      start_line: a.startLine,
      end_line: a.endLine,
      annotation_level: a.level,
      // The rule id is the title a reviewer recognises; every grounded violation declares one.
      title: a.title,
      message: a.message,
    })),
  );
}
