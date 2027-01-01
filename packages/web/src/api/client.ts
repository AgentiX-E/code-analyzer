// @code-analyzer/web — API Client
// Type-safe client for the code-analyzer HTTP server API.

// @ts-expect-error Vite provides import.meta.env at build time
const API_BASE: string = import.meta.env?.VITE_API_BASE ?? '/api/v1';

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

// ---------------------------------------------------------------------------
// Core fetch wrapper
// ---------------------------------------------------------------------------

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : 'Network request failed');
  }

  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      // Non-JSON error body
    }
    const msg = (body as { message?: string })?.message ?? `HTTP ${res.status}: ${res.statusText}`;
    throw new ApiError(res.status, msg, body);
  }

  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Health types & API
// ---------------------------------------------------------------------------

export interface MemoryCheck {
  status: 'ok' | 'warn';
  heapUsedMB: number;
  heapTotalMB: number;
  rssMB: number;
}

export interface HealthResponse {
  status: 'ok' | 'degraded' | 'unhealthy';
  timestamp: string;
  uptime: number;
  version: string;
  name: string;
  environment: string;
  checks: {
    server: { status: 'ok'; uptime: number };
    memory: MemoryCheck;
  };
}

export interface ServiceInfo {
  service: string;
  version: string;
  docs: string;
  health: string;
}

/** One entry of the registry's `checks` array, as the server runs it. */
export interface HealthCheckResult {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  message?: string;
  details?: Record<string, unknown>;
}

const BYTES_PER_MB = 1024 * 1024;

/** A plain object, which is the shape every payload field here is read from. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

/** `healthy` is the registry's word, `ok` the legacy one; the page speaks one vocabulary. */
function healthStatus(value: unknown): HealthResponse['status'] {
  if (value === 'ok' || value === 'healthy') return 'ok';
  if (value === 'degraded') return 'degraded';
  return 'unhealthy';
}

/**
 * The server's health report, in the shape the panels read.
 *
 * **The server sends the registry's report**: `{ status, uptime, timestamp, version, name, environment, checks }`
 * where `checks` is an array of `{ name, status, message, details }` and `status` is `healthy` / `degraded` /
 * `unhealthy`. The panels were written against an older shape — `checks` an object with `server` and `memory`
 * whose heap numbers are in MB — and read `checks.memory.rssMB` directly, which is a TypeError when `checks` is an
 * array. This function is the one place that turns either payload into the typed shape: the registry's array is
 * read by check name (`memory-usage` details are bytes) and converted to MB, the legacy object shape is passed
 * through, and a payload missing a field reports a stated default rather than `undefined` in the middle of a tile.
 */
export function normalizeHealth(payload: unknown): HealthResponse {
  const record = isRecord(payload) ? payload : {};
  const uptime = numberOr(record['uptime'], 0);
  const timestamp = stringOr(record['timestamp'], '');
  const version = stringOr(record['version'], '');
  const name = stringOr(record['name'], 'code-analyzer');
  const environment = stringOr(record['environment'], 'server');
  const status = healthStatus(record['status']);
  const checks = record['checks'];

  if (isRecord(checks) && isRecord(checks['memory'])) {
    const memory = checks['memory'];
    const heapUsedMB = memory['heapUsedMB'];
    const heapTotalMB = memory['heapTotalMB'];
    const rssMB = memory['rssMB'];
    if (
      typeof heapUsedMB === 'number' &&
      typeof heapTotalMB === 'number' &&
      typeof rssMB === 'number'
    ) {
      return {
        status,
        timestamp,
        uptime,
        version,
        name,
        environment,
        checks: {
          server: { status: 'ok', uptime },
          memory: {
            status: memory['status'] === 'warn' ? 'warn' : 'ok',
            heapUsedMB,
            heapTotalMB,
            rssMB,
          },
        },
      };
    }
  }

  const results: Record<string, unknown>[] = Array.isArray(checks) ? checks.filter(isRecord) : [];
  const memoryCheck = results.find((check) => check['name'] === 'memory-usage');
  const details = isRecord(memoryCheck?.['details']) ? memoryCheck['details'] : {};
  const heapUsed = numberOr(details['heapUsed'], 0);
  const heapTotal = numberOr(details['heapTotal'], 0);
  const rss = numberOr(details['rss'], heapUsed);
  return {
    status,
    timestamp,
    uptime,
    version,
    name,
    environment,
    checks: {
      server: { status: 'ok', uptime },
      memory: {
        status: memoryCheck?.['status'] === 'pass' ? 'ok' : 'warn',
        heapUsedMB: Math.round(heapUsed / BYTES_PER_MB),
        heapTotalMB: Math.round(heapTotal / BYTES_PER_MB),
        rssMB: Math.round(rss / BYTES_PER_MB),
      },
    },
  };
}

export async function getHealth(): Promise<HealthResponse> {
  return normalizeHealth(await request<unknown>('/health'));
}

export async function getApiHealth(): Promise<HealthResponse> {
  return getHealth();
}

export async function getServiceInfo(): Promise<ServiceInfo> {
  return request<ServiceInfo>('/');
}

// ---------------------------------------------------------------------------
// Tool types & API
// ---------------------------------------------------------------------------

export interface ToolInfo {
  name: string;
  description: string;
  category: string;
}

export interface ToolListResponse {
  total: number;
  tools: ToolInfo[];
}

export interface ToolCallResultItem {
  type: 'text' | 'resource' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface ToolCallResponse {
  tool: string;
  success: boolean;
  isError?: boolean;
  content: ToolCallResultItem[];
}

export async function getToolList(): Promise<ToolListResponse> {
  return request<ToolListResponse>('/tools/list');
}

export async function callTool(
  tool: string,
  args?: Record<string, unknown>,
): Promise<ToolCallResponse> {
  return request<ToolCallResponse>('/tools/call', {
    method: 'POST',
    body: JSON.stringify({ tool, args: args ?? {} }),
  });
}

// ---------------------------------------------------------------------------
// Domain-specific API helpers
// ---------------------------------------------------------------------------

export interface GraphStats {
  nodes: number;
  edges: number;
  files: number;
  projects?: string[];
}

/** Parse the content array from a tool call response into a string. */
function parseFirstText(content: ToolCallResultItem[]): string {
  for (const item of content) {
    if (item.type === 'text' && item.text) return item.text;
  }
  return '';
}

/** Try to parse tool response text as JSON, fall back to raw string. */
function parseToolJSON<T>(content: ToolCallResultItem[]): T | null {
  const text = parseFirstText(content);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

interface IndexStatusPayload {
  nodes?: number;
  edges?: number;
  files?: number;
  nodeCount?: number;
  edgeCount?: number;
  fileCount?: number;
  projects?: string[];
}

/**
 * Index statistics, from the payload the server actually sends.
 *
 * **`index_status` requires a `projectId`** — the server answers a call without one with "Missing required
 * parameter" — so the whole-graph reading is the sum over `list_projects`, and a named project is one
 * `index_status` call. The server names its counts `nodeCount` / `edgeCount` / `fileCount`; an older artifact (and
 * a few fixtures) used `nodes` / `edges` / `files`, and both are read so neither reads as zero.
 */
export async function getIndexStatus(projectId?: string): Promise<GraphStats> {
  if (projectId === undefined) {
    const projects = await listProjects();
    let nodes = 0;
    let edges = 0;
    let files = 0;
    const ids: string[] = [];
    for (const project of projects) {
      nodes += project.nodeCount ?? 0;
      edges += project.edgeCount ?? 0;
      files += project.fileCount ?? 0;
      ids.push(project.id);
    }
    return { nodes, edges, files, projects: ids };
  }

  const res = await callTool('index_status', { projectId });
  const data = parseToolJSON<IndexStatusPayload>(res.content);
  if (data) {
    const stats: GraphStats = {
      nodes: data.nodeCount ?? data.nodes ?? 0,
      edges: data.edgeCount ?? data.edges ?? 0,
      files: data.fileCount ?? data.files ?? 0,
    };
    if (data.projects !== undefined) stats.projects = data.projects;
    return stats;
  }

  // Fallback: try to parse from raw text
  const text = parseFirstText(res.content);
  return { nodes: 0, edges: 0, files: 0, projects: text ? [text] : [] };
}

export interface SearchResult {
  name: string;
  type: string;
  file: string;
  line: number;
  score?: number;
  snippet?: string;
  qualifiedName?: string;
}

export interface SearchResults {
  results: SearchResult[];
  total: number;
  query: string;
}

export async function searchCode(
  query: string,
  options?: { limit?: number; typeFilter?: string; projectId?: string },
): Promise<SearchResults> {
  const args: Record<string, unknown> = { query };
  if (options?.limit) args['limit'] = options.limit;
  if (options?.projectId) args['projectId'] = options.projectId;

  const res = await callTool('search_code', args);

  // Try to parse as structured response
  const data = parseToolJSON<SearchResults>(res.content);
  if (data) return data;

  // Fallback: build results from raw text
  return { results: [], total: 0, query };
}

export interface GraphData {
  nodes: Array<{
    id: string;
    label: string;
    type: string;
    properties?: Record<string, unknown>;
  }>;
  edges: Array<{
    source: string;
    target: string;
    type: string;
  }>;
}

export async function searchGraph(
  query: string,
  options?: { limit?: number; projectId?: string },
): Promise<GraphData> {
  const args: Record<string, unknown> = { query };
  if (options?.limit) args['limit'] = options.limit;
  if (options?.projectId) args['projectId'] = options.projectId;

  const res = await callTool('search_graph', args);
  const data = parseToolJSON<GraphData>(res.content);
  return data ?? { nodes: [], edges: [] };
}

/** One language's real node count inside a project, as `list_projects` reports it. */
export interface LanguageCount {
  language: string;
  nodeCount: number;
}

/** One indexed project, carrying the counts `list_projects` reports beside its identity. */
export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  status: string;
  timestamp?: string;
  nodeCount?: number;
  edgeCount?: number;
  fileCount?: number;
  languages?: readonly LanguageCount[];
}

/**
 * The result of `list_projects`, whether it arrived as the server's `{ items: [...] }` envelope or as a bare
 * array. The server item names its key `projectId`; the rows a panel renders name it `id`. A malformed entry is
 * skipped rather than rendered as a project with an empty identity.
 */
export function normalizeProjects(payload: unknown): ProjectInfo[] {
  const entries: unknown[] = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload['items'])
      ? payload['items']
      : [];
  const projects: ProjectInfo[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const id = stringOr(entry['projectId'], stringOr(entry['id'], ''));
    if (id === '') continue;
    const project: ProjectInfo = {
      id,
      name: stringOr(entry['name'], id),
      path: stringOr(entry['path'], ''),
      status: stringOr(entry['status'], 'unknown'),
    };
    if (typeof entry['timestamp'] === 'string') project.timestamp = entry['timestamp'];
    if (typeof entry['nodeCount'] === 'number') project.nodeCount = entry['nodeCount'];
    if (typeof entry['edgeCount'] === 'number') project.edgeCount = entry['edgeCount'];
    if (typeof entry['fileCount'] === 'number') project.fileCount = entry['fileCount'];
    if (Array.isArray(entry['languages'])) {
      const languages: LanguageCount[] = [];
      for (const item of entry['languages']) {
        if (!isRecord(item)) continue;
        const language = stringOr(item['language'], '').trim();
        const nodeCount = item['nodeCount'];
        if (language !== '' && typeof nodeCount === 'number' && nodeCount >= 0) {
          languages.push({ language, nodeCount });
        }
      }
      project.languages = languages;
    }
    projects.push(project);
  }
  return projects;
}

export async function listProjects(): Promise<ProjectInfo[]> {
  const res = await callTool('list_projects');
  return normalizeProjects(parseToolJSON<unknown>(res.content));
}

export interface AnalyzeResult {
  projectId?: string;
  status: string;
  message?: string;
  nodes?: number;
  edges?: number;
  files?: number;
}

export async function analyzeRepository(
  path: string,
  options?: { projectName?: string },
): Promise<AnalyzeResult> {
  const args: Record<string, unknown> = { path };
  if (options?.projectName) args['projectName'] = options.projectName;

  const res = await callTool('analyze_repository', args);
  const data = parseToolJSON<AnalyzeResult>(res.content);
  return data ?? { status: 'unknown' };
}

// ---------------------------------------------------------------------------
// Architecture explorer API
// ---------------------------------------------------------------------------

export interface ArchitectureExploreSummary {
  title: string;
  root: string;
  commit: string | null;
  nodes: number;
  relations: number;
  scopes: number;
  levels: number;
  issues: number;
  rootChildren: number;
}

export interface ArchitectureExploreResponse {
  html: string;
  summary: ArchitectureExploreSummary;
}

export interface ArchitectureExploreOptions {
  title?: string;
  systemName?: string;
  commit?: string;
}

/**
 * Compile an inline cross-repository topology through the shared server compiler. The response carries the
 * self-contained explorer page and the counted summary; the dashboard renders the same model the CLI and MCP tool use.
 */
export async function exploreArchitecture(
  topology: unknown,
  options: ArchitectureExploreOptions = {},
): Promise<ArchitectureExploreResponse> {
  const body: Record<string, unknown> = { topology };
  if (options.title) body['title'] = options.title;
  if (options.systemName) body['systemName'] = options.systemName;
  if (options.commit) body['commit'] = options.commit;
  return request<ArchitectureExploreResponse>('/architecture/explore', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
