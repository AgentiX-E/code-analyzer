// @code-analyzer/verify — a backend distribution is usable only when its files match the checksum
// manifest. A missing binary is `missing` (reported as skipped), a mismatched byte is a hard failure;
// neither is ever silently treated as a passing run.

export interface ProvisionReport {
  readonly ok: boolean;
  readonly checked: number;
  readonly missing: readonly string[];
  readonly mismatched: readonly string[];
}

/** Compare every manifest entry against the digest the environment actually provides. */
export function verifyChecksums(
  manifest: Readonly<Record<string, string>>,
  present: (name: string) => string | undefined,
): ProvisionReport {
  const missing: string[] = [];
  const mismatched: string[] = [];
  for (const [name, expected] of Object.entries(manifest)) {
    const actual = present(name);
    if (actual === undefined) missing.push(name);
    else if (actual !== expected) mismatched.push(name);
  }
  return {
    ok: missing.length === 0 && mismatched.length === 0,
    checked: Object.keys(manifest).length,
    missing: missing.sort(),
    mismatched: mismatched.sort(),
  };
}
