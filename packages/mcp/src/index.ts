// @code-analyzer/mcp — Public API
// MCP Server, Cypher Engine, and Agent Skills Installer

// MCP Server
export { CodeAnalyzerMCPServer } from './server/mcp-server.js';

// Tool Registry & Tools
export { ToolRegistry, createToolRegistry, ToolContextImpl } from './tools/index.js';
export type {
  ToolResult,
  ToolHandler,
  RegisteredTool,
  ToolContext,
  GraphStats,
  DependencyTreeNode,
} from './tools/index.js';
export { makeSchema } from './tools/registry.js';

// R-306: agent-facing HITL review task tools over the server's single task model.
export {
  HitlBridge,
  HitlBridgeError,
  resolveHitlBridgeFromEnv,
  type HitlBridgeOptions,
} from './tools/hitl-bridge.js';
export {
  reviewTaskOpenSchema,
  reviewTaskAnnotateSchema,
  reviewTaskFeedbackSchema,
  reviewTaskOpen,
  reviewTaskAnnotate,
  reviewTaskFeedback,
} from './tools/hitl-review.js';

// R-214: the 52nd tool, the agent-facing surface for the grounded formal verdict.
export { verifyFsmTool, formalVerifySchema } from './tools/formal-verify.js';
export type { VerifyFsmResponse, GroundedHopView } from './tools/formal-verify.js';

// R-280: the architecture explorer over the MCP surface
export { exploreArchitecture, exploreArchitectureTool } from './tools/architecture-explorer.js';

// Single-file evidence graph report (#40)
export { generateEvidenceGraphHtml } from './tools/evidence-graph-report.js';
export type { EvidenceGraphInput } from './tools/evidence-graph-report.js';
export {
  projectArchitecture,
  renderArchitectureSection,
  validateArchitectureModel,
} from './tools/architecture-view.js';
export type {
  ArchitectureElement,
  ArchitectureEvidence,
  ArchitectureIssue,
  ArchitectureIssueCode,
  ArchitectureModel,
  ArchitectureRelationship,
  ProjectArchitectureOptions,
} from './tools/architecture-view.js';

// Cypher Engine
export {
  tokenize,
  parse,
  plan,
  execute,
  buildFilterPredicate,
  DEFAULT_SCHEMA,
} from './cypher/index.js';
export type {
  CypherQuery,
  WithClause,
  GraphSchema,
  QueryPlan,
  ColumnDef,
  PlanStep,
  StepKind,
  QueryResult,
} from './cypher/index.js';

// Resources
export { registerResources } from './resources/index.js';

// Prompts
export { registerPrompts } from './prompts/index.js';

// Middleware
export { AuthMiddleware, RateLimiter, CircuitBreaker } from './middleware/index.js';
export type {
  AuthResult,
  RateLimitResult,
  CircuitBreakerOptions,
  CircuitState,
} from './middleware/index.js';

// Agent Skills Installer
export { SkillInstaller } from './skills/installer.js';
export type { InstallResult } from './skills/installer.js';
