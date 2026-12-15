// @code-analyzer/intelligence — Cross-repository coordination ingestion and notification delivery (R-274)
//
// **The gap R-273 left.** The deterministic core accepts a change set and a topology; bringing it the
// pull-request patches, building the topology from local checkouts and posting the notifications back was
// left to the caller. This module closes that gap without a model call: a small GitHub REST client reads
// pull requests and their files, converts them to the shared change shape, and delivers one marker-tagged
// comment per author, updating an earlier comment instead of posting a duplicate on the next run.
//
// **Why the marker is part of the contract.** A coordination job runs on every push; without a stable
// marker per (recipient PR, conflict kind, counterpart PR), a re-run would append the same warning again.
// The marker is invisible in the rendered comment and is the only key the publisher uses to decide between
// create and update.

import type { CrossRepoNotification, PrFilePatch, PullRequestChange } from '@code-analyzer/shared';

/** A repository-qualified pull-request reference, the unit the ingestion loop reads. */
export interface PullRequestReference {
  readonly repo: string;
  readonly number: number;
}

/** The fields of a GitHub pull-request payload the coordination engine uses. */
export interface GitHubPullRequestPayload {
  readonly number: number;
  readonly title: string;
  readonly user?: { readonly login?: string } | null;
  readonly base?: { readonly ref?: string } | null;
  readonly head?: { readonly ref?: string } | null;
}

/** One changed file from the pull-request files endpoint. */
export interface GitHubPullRequestFile {
  readonly filename: string;
  readonly patch?: string;
}

/** One issue comment, the shape the notifications are delivered as. */
export interface GitHubIssueComment {
  readonly id: number;
  readonly body?: string | null;
}

/** Transport options for the GitHub REST client. */
export interface GitHubCoordinationClientOptions {
  readonly token: string;
  /** Overrides the API root; a GitHub Enterprise host or a local test server uses this. */
  readonly baseUrl?: string | undefined;
}

/** A non-2xx answer from the GitHub API, with the status the caller can branch on. */
export class GitHubCoordinationError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitHubCoordinationError';
  }
}

const DEFAULT_API_BASE = 'https://api.github.com';

/** The minimal GitHub REST surface cross-repository coordination reads and writes. */
export class GitHubCoordinationClient {
  private readonly baseUrl: string;

  constructor(private readonly options: GitHubCoordinationClientOptions) {
    if (options.token.trim() === '') {
      throw new Error('GitHub token is required for cross-repository coordination');
    }
    // Trim trailing slashes without a backtracking regular expression: a superlinear `\/+$` on an
    // untrusted base URL was flagged by CodeQL (js/polynomial-redos). A bounded loop has the same result.
    const raw = options.baseUrl ?? DEFAULT_API_BASE;
    let end = raw.length;
    while (end > 0 && raw[end - 1] === '/') end -= 1;
    this.baseUrl = raw.slice(0, end);
  }

  async getPullRequest(repo: string, number: number): Promise<GitHubPullRequestPayload> {
    return (await this.request(
      'GET',
      `/repos/${repo}/pulls/${number}`,
    )) as GitHubPullRequestPayload;
  }

  async listPullRequestFiles(repo: string, number: number): Promise<GitHubPullRequestFile[]> {
    return (await this.request(
      'GET',
      `/repos/${repo}/pulls/${number}/files?per_page=100`,
    )) as GitHubPullRequestFile[];
  }

  async listIssueComments(repo: string, number: number): Promise<GitHubIssueComment[]> {
    return (await this.request(
      'GET',
      `/repos/${repo}/issues/${number}/comments?per_page=100`,
    )) as GitHubIssueComment[];
  }

  async createIssueComment(
    repo: string,
    number: number,
    body: string,
  ): Promise<GitHubIssueComment> {
    return (await this.request('POST', `/repos/${repo}/issues/${number}/comments`, {
      body,
    })) as GitHubIssueComment;
  }

  async updateIssueComment(
    repo: string,
    commentId: number,
    body: string,
  ): Promise<GitHubIssueComment> {
    return (await this.request('PATCH', `/repos/${repo}/issues/comments/${commentId}`, {
      body,
    })) as GitHubIssueComment;
  }

  private async request(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.options.token}`,
        'User-Agent': 'code-analyzer',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new GitHubCoordinationError(
        response.status,
        `${method} ${path} failed with HTTP ${response.status}: ${detail.slice(0, 200)}`,
      );
    }
    return response.json();
  }
}

/** The reader surface ingestion needs, satisfied by `GitHubCoordinationClient`. */
export interface PullRequestReader {
  getPullRequest(repo: string, number: number): Promise<GitHubPullRequestPayload>;
  listPullRequestFiles(repo: string, number: number): Promise<GitHubPullRequestFile[]>;
}

/** Parse `owner/name#number`; the ref is rejected rather than coerced when either part is absent. */
export function parsePullRequestReference(text: string): PullRequestReference {
  const trimmed = text.trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9][0-9]*$/.test(trimmed)) {
    throw new Error(`invalid pull request reference "${text}": expected owner/name#number`);
  }
  const separator = trimmed.indexOf('#');
  return {
    repo: trimmed.slice(0, separator),
    number: Number(trimmed.slice(separator + 1)),
  };
}

/** Convert one GitHub pull request payload plus its files into the engine's change shape. */
export function pullRequestChangeFromGitHub(
  repo: string,
  payload: GitHubPullRequestPayload,
  files: readonly GitHubPullRequestFile[],
): PullRequestChange {
  const author = payload.user?.login;
  if (author === undefined || author.trim() === '') {
    throw new Error(`${repo}#${payload.number}: pull request has no author login`);
  }
  const baseRef = payload.base?.ref;
  if (baseRef === undefined || baseRef.trim() === '') {
    throw new Error(`${repo}#${payload.number}: pull request has no base ref`);
  }
  const headRef = payload.head?.ref;
  if (headRef === undefined || headRef.trim() === '') {
    throw new Error(`${repo}#${payload.number}: pull request has no head ref`);
  }
  if (files.length === 0) {
    throw new Error(`${repo}#${payload.number}: pull request has no changed files`);
  }
  const patches: PrFilePatch[] = files.map((file) => {
    if (file.filename.trim() === '') {
      throw new Error(`${repo}#${payload.number}: changed file has no filename`);
    }
    return { path: file.filename, patch: file.patch ?? '' };
  });
  return {
    repo,
    number: payload.number,
    title: payload.title,
    author,
    baseRef,
    headRef,
    files: patches,
  };
}

/** Read every referenced pull request in order and build the engine's change set. */
export async function ingestCrossRepoPullRequests(
  reader: PullRequestReader,
  references: readonly PullRequestReference[],
): Promise<PullRequestChange[]> {
  const changes: PullRequestChange[] = [];
  for (const reference of references) {
    const payload = await reader.getPullRequest(reference.repo, reference.number);
    const files = await reader.listPullRequestFiles(reference.repo, reference.number);
    changes.push(pullRequestChangeFromGitHub(reference.repo, payload, files));
  }
  return changes;
}

/** The invisible marker identifying one notification across runs. */
export function crossRepoNotificationMarker(notification: CrossRepoNotification): string {
  const { recipientPr, counterpart, kind } = notification;
  return `<!-- code-analyzer:cross-repo-coordination:${recipientPr.repo}#${recipientPr.number}:${kind}:${counterpart.repo}#${counterpart.number} -->`;
}

/** Render one notification as the Markdown comment posted on the recipient pull request. */
export function formatCrossRepoNotification(notification: CrossRepoNotification): string {
  return [
    crossRepoNotificationMarker(notification),
    `**Cross-repository coordination conflict (${notification.severity})**`,
    '',
    notification.message,
    '',
    'Evidence:',
    ...notification.evidence.map((item) => `- ${item}`),
    '',
    `Suggested action: ${notification.suggestedAction}`,
  ].join('\n');
}

/** The comment surface the publisher needs. */
export interface CommentDeliveryClient {
  listIssueComments(repo: string, number: number): Promise<GitHubIssueComment[]>;
  createIssueComment(repo: string, number: number, body: string): Promise<GitHubIssueComment>;
  updateIssueComment(repo: string, commentId: number, body: string): Promise<GitHubIssueComment>;
}

/** What publishing one batch of notifications did to the conversation. */
export interface CrossRepoDeliverySummary {
  readonly created: number;
  readonly updated: number;
  readonly unchanged: number;
}

/** Create or update one comment per author notification, keyed by its marker. */
export async function publishCrossRepoNotifications(
  client: CommentDeliveryClient,
  notifications: readonly CrossRepoNotification[],
): Promise<CrossRepoDeliverySummary> {
  let created = 0;
  let updated = 0;
  let unchanged = 0;
  const conversations = new Map<
    string,
    { readonly repo: string; readonly number: number; readonly comments: GitHubIssueComment[] }
  >();
  for (const notification of notifications) {
    const { recipientPr } = notification;
    const key = `${recipientPr.repo}#${recipientPr.number}`;
    let conversation = conversations.get(key);
    if (conversation === undefined) {
      conversation = {
        repo: recipientPr.repo,
        number: recipientPr.number,
        comments: await client.listIssueComments(recipientPr.repo, recipientPr.number),
      };
      conversations.set(key, conversation);
    }
    const body = formatCrossRepoNotification(notification);
    const marker = crossRepoNotificationMarker(notification);
    const existing = conversation.comments.find((comment) => (comment.body ?? '').includes(marker));
    if (existing === undefined) {
      const posted = await client.createIssueComment(recipientPr.repo, recipientPr.number, body);
      conversation.comments.push(posted);
      created += 1;
    } else if (existing.body === body) {
      unchanged += 1;
    } else {
      const patched = await client.updateIssueComment(recipientPr.repo, existing.id, body);
      const index = conversation.comments.indexOf(existing);
      conversation.comments[index] = patched;
      updated += 1;
    }
  }
  return { created, updated, unchanged };
}
