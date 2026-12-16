import { isRecord } from "../../../shared/guards.js"
import type { PermissionMode } from "../../../shared/permissionMode.js"
import { PERMISSION_MCP_SERVER } from "../toolNames.js"

// A Codex lead that keeps the owner's MCP servers ("Lead uses my connectors" on). Pure: nothing here talks to Codex.
// Seen with codex 0.178.0: a call asks with mcpServer/elicitation/request, except that a tool marked readOnlyHint runs
// unasked, an owner approval_mode="approve" (server default or per tool) runs unasked, an owner PermissionRequest hook
// answers for the owner, and approvals_reviewer="auto_review" sends the ask to Codex's own reviewer. The thread config closes
// each of those; the lead starts with the servers on only when Codex says it took approvalsReviewer "user".

const SAFE_NAME = /^[A-Za-z0-9_-]+$/

export type LeadServers = {
  // Thread config overrides for the owner's servers (dotted keys, so Got6's own server is never replaced).
  config: Record<string, unknown>
  // The owner's servers the lead may call (cards decide each call); empty when they are off.
  owner: readonly string[]
  // Why the servers are off although the switch is on; null otherwise.
  why: string | null
}

export const CODEX_LEAD_REVIEWER_NOTE = "Codex did not confirm that its approvals go to you, so Got6 started the lead without your own MCP servers."
// A resume can't be made again without the servers: Codex (0.178.0) ignores new config for a thread it already loaded.
export const CODEX_LEAD_RESUME_NOTE = "Codex did not confirm that its approvals go to you, so Got6 stopped the lead before sending anything. Your chat is kept: send again, or start a new chat."
export const CODEX_LEAD_TOOL_NAME_NOTE = "Got6 could not make Codex ask before every tool of your MCP servers (a tool name it can't write), so it started the lead without your own MCP servers."

function offConfig(names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(names.map((name) => [`mcp_servers.${name}.enabled`, false]))
}

// config is Codex's config/read answer. null when the servers can't be named or written, so there is no safe start.
export function leadServers(config: unknown, connectors: boolean): LeadServers | null {
  if (!isRecord(config)) return null
  const servers = config.mcp_servers ?? {}
  if (!isRecord(servers)) return null
  const names = Object.keys(servers).filter((name) => name !== PERMISSION_MCP_SERVER)
  if (!names.every((name) => SAFE_NAME.test(name))) return null
  const off = { config: offConfig(names), owner: [], why: null }
  if (!connectors) return off
  const config2: Record<string, unknown> = { approvals_reviewer: "user" }
  for (const name of names) {
    const server = servers[name]
    const tools = isRecord(server) && isRecord(server.tools) ? Object.keys(server.tools) : []
    if (!tools.every((tool) => SAFE_NAME.test(tool))) return { ...off, why: CODEX_LEAD_TOOL_NAME_NOTE }
    config2[`mcp_servers.${name}.default_tools_approval_mode`] = "prompt"
    for (const tool of tools) config2[`mcp_servers.${name}.tools.${tool}.approval_mode`] = "prompt"
  }
  return { config: config2, owner: names, why: null }
}

// What the lead is told, once, ahead of its first message, when the servers are off although the switch is on: its role text
// says it has them.
export function leadFallbackNote(why: string): string {
  return `[Got6: ${why} You have none of the owner's MCP servers in this session; ignore any line saying you have them.]`
}

// Does a thread reply say approvals go to the owner? Anything else (missing, auto_review) is not a confirmation.
export function reviewerConfirmed(reply: Record<string, unknown>): boolean {
  return reply.approvalsReviewer === "user"
}

export type CallRule = "card" | "run"

// Which of the owner's server calls need a card. Ask: all of them. Auto (fallback while Codex's reviewer is not used): the
// calls the server marks readOnlyHint true (its own claim) and not also destructiveHint true run, the rest get a card. Got6's own server is never decided here. Only "auto" loosens.
export function callRule(mode: PermissionMode | null, meta: Record<string, unknown>): CallRule {
  if (mode !== "auto") return "card"
  const annotations = meta.tool_annotations
  return isRecord(annotations) && annotations.readOnlyHint === true && annotations.destructiveHint !== true ? "run" : "card"
}

// Calls that were let through (a card's Allow or the Auto rule), per server and tool, against the calls that completed.
// A completed owner call with none left ran with no card: a gap the config did not close.
export function createCallLedger(): { allowed(server: string, tool: string): void; completed(server: string, tool: string, ok: boolean): boolean } {
  const open = new Map<string, number>()
  const key = (server: string, tool: string): string => JSON.stringify([server, tool])
  return {
    allowed(server, tool) {
      open.set(key(server, tool), (open.get(key(server, tool)) ?? 0) + 1)
    },
    // false when a call that ran had no card (ok: the call ran); a call that did not run only settles an allowance.
    completed(server, tool, ok) {
      const at = key(server, tool)
      const left = open.get(at) ?? 0
      if (left > 0) open.set(at, left - 1)
      return !ok || left > 0
    },
  }
}
