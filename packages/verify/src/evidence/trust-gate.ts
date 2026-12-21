// @code-analyzer/verify — the trust gate is the boundary between a proof assistant and a wish.
//
// It refuses the classic proof holes (`assume`, `admit`, `sorry`, `axiom`, `{:verify false}`,
// `decreases *`) and requires the verified bytes to be the released bytes. An explicit TRUSTED note
// must exist so every trusted boundary is visible to a reader.

export interface TrustGateInput {
  readonly specText: string;
  readonly sourceHash: string;
  readonly releaseHash: string;
  readonly trustedNotes?: readonly string[];
}

export interface TrustGateVerdict {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly trustedNoteCount: number;
}

const FORBIDDEN_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'assume', pattern: /\bassume\b/i },
  { label: 'admit', pattern: /\badmit\b/i },
  { label: 'sorry', pattern: /\bsorry\b/i },
  { label: 'axiom', pattern: /\baxiom\b/i },
  { label: '{:verify false}', pattern: /\{:\s*verify\s+false\s*\}/i },
  { label: 'decreases *', pattern: /\bdecreases\s+\*/i },
];

/** Evaluate the trust gate. Every violation is named; a boolean alone would hide which hole opened. */
export function trustGate(input: TrustGateInput): TrustGateVerdict {
  const violations: string[] = [];
  for (const { label, pattern } of FORBIDDEN_PATTERNS) {
    if (pattern.test(input.specText)) violations.push(`forbidden proof hole: ${label}`);
  }
  if (input.sourceHash !== input.releaseHash) {
    violations.push('source bytes differ from the released bytes');
  }
  const notes = input.trustedNotes ?? [];
  const inlineTrusted = /\bTRUSTED:/i.test(input.specText);
  if (notes.length === 0 && !inlineTrusted) {
    violations.push('no TRUSTED note records the trusted boundary');
  }
  return { ok: violations.length === 0, violations, trustedNoteCount: notes.length };
}
