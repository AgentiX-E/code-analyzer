// A `tools/call` that reaches an MCP client's registry is one `mcp.tool` span and two metrics.
//
// **The MCP server is a second boundary beside the HTTP route.** A host that mounts it with a telemetry port gets
// the same tool-call shape from both transports: `mcp.tool` server span with the tool name, `mcp.tool.calls` and
// `mcp.tool.duration` with `{tool, outcome}`. With no telemetry configured nothing is recorded and the call is
// unchanged.

import { RecordingTelemetry } from '@code-analyzer/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { CodeAnalyzerMCPServer } from '../server/mcp-server.js';

describe('MCP tool call telemetry', () => {
  it('records one mcp.tool span and the call/duration samples for a tool call', async () => {
    const telemetry = new RecordingTelemetry();
    const mcp = new CodeAnalyzerMCPServer({ telemetry });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.getServer().connect(serverTransport);
    const client = new Client({ name: 'vitest', version: '1.0.0' });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'list_projects', arguments: {} });
      expect(result.isError).toBeFalsy();
      const span = telemetry.spans.find((entry) => entry.name === 'mcp.tool');
      expect(span?.attributes).toMatchObject({
        'mcp.method.name': 'tools/call',
        tool: 'list_projects',
        outcome: 'ok',
      });
      const calls = telemetry.points.find(
        (point) =>
          point.name === 'code_analyzer.mcp.tool.calls' &&
          point.attributes['tool'] === 'list_projects',
      );
      expect(calls?.value).toBe(1);
      const duration = telemetry.points.find(
        (point) =>
          point.name === 'code_analyzer.mcp.tool.duration' &&
          point.attributes['tool'] === 'list_projects',
      );
      expect(duration?.unit).toBe('s');
    } finally {
      await client.close();
      await mcp.shutdown();
    }
  });
});
