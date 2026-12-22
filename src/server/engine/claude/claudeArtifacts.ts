import { isRecord } from "../../../shared/guards.js"
import { artifactTitle, isArtifactUrl, type ArtifactLink } from "../../../shared/artifactLinks.js"
import type { HeadlessEvent } from "../headless.js"

// claude.ai artifacts from a print-mode run, tried on Claude Code 2.1.355 (docs/engines.md, "Artifacts"):
// - CLAUDE_CODE_ARTIFACT=1 (undocumented, may change in any release) and the setting enableArtifact: true add an MCP
//   server named claude-artifacts (https://api.anthropic.com/api/artifacts/mcp). Without --tools the default tool set
//   then holds it; "--tools default,Artifact" drops every built-in tool, so Got6 passes no --tools.
// - --allowedTools mcp__claude-artifacts pre-allows that server only; the owner's other connectors keep asking as before.
//   delete_artifact still asks (Claude Code asks for it even when allowed), so it goes to the owner's Allow / Deny.
// - --strict-mcp-config would drop the server; agent runs never get it.
// - Needs a claude.ai login: API-key and gateway logins are refused by Claude Code. The artifact goes to the account
//   of the run's CLAUDE_CONFIG_DIR.
export const ARTIFACT_SERVER = "claude-artifacts"
export const CLAUDE_ARTIFACT_ENV: Readonly<Record<string, string>> = { CLAUDE_CODE_ARTIFACT: "1" }

export function claudeArtifactArgs(): string[] {
  return ["--settings", JSON.stringify({ enableArtifact: true }), "--allowedTools", `mcp__${ARTIFACT_SERVER}`]
}

const on = (value: string | undefined): boolean => value !== undefined && value.trim() !== "" && !["0", "false", "no", "off"].includes(value.trim().toLowerCase())

// Why artifacts stay off with this environment, in plain words; null when nothing here turns them off. Org policy and
// the owner's own Claude settings can still turn them off: that shows when the run reports no server (missingNote).
export function claudeArtifactsOffReason(env: Readonly<Record<string, string | undefined>>): string | null {
  if (on(env.CLAUDE_CODE_DISABLE_ARTIFACT)) return "Off: CLAUDE_CODE_DISABLE_ARTIFACT is set where Got6 runs."
  if (on(env.CLAUDE_CODE_USE_BEDROCK) || on(env.CLAUDE_CODE_USE_VERTEX) || on(env.CLAUDE_CODE_USE_FOUNDRY)) return "Off: agents sign in through a cloud provider, and artifacts need a claude.ai login."
  if (on(env.ANTHROPIC_API_KEY) || on(env.ANTHROPIC_AUTH_TOKEN)) return "Off: Got6 runs with an API key, and artifacts need a claude.ai login."
  if (on(env.ANTHROPIC_BASE_URL)) return "Off: agents go through a gateway, and artifacts need a claude.ai login."
  return null
}

export const CLAUDE_ARTIFACTS_MISSING_NOTE = "claude.ai artifacts did not load for this agent. They need a claude.ai login, and your Claude settings or your organisation can turn them off."

export const ARTIFACTS_PROVIDER_REASON = "Off for agents on an API provider: artifacts need a claude.ai login."

// The start-up report's server list: is the artifacts server there (connected or still connecting)?
export function artifactsServerEvent(servers: readonly unknown[]): HeadlessEvent {
  const found = servers.some((server) => isRecord(server) && server.name === ARTIFACT_SERVER && (server.status === "connected" || server.status === "pending"))
  return { kind: "artifactsServer", on: found }
}

// Calls that create or update an artifact, by tool use id, helpers' too, so the result can be read for its link.
const PUBLISH_TOOLS: ReadonlySet<string> = new Set([`mcp__${ARTIFACT_SERVER}__publish_files`, `mcp__${ARTIFACT_SERVER}__publish_version`])
const MAX_CALLS = 50
const MAX_RESULT = 64 * 1024
const publishCalls = new Map<string, { title: string; existing: boolean }>()

function blocksOf(line: Record<string, unknown>): unknown[] {
  const message = line.message
  return isRecord(message) && Array.isArray(message.content) ? message.content : []
}

const boundedId = (value: unknown): string | null => (typeof value === "string" && value !== "" && value.length <= 200 ? value : null)

export function rememberPublishCalls(line: Record<string, unknown>): void {
  if (line.type !== "assistant") return
  for (const block of blocksOf(line)) {
    if (!isRecord(block) || block.type !== "tool_use" || typeof block.name !== "string" || !PUBLISH_TOOLS.has(block.name)) continue
    const id = boundedId(block.id)
    if (id === null) continue
    const input = isRecord(block.input) ? block.input : {}
    // publish_version always changes an existing artifact; publish_files does when it names one.
    const existing = block.name.endsWith("__publish_version") || typeof input.slug === "string" || typeof input.artifact_id === "string"
    publishCalls.set(id, { title: artifactTitle(input.title), existing })
    for (const oldest of publishCalls.keys()) {
      if (publishCalls.size <= MAX_CALLS) break
      publishCalls.delete(oldest)
    }
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content.slice(0, MAX_RESULT)
  if (!Array.isArray(content)) return ""
  return content
    .map((item) => (isRecord(item) && item.type === "text" && typeof item.text === "string" ? item.text : ""))
    .join("\n")
    .slice(0, MAX_RESULT)
}

function parsedResult(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1))
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

// The links of publish calls that came back without an error. The result's url must be a claude.ai artifact page.
export function artifactEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if (line.type !== "user") return []
  return blocksOf(line).flatMap((block): HeadlessEvent[] => {
    if (!isRecord(block) || block.type !== "tool_result") return []
    const id = boundedId(block.tool_use_id)
    const call = id === null ? undefined : publishCalls.get(id)
    if (id === null || call === undefined) return []
    publishCalls.delete(id)
    if (block.is_error === true) return []
    const result = parsedResult(resultText(block.content))
    if (result === null || !isArtifactUrl(result.url)) return []
    const version = typeof result.version === "number" ? result.version : null
    const verb = version !== null ? (version <= 1 ? "created" : "updated") : call.existing ? "updated" : "created"
    const link: ArtifactLink = { url: result.url, title: artifactTitle(result.title) || call.title, verb }
    return [{ kind: "artifact", link }]
  })
}
