import { expect, test } from "vitest"
import { handleMcpMessage, type McpTool } from "../../src/server/permissions/permissionMcp.js"
import { mcpToolName, PERMISSION_MCP_SERVER } from "../../src/server/engine/toolNames.js"

test("the server is got6 and its tools are named mcp__got6__*", () => {
  expect(PERMISSION_MCP_SERVER).toBe("got6")
  expect(mcpToolName("ask_owner")).toBe("mcp__got6__ask_owner")
})

const calls: unknown[] = []
const call = async (args: unknown): Promise<string> => {
  calls.push(args)
  return '{"behavior":"allow"}'
}

test("initialize answers with the asked protocol version when known, else the latest", async () => {
  const known = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, "approve", call)
  expect(known).toEqual({ status: 200, body: { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "got6", version: "1.0.0" } } } })
  const odd = await handleMcpMessage({ jsonrpc: "2.0", id: "a", method: "initialize", params: { protocolVersion: "1999-01-01" } }, "approve", call)
  expect(odd).toMatchObject({ status: 200, body: { result: { protocolVersion: "2025-06-18" } } })
})

test("notifications get 202; the tool is listed and called with its arguments", async () => {
  expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, "approve", call)).toEqual({ status: 202 })
  const list = await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, "approve", call)
  expect(list).toMatchObject({ status: 200, body: { result: { tools: [{ name: "approve" }] } } })
  const args = { tool_name: "Bash", input: { command: "ls" } }
  const result = await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "approve", arguments: args } }, "approve", call)
  expect(result).toEqual({ status: 200, body: { jsonrpc: "2.0", id: 3, result: { content: [{ type: "text", text: '{"behavior":"allow"}' }] } } })
  expect(calls.at(-1)).toEqual(args)
})

test("unknown tools and methods are errors; junk and batches are refused", async () => {
  const before = calls.length
  expect(await handleMcpMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "other" } }, "approve", call)).toMatchObject({ status: 200, body: { error: { code: -32602 } } })
  expect(await handleMcpMessage({ jsonrpc: "2.0", id: 5, method: "resources/list" }, "approve", call)).toMatchObject({ status: 200, body: { error: { code: -32601 } } })
  expect(await handleMcpMessage({ jsonrpc: "2.0", id: 6, method: "ping" }, "approve", call)).toMatchObject({ status: 200, body: { result: {} } })
  for (const bad of [null, [], [{ jsonrpc: "2.0", id: 1, method: "ping" }], { id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }]) {
    expect(await handleMcpMessage(bad, "approve", call)).toMatchObject({ status: 400 })
  }
  expect(calls).toHaveLength(before)
})

test("another tool is listed and called beside approve; a refused call is marked as an error", async () => {
  const seen: unknown[] = []
  const tool: McpTool = {
    name: "worktree",
    description: "d",
    inputSchema: { type: "object" },
    call: async (args) => {
      seen.push(args)
      return { text: "no", isError: true }
    },
  }
  const list = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "approve", call, [tool])
  expect(list).toMatchObject({ status: 200, body: { result: { tools: [{ name: "approve" }, { name: "worktree", description: "d" }] } } })
  const result = await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "worktree", arguments: { repo: "api" } } }, "approve", call, [tool])
  expect(result).toEqual({ status: 200, body: { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "no" }], isError: true } } })
  expect(seen).toEqual([{ repo: "api" }])
  expect(await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "worktree" } }, "approve", call)).toMatchObject({ body: { error: { code: -32602 } } })
})
