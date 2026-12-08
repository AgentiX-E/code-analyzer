# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |
| < 1.0   | :x:                |

## Reporting a Vulnerability

Please report security vulnerabilities to security@agentix.dev.

Do NOT create public GitHub issues for security vulnerabilities.

We aim to acknowledge reports within 48 hours and provide a fix within 14 days.

## Supply Chain Security

Code Analyzer implements multiple layers of supply chain security:

- **CodeQL SAST**: Static analysis on every push and PR
- **Dependency Review**: All dependency changes are reviewed for known vulnerabilities
- **SLSA Level 3**: Cryptographic build provenance via GitHub Actions
- **Sigstore Cosign**: Keyless signatures on all release artifacts
- **SHA-256 Checksums**: Published with every release
- **Zero Telemetry**: No usage data is collected

## Accepted findings, with the reason each is accepted

**Two of Scorecard's `PinnedDependenciesID` findings are dispositioned rather than fixed, and this is where that decision
is written down.** A dismissed alert with no reason is indistinguishable from a suppressed one; the reason is the
deliverable. **The alerts stay open in the repository's Security tab**: the automation token this repository is maintained
with carries no `security_events: write`, so the dismissal is recorded here rather than applied there - and a reader who
sees six open alerts should find this table before treating them as unexamined.

| finding                              | where                                                                    | why it stays                                                                                                                                                                                                                                                                                                                                                                                                 | what a fix would require                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `downloadThenRun not pinned by hash` | `.github/workflows/runnable-competitors.yml`, the `cubic` installer      | **The vendor publishes no pinnable artifact** - no npm package, no versioned tarball, only `curl https://cubic.dev/install \| bash`. The line exists to record _that_ fact: it is a capability probe (`\|\| echo` on failure) whose output is whether the tool can run unattended, and a hash of a script the vendor redeploys would be a hash of something else by the next run.                            | Nothing short of the vendor publishing a versioned artifact. **If one appears, the line becomes an `install-pinned.mjs` call and this row is deleted.**                                                                                                                                                           |
| `npmCommand not pinned by hash`      | `.github/workflows/vscode-ci.yml`, the production tree for the extension | `vsce` copies runtime dependencies without following symlinks, so a pnpm tree produces a broken `.vsix`; the step therefore rebuilds a flat tree with npm and no lockfile, because the workspace lock is pnpm's and cannot express this tree. **The shipped bundle is the esbuild output**, which inlines the workspace packages; the npm tree exists for the tree-sitter grammar packages `vsce` must copy. | A `package-lock.json` generated for a production-only manifest and installed with `npm ci`, which needs `prepare-prod.mjs` to write a separate build directory rather than rewriting `package.json` in place. **Queued, not skipped** - it is a release-path change and it is not being made under a docs commit. |

**Four more are Scorecard's administrative checks, and the reason each is not enabled is the same one**: this is a
single-maintainer repository that publishes every gate it runs, and a control that would require the maintainer to approve
his own pull request is the appearance of review rather than review.

| finding              | why it is not enabled                                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BranchProtectionID` | Required reviews on a repository with one committer means self-approval. The protections that carry weight here - CI required before a release, no rewrite of published history, a pre-push gate that runs the full suite - are enforced in `husky` and in the workflows, and are checkable in the log. |
| `CodeReviewID`       | Same control, same reason: the review that exists is the pre-push gate and the CI run, both public.                                                                                                                                                                                                     |
| `FuzzingID`          | No fuzz target. The parser's input distribution is the AACR diff corpus, which is 1 505 goldens over 200 pull requests of real code; a fuzzer's budget was priced and refused, and `docs/EVAL-CONTRACT.md` §17/§183 record the refusal.                                                                 |
| `CIIBestPracticesID` | A badge application, not a control: it asks for a questionnaire about practices this file and `CONTRIBUTING.md` already state.                                                                                                                                                                          |

## Security Features

- **RBAC**: 5 roles with 26 granular permissions
- **Audit Logging**: SHA-256 hash chain with tamper detection
- **Secret Scanning**: 16 pattern categories + Shannon entropy detection
- **Rate Limiting**: Token bucket algorithm per user/tool
- **100% Local Processing**: Code never leaves the machine
