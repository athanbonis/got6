import { isRecord } from "../../shared/guards.js"
import { PERMISSION_MCP_SERVER } from "../engine/toolNames.js"

// The smallest MCP server Got6 needs: a tool an agent calls to ask for permission, and for an agent in a plain space
// folder (Spaces as folders beta) a second one that asks for a worktree.
// Streamable HTTP, JSON responses only: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports

export const PERMISSION_MCP_ROUTE = "/api/engine/permission-mcp"

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
const LATEST_VERSION = "2025-06-18"

export type McpReply = { status: 200; body: Record<string, unknown> } | { status: 202 } | { status: 400; body: Record<string, unknown> }

type CallTool = (args: unknown) => Promise<string>

// Another tool beside the permission tool; isError marks a refused call to the agent.
export interface McpTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  // context.signal aborts when the agent gives up on the call (its connection drops or it sends a cancel).
  call: (args: unknown, context?: McpCallContext) => Promise<{ text: string; isError: boolean }>
}

export interface McpCallContext {
  signal: AbortSignal
  // True while the run that made the call is still the agent's run: its token is dropped when the run ends, and a new session is a new run.
  sameRun?: () => boolean
}

function errorBody(id: string | number | null, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function resultBody(id: string | number, result: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result }
}

// toolName: the prompt tool; null for a run that asks another way and gets only the other tools.
export function toolListing(toolName: string | null, more: readonly McpTool[] = []): Record<string, unknown> {
  return {
    tools: [
      ...(toolName === null
        ? []
        : [
            {
              name: toolName,
              description: "Asks the person using Got6 to allow or deny a tool call.",
              inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } } },
            },
          ]),
      ...more.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
    ],
  }
}

// One JSON-RPC message in, one reply out. Batches are refused.
export async function handleMcpMessage(message: unknown, toolName: string | null, call: CallTool, more: readonly McpTool[] = [], signal: AbortSignal = new AbortController().signal, sameRun?: () => boolean): Promise<McpReply> {
  if (!isRecord(message) || message.jsonrpc !== "2.0") return { status: 400, body: errorBody(null, -32600, "Invalid request") }
  const { id, method, params } = message
  // A notification or a response to us: nothing to answer.
  if (id === undefined || typeof method !== "string") return { status: 202 }
  if (typeof id !== "string" && typeof id !== "number") return { status: 400, body: errorBody(null, -32600, "Invalid request") }
  switch (method) {
    case "initialize": {
      const asked = isRecord(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : ""
      return {
        status: 200,
        body: resultBody(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : LATEST_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: PERMISSION_MCP_SERVER, version: "1.0.0" },
        }),
      }
    }
    case "ping":
      return { status: 200, body: resultBody(id, {}) }
    case "tools/list":
      return { status: 200, body: resultBody(id, toolListing(toolName, more)) }
    case "tools/call": {
      if (!isRecord(params)) return { status: 200, body: errorBody(id, -32602, "Unknown tool") }
      if (toolName !== null && params.name === toolName) {
        const text = await call(params.arguments)
        return { status: 200, body: resultBody(id, { content: [{ type: "text", text }] }) }
      }
      const tool = more.find((candidate) => candidate.name === params.name)
      if (tool === undefined) return { status: 200, body: errorBody(id, -32602, "Unknown tool") }
      const out = await tool.call(params.arguments, { signal, ...(sameRun === undefined ? {} : { sameRun }) })
      return { status: 200, body: resultBody(id, { content: [{ type: "text", text: out.text }], ...(out.isError ? { isError: true } : {}) }) }
    }
    default:
      return { status: 200, body: errorBody(id, -32601, "Method not found") }
  }
}
