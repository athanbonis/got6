import { apiFetch } from "./apiFetch.js"
import { isRecord } from "../../src/shared/guards.js"

// The space's workflow pack switch and what its agents are told (GET /api/spaces/:id/agent-guidance).

export interface GuidanceEntry {
  kind: string
  text: string
  delivered: boolean
}

export interface GuidanceView {
  pack: boolean
  source: "set" | "detected" | "default"
  perEngine: GuidanceEntry[]
}

export const WORKFLOW_PACK_LABEL = "Workflow pack"
export const WORKFLOW_PACK_NOTE = "Also tells agents the sub-agent model rules and to add screenshots for UI changes, and the PR card checks for them. Applies when an agent next starts or resumes."

const KIND_NAMES: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", kimi: "Kimi", grok: "Grok", antigravity: "Antigravity" }

export function guidanceKindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind
}

// Where the switch's value came from, in a few words; null when the owner set it.
export function guidanceSourceText(source: GuidanceView["source"]): string | null {
  if (source === "detected") return "Turned on because this folder has a .superpowers folder."
  if (source === "default") return "Off by default."
  return null
}

const SOURCES = new Set(["set", "detected", "default"])

export function parseGuidanceView(body: unknown): GuidanceView | null {
  if (!isRecord(body) || typeof body.pack !== "boolean" || typeof body.source !== "string" || !SOURCES.has(body.source) || !Array.isArray(body.perEngine)) return null
  const perEngine: GuidanceEntry[] = []
  for (const entry of body.perEngine) {
    if (!isRecord(entry) || typeof entry.kind !== "string" || typeof entry.text !== "string" || typeof entry.delivered !== "boolean") return null
    perEngine.push({ kind: entry.kind, text: entry.text, delivered: entry.delivered })
  }
  return { pack: body.pack, source: body.source as GuidanceView["source"], perEngine }
}

// null when it cannot be read.
export async function fetchGuidance(workspaceId: string): Promise<GuidanceView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/agent-guidance`, { cache: "no-store" })
    if (!response.ok) return null
    return parseGuidanceView(await response.json())
  } catch {
    return null
  }
}

export async function saveWorkflowPack(workspaceId: string, on: boolean): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/workflow`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) })
    return response.ok
  } catch {
    return false
  }
}
