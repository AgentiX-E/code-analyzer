# Code Analyzer — User Guide

**Version**: 1.0.0  
**Author**: Lambertyan

## Quick Start

```bash
npm install -g @code-analyzer/cli
npx embed-code download
code-analyzer analyze ./your-project
npx @code-analyzer/mcp  # Start the MCP server for AI agents (stdio by default with MCP_TRANSPORT=stdio)
```

## MCP Server (48 tools)

Add to your AI agent config:

```json
{ "mcpServers": { "code-analyzer": { "command": "npx", "args": ["@code-analyzer/mcp"] } } }
```

### Tool Categories

| Category     | Tools | Description                                                       |
| ------------ | :---: | ----------------------------------------------------------------- |
| Indexing     |   4   | analyze_repository, list_projects, delete_project, index_status   |
| Querying     |  10   | search_graph, search_code, semantic_search, trace_call_path, etc. |
| Change       |   4   | detect_changes, impact_analysis, route_map, check_cycles          |
| Review       |   2   | review_diff, review_file                                          |
| PR           |   2   | review_pr, check_standards                                        |
| Reports      |   3   | generate_report, export_report, get_recommendations               |
| Cross-Repo   |   7   | cross_repo_search, cross_repo_trace, cross_repo_impact, etc.      |
| Security     |   3   | pdg_query, taint_analysis, explain_taint                          |
| Standards    |   4   | list_standards, create_standard, manage_adr, install_skills       |
| Intelligence |   5   | trend_analysis, hotspot_detection, refactor_suggestion, etc.      |

## VS Code Extension

Copilot Chat Participant: `@code-analyzer /review`, `/explain`, `/impact`, `/find`, `/deps`, `/refactor`, `/test`, `/analyze`, `/coverage`, `/standards`

## CLI

```bash
code-analyzer init .                       # Write .code-analyzer/ (standards + config)
code-analyzer config                       # What a run would use, and which file set each value
code-analyzer analyze ./project --languages typescript,python
code-analyzer search "function"            # Search knowledge graph
code-analyzer locate "where is auth handled"   # Rank files a question is about, no index needed
code-analyzer review ./src --diff          # Review staged changes
code-analyzer review pr --repo . --pr 12 --token "$GITHUB_TOKEN" --format markdown
code-analyzer review-pr --from main --to feature
code-analyzer standards check --repo . --standard typescript-coding --format json
code-analyzer status                       # What is indexed, what is not
code-analyzer hitl open snapshot.json      # Open a HITL review task from a code-analyzer/hitl-snapshot/1 file
code-analyzer hitl annotate review-1 --path SKILL.md --start-line 3 --end-line 3 --quote "Refund by doubling non-negative amounts." --body "Name the guard explicitly."
code-analyzer hitl feedback review-1 --format regeneration   # Exact deterministic regeneration text
```

> **`code-analyzer config` answers "why is this not the value I set".** It prints every key with the layer that set it —
> `project`, `global`, `explicit`, `env:CODE_ANALYZER_MAX_FILES`, `default` — the layers it looked for and did not find,
> and every key in your file that this version does not know. `--json` gives the same as `{ config, origin, layers,
ignored }`; `--strict` exits 1 on an unrecognised key, which is what a CI job should run.
> See [configuration-reference.md](./configuration-reference.md).

> **`--summary <file>` writes the same run as Markdown**, so a workflow that needs JSON for its reader and Markdown for
> its comment runs the review once instead of twice:
> `code-analyzer review pr --pr 12 --format json --output review.json --summary review.md`. Both commands have it, and
> both write the file before exiting, so a `--fail-on` threshold that exits 1 still leaves the comment to post.

> **Two commands leave this list before they can be documented as facts.** A cross-repository group and a `web`
> dashboard are capabilities of the MCP server and of `packages/web`, not of this CLI: `code-analyzer group create` and
> `code-analyzer web` are not commands, and a manual that lists them teaches a reader to type something that fails.
> Their absence is recorded with the other omissions in
> `code-analyzer-docs/audits/2026-11-09-deliberate-omissions.md`.

## Code Review Rules (46+)

Security (10): SQL injection, XSS, command injection, path traversal, hardcoded secrets
Performance (7): N+1 queries, large allocations, sync I/O, inefficient loops
Maintainability (10): Function length, nesting depth, cyclomatic complexity
Style (7): Naming, formatting, import organization
Architecture (6): Circular deps, layer violations, god classes

## Security

- Taint Analysis: source -> sink vulnerability tracing
- Secret Scanner: 16 pattern categories + entropy detection
- PDG Queries: control/data dependence analysis

## Enterprise

- RBAC: 5 roles (viewer/auditor/developer/maintainer/admin), 26 permissions
- Audit: SHA-256 hash chain, tamper detection, JSON/CSV export
- Rate Limiting: Token bucket per key/tool

## Cross-Repository

Cross-repository work is a capability of the MCP server, **not of this CLI**: the block that used to sit here showed
`code-analyzer group create`, `group add` and `group sync`, and no such command has ever existed. Through the server the
three steps are one call each:

| Step                                                   | MCP tool               |
| ------------------------------------------------------ | ---------------------- |
| Search several indexed projects at once                | `cross_repo_search`    |
| Follow a symbol from one project into another          | `cross_repo_trace`     |
| See what a change in one project reaches in the others | `cross_repo_impact`    |
| Review a pull request that spans projects              | `cross_repo_review_pr` |

Each project has to be indexed first (`code-analyzer analyze <path>`), because a cross-repository answer is a join over
indexes and an unindexed project contributes nothing to it.

## Troubleshooting

- Index fails: check .gitignore and .code-analyzerignore
- Semantic search poor: run `npx embed-code download`
- MCP timeout: pre-index with `code-analyzer analyze`
- High memory: reduce cache sizes, disable embeddings for large repos
