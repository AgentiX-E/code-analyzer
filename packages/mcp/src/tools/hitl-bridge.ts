// @code-analyzer/mcp — HITL HTTP bridge re-export
//
// The client itself lives in `@code-analyzer/shared` (R-308) so the MCP tools and the standalone CLI
// speak one implementation of the `/hitl` protocol. This module keeps the R-306 import path stable.

export {
  HitlBridge,
  HitlBridgeError,
  resolveHitlBridgeFromEnv,
  type HitlBridgeOptions,
} from '@code-analyzer/shared';
