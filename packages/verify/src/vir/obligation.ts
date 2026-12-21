// @code-analyzer/verify — a verification obligation is the one shape every backend consumes.
//
// The obligation names the subject, the supported fragment, the property and the semantics gaps. It
// refuses to enter the queue when the gaps are empty: "we thought of nothing" is not an argument that
// no semantic gap exists. The id is deterministic so a ledger row can be replayed across machines.

import { createHash } from 'node:crypto';

import type { BackendDescriptor } from './registry.js';

export type PropertyKind = 'invariant' | 'liveness' | 'contract' | 'schema';

export interface ObligationSubject {
  readonly lang: string;
  readonly file: string;
  readonly symbol: string;
  readonly hostRegistered: boolean;
}

export interface ObligationProperty {
  readonly kind: PropertyKind;
  readonly spec: string;
}

export interface SourceRef {
  readonly file: string;
  readonly line: number;
  readonly hash: string;
}

export interface VerificationObligation {
  readonly id: string;
  readonly subject: ObligationSubject;
  readonly fragment: string;
  readonly property: ObligationProperty;
  readonly sourceRef: SourceRef;
  readonly semantics: { readonly gaps: readonly string[] };
  readonly backend?: BackendDescriptor;
}

export interface MakeObligationInput {
  readonly subject: ObligationSubject;
  readonly fragment: string;
  readonly property: ObligationProperty;
  readonly sourceRef: SourceRef;
  readonly semantics: { readonly gaps: readonly string[] };
  readonly backend?: BackendDescriptor;
}

/** sha256(lang|file|symbol|property.kind|property.spec) first 16 hex characters. */
export function obligationId(subject: ObligationSubject, property: ObligationProperty): string {
  return createHash('sha256')
    .update([subject.lang, subject.file, subject.symbol, property.kind, property.spec].join('|'))
    .digest('hex')
    .slice(0, 16);
}

/** Construct and validate an obligation. Missing semantics gaps are rejected, never defaulted. */
export function makeObligation(input: MakeObligationInput): VerificationObligation {
  if (input.semantics.gaps.length === 0) {
    throw new Error('verification obligation must declare its semantics gaps explicitly');
  }
  const id = obligationId(input.subject, input.property);
  return {
    id,
    subject: { ...input.subject },
    fragment: input.fragment,
    property: { ...input.property },
    sourceRef: { ...input.sourceRef },
    semantics: { gaps: [...input.semantics.gaps] },
    ...(input.backend === undefined ? {} : { backend: input.backend }),
  };
}
