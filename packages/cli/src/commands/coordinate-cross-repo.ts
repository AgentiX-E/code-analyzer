// @code-analyzer/cli — `review cross-repo`: ingest concurrent pull requests, build the topology, notify authors
//
// **The one call R-273 left as a manual payload.** A caller supplies `owner/name#number` pull requests, either a
// topology JSON file or one or more local checkouts (`owner/name=path`) that are indexed into a workspace graph, and
// optionally `--post` to deliver the notifications as marker-tagged comments. The command then runs the same
// deterministic engine the MCP tool exposes; it makes no model call.

import { readFileSync, writeFileSync } from 'node:fs';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  CrossRepoIndexer,
  GitHubCoordinationClient,
  RepoGroupManager,
  analyzeCrossRepoChangeSet,
  buildCrossRepoTopologyFromGraph,
  ingestCrossRepoPullRequests,
  parsePullRequestReference,
  publishCrossRepoNotifications,
} from '@code-analyzer/intelligence';

import type { PullRequestReader, CrossRepoDeliverySummary } from '@code-analyzer/intelligence';
import type {
  CrossRepoCoordinationReport,
  CrossRepoDependencyEdge,
  CrossRepoTopology,
  PullRequestChange,
} from '@code-analyzer/shared';

/** Inputs `review cross-repo` accepts after option parsing. */
export interface CoordinateCrossRepoOptions {
  readonly pullRequests: readonly string[];
  readonly topologyFile?: string;
  readonly workspace?: readonly string[];
  readonly token?: string;
  readonly apiUrl?: string | undefined;
  readonly post?: boolean;
  readonly maxDepth?: number;
  readonly decay?: number;
}

/** What one ingestion + analysis + delivery run produced. */
export interface CoordinateCrossRepoResult {
  readonly report: CrossRepoCoordinationReport;
  readonly delivery: CrossRepoDeliverySummary | null;
  readonly topologyEdges: number;
}

/** One repository checkout declaration: `owner/name=path`. */
export interface WorkspaceDeclaration {
  readonly repo: string;
  readonly path: string;
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Parse `owner/name=path`, refusing a missing repository or path rather than guessing either. */
export function parseWorkspaceDeclaration(declaration: string): WorkspaceDeclaration {
  const separator = declaration.indexOf('=');
  if (separator <= 0) {
    throw new Error(`invalid workspace declaration "${declaration}": expected owner/name=path`);
  }
  const repo = declaration.slice(0, separator).trim();
  const path = declaration.slice(separator + 1).trim();
  if (!REPOSITORY.test(repo) || path === '') {
    throw new Error(`invalid workspace declaration "${declaration}": expected owner/name=path`);
  }
  return { repo, path };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read a topology JSON document, refusing a shape the engine cannot consume. */
export function parseTopologyDocument(text: string): CrossRepoTopology {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed['edges'])) {
    throw new Error('topology must be a JSON object with an edges array');
  }
  return { edges: parsed['edges'] as CrossRepoDependencyEdge[] };
}

/** Index every declared checkout into one workspace graph and derive the cross-repository topology. */
export async function topologyFromWorkspace(
  declarations: readonly string[],
): Promise<CrossRepoTopology> {
  if (declarations.length === 0) {
    throw new Error('at least one --workspace owner/name=path is required');
  }
  const store = new InMemoryGraphStore();
  const manager = new RepoGroupManager();
  manager.createGroup('coordinate', 'coordinate', 'Cross-repository coordination workspace');
  for (const declaration of declarations) {
    const { repo, path } = parseWorkspaceDeclaration(declaration);
    const slash = repo.indexOf('/');
    manager.addRepo(
      'coordinate',
      repo.slice(0, slash),
      repo.slice(slash + 1),
      `https://github.com/${repo}`,
      path,
    );
  }
  const indexer = new CrossRepoIndexer(store, manager);
  await indexer.indexGroup('coordinate');
  return buildCrossRepoTopologyFromGraph(store);
}

async function resolveTopology(options: CoordinateCrossRepoOptions): Promise<CrossRepoTopology> {
  const workspace = options.workspace ?? [];
  const topologyFile = options.topologyFile;
  if (topologyFile !== undefined && workspace.length > 0) {
    throw new Error('pass either --topology or --workspace, not both');
  }
  if (topologyFile === undefined && workspace.length === 0) {
    throw new Error(
      'a topology source is required: --topology <file> or --workspace owner/name=path',
    );
  }
  if (topologyFile !== undefined) {
    return parseTopologyDocument(readFileSync(topologyFile, 'utf8'));
  }
  return topologyFromWorkspace(workspace);
}

/** Ingest the referenced pull requests, analyse them and optionally post both-author notifications. */
export async function runCoordinateCrossRepo(
  options: CoordinateCrossRepoOptions,
): Promise<CoordinateCrossRepoResult> {
  if (options.pullRequests.length === 0) {
    throw new Error('at least one --pull-request owner/name#number is required');
  }
  const token = options.token ?? process.env['GITHUB_TOKEN'];
  if (token === undefined || token.trim() === '') {
    throw new Error('a GitHub token is required (--token or GITHUB_TOKEN)');
  }
  const references = options.pullRequests.map(parsePullRequestReference);
  const topology = await resolveTopology(options);
  const client = new GitHubCoordinationClient({ token, baseUrl: options.apiUrl });
  const reader: PullRequestReader = client;
  const changes: PullRequestChange[] = await ingestCrossRepoPullRequests(reader, references);
  const report = analyzeCrossRepoChangeSet(changes, topology, {
    ...(options.maxDepth === undefined ? {} : { maxDepth: options.maxDepth }),
    ...(options.decay === undefined ? {} : { decay: options.decay }),
  });
  const delivery =
    options.post === true
      ? await publishCrossRepoNotifications(client, report.notifications)
      : null;
  return { report, delivery, topologyEdges: topology.edges.length };
}

/** Render the run's report as text or JSON. */
export function formatCoordinateCrossRepoReport(
  result: CoordinateCrossRepoResult,
  format: 'text' | 'json',
): string {
  if (format === 'json') {
    return `${JSON.stringify(
      {
        topologyEdges: result.topologyEdges,
        delivery: result.delivery,
        ...result.report,
      },
      null,
      2,
    )}\n`;
  }
  const lines: string[] = [
    `Cross-repository coordination: ${String(result.report.checkedPairs)} pair(s) checked, ` +
      `${String(result.report.conflicts.length)} conflict(s), ` +
      `${String(result.report.notifications.length)} notification(s) over ` +
      `${String(result.topologyEdges)} edge(s)`,
  ];
  for (const radius of result.report.blastRadii) {
    lines.push(
      `Blast radius ${radius.pr.repo}#${String(radius.pr.number)}: ${radius.severity} ` +
        `(${String(radius.totalAffected)} affected)`,
    );
    for (const hop of [...radius.directImpact, ...radius.transitiveImpact]) {
      lines.push(
        `  - ${hop.repo} depth ${String(hop.depth)} score ${String(hop.score)} ` +
          `via ${hop.viaSymbols.join(', ')} (${hop.chain.join(' -> ')})`,
      );
    }
  }
  for (const conflict of result.report.conflicts) {
    lines.push(
      `Conflict ${conflict.prA.repo}#${String(conflict.prA.number)} <> ` +
        `${conflict.prB.repo}#${String(conflict.prB.number)}: ${conflict.kind} ` +
        `${conflict.severity} (${String(conflict.confidence)})`,
    );
    for (const evidence of conflict.evidence) lines.push(`  - ${evidence}`);
    lines.push(`  Action: ${conflict.suggestedAction}`);
  }
  for (const notification of result.report.notifications) {
    lines.push(
      `Notify @${notification.recipient} on ` +
        `${notification.recipientPr.repo}#${String(notification.recipientPr.number)}: ` +
        notification.message,
    );
  }
  if (result.delivery !== null) {
    lines.push(
      `Comments: ${String(result.delivery.created)} created, ` +
        `${String(result.delivery.updated)} updated, ${String(result.delivery.unchanged)} unchanged`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function stringOption(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function stringList(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`--${name} must be a list of strings`);
  }
  return value as string[];
}

function optionalNumber(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number`);
  return parsed;
}

/** Run one parsed command invocation and return the streams it would print and its exit status. */
export async function executeCoordinateCrossRepoCommand(
  raw: Record<string, unknown>,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  try {
    const rawFormat = raw['format'];
    if (rawFormat !== undefined && typeof rawFormat !== 'string') {
      throw new Error('--format must be text or json');
    }
    const format = rawFormat ?? 'text';
    if (format !== 'text' && format !== 'json') {
      throw new Error(`--format ${format} is not one of text, json`);
    }
    const maxDepth = optionalNumber(raw['maxDepth'], 'max-depth');
    if (maxDepth !== undefined && (!Number.isInteger(maxDepth) || maxDepth < 1)) {
      throw new Error('--max-depth must be a positive integer');
    }
    const decay = optionalNumber(raw['decay'], 'decay');
    if (decay !== undefined && (decay <= 0 || decay > 1)) {
      throw new Error('--decay must be in (0, 1]');
    }
    const topologyFile = stringOption(raw['topology']);
    const workspace = stringList(raw['workspace'], 'workspace');
    const apiUrl = stringOption(raw['apiUrl']);
    const result = await runCoordinateCrossRepo({
      pullRequests: stringList(raw['pullRequest'], 'pull-request'),
      ...(topologyFile === undefined ? {} : { topologyFile }),
      ...(workspace.length === 0 ? {} : { workspace }),
      token: stringOption(raw['token']),
      apiUrl,
      post: raw['post'] === true,
      ...(maxDepth === undefined ? {} : { maxDepth }),
      ...(decay === undefined ? {} : { decay }),
    });
    const text = formatCoordinateCrossRepoReport(result, format);
    const output = stringOption(raw['output']);
    if (output !== undefined) {
      writeFileSync(output, text);
      return { stdout: '', stderr: `Wrote ${output}\n`, exitCode: 0 };
    }
    return { stdout: text, stderr: '', exitCode: 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2 };
  }
}

/** Commander action: write the outcome and set the exit code for invalid input. */
export async function coordinateCrossRepoAction(opts: Record<string, unknown>): Promise<void> {
  const outcome = await executeCoordinateCrossRepoCommand(opts);
  if (outcome.stdout !== '') process.stdout.write(outcome.stdout);
  if (outcome.stderr !== '') process.stderr.write(outcome.stderr);
  process.exitCode = outcome.exitCode;
}
