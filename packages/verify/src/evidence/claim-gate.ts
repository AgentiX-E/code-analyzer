// @code-analyzer/verify — the public-claim gate refuses language that turns bounded evidence into a
// universal theorem. It is intentionally phrase-based: a reviewer can read every pattern, and the
// same function is tested with both a real document and an injected over-claim.

const FORBIDDEN_CLAIMS: readonly RegExp[] = [
  /\b(?:all|every)\s+(?:33|34|supported|programming)\s+languages?\s+(?:are|is)\s+(?:formally\s+)?(?:proven|verified)\b/i,
  /\b(?:33|34)\s+languages?\s+(?:are\s+|is\s+)?(?:formally\s+)?proven\b/i,
  /\bproven\s+for\s+all\s+(?:supported\s+)?languages?\b/i,
  /\b(?:guarantees?|ensures?|has)\s+zero\s+(?:vulnerabilities|false\s+positives)\b/i,
  /\bzero\s+(?:vulnerabilities|false\s+positives)\s+(?:for|across)\s+all\b/i,
  /\bformally\s+verified\s+for\s+all\s+inputs\b/i,
  /\b100%\s+(?:sound|proven)\b/i,
];

/** Return every forbidden claim found in `text`; an empty array means the text passed. */
export function claimGate(text: string): readonly string[] {
  const hits: string[] = [];
  for (const pattern of FORBIDDEN_CLAIMS) {
    const match = pattern.exec(text);
    if (match !== null) hits.push(match[0]);
  }
  return hits;
}
