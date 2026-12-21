// @code-analyzer/verify — the in-repo formal adapter is a thin door over R-203 `deliverFormalVerdict`.
//
// It does not re-derive a verdict and does not change the extraction or replay logic. It maps the
// already-gated `SourceFsmVerdict` vocabulary onto the backend contract so an obligation queue can
// route to it, and so eight languages reach one adapter instead of eight new implementations.

import { createHash } from 'node:crypto';

import {
  deliverFormalVerdict,
  type FormalDelivery,
  type FormalLanguage,
} from '@code-analyzer/intelligence';

import {
  DEFAULT_TOOL_NAME,
  DEFAULT_TOOL_VERSION,
  type AdapterResult,
  type BackendAdapter,
  type VerificationContext,
} from './contract.js';

import type { VerificationObligation } from '../vir/obligation.js';

export const FORMAL_LANGUAGES: readonly FormalLanguage[] = [
  'typescript',
  'java',
  'javascript',
  'python',
  'groovy',
  'kotlin',
  'swift',
  'arkts',
];

export const IN_REPO_FORMAL_ID = 'in-repo-formal-fsm';
export const IN_REPO_FORMAL_DIGEST = createHash('sha256')
  .update('in-repo-formal-fsm/v1:deliverFormalVerdict')
  .digest('hex');

/** Run the real delivery entry for an obligation and map its verdict to the adapter vocabulary. */
export function runInRepoFormal(
  obligation: VerificationObligation,
  context?: VerificationContext,
): AdapterResult {
  const language = obligation.subject.lang;
  if (!(FORMAL_LANGUAGES as readonly string[]).includes(language)) {
    return { kind: 'refused', reason: `no in-repo extraction class for '${language}'` };
  }
  if (context === undefined) {
    return { kind: 'refused', reason: 'source context is required for the in-repo formal adapter' };
  }
  const delivery = deliverFormalVerdict({
    machine: obligation.property.spec,
    file: obligation.subject.file,
    source: context.source,
    ...(context.replaySource === undefined ? {} : { replaySource: context.replaySource }),
    language: language as FormalLanguage,
    initial: context.initial,
    invariants: context.invariants,
    ...(context.cap === undefined ? {} : { cap: context.cap }),
    toolName: context.toolName ?? DEFAULT_TOOL_NAME,
    toolVersion: context.toolVersion ?? DEFAULT_TOOL_VERSION,
    invariantSentences: context.invariantSentences ?? {},
  });

  return mapFormalDelivery(delivery);
}

/** Map one already-gated delivery onto the adapter vocabulary; exported for exhaustive table tests. */
export function mapFormalDelivery(delivery: FormalDelivery): AdapterResult {
  const verdict = delivery.verdict;
  switch (verdict.kind) {
    case 'holds':
      return { kind: 'holds', evidence: { sourceSha: delivery.sourceSha, verdict } };
    case 'confirmed-finding':
      return {
        kind: 'confirmed-finding',
        evidence: { sourceSha: delivery.sourceSha, verdict, fingerprints: delivery.fingerprints },
      };
    case 'model-false-positive':
      return { kind: 'model-false-positive', reason: verdict.reason };
    case 'disagree':
      return {
        kind: 'disagree',
        reason: verdict.reasons.map((r) => `${r.field}: ${r.detail}`).join('; '),
      };
    case 'budget-exceeded':
      return { kind: 'budget-exceeded', reason: `state budget ${verdict.cap} exceeded` };
  }
}

/** Construct the registered adapter with the pinned id and digest. */
export function createInRepoFormalAdapter(): BackendAdapter {
  return {
    id: IN_REPO_FORMAL_ID,
    digest: IN_REPO_FORMAL_DIGEST,
    verify: runInRepoFormal,
  };
}
