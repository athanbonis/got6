import { apiFetch } from "./apiFetch.js"
import { isRecord } from "../../src/shared/guards.js"
import { isAgentCommand, type AgentCommand } from "../../src/shared/agentCommand.js"
import { handoverErrorFrom, type HandoverError } from "./handover.js"
import { parseRepoTrust, type RepoTrustView } from "./trustedOrgsApi.js"
import { modelErrorFrom, switchErrorFrom, type ModelError, type SwitchChange, type SwitchResult } from "./agentControls.js"

export type SwitchModelResult = { ok: true } | { ok: false; error: ModelError }

export function switchModelResultFrom(status: number, body: unknown): SwitchModelResult {
  if (status >= 200 && status < 300) return { ok: true }
  return { ok: false, error: modelErrorFrom(status, body) }
}

// expectName is the name the owner saw; the server refuses if the pane now holds another agent.
export async function switchModel(paneId: string, change: SwitchChange, expectName: string): Promise<SwitchModelResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/model`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...change, expectName }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A 204 or a body that is not JSON leaves the status to decide.
    }
    return switchModelResultFrom(response.status, body)
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function setDelegate(paneId: string, on: boolean): Promise<SwitchResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/delegate`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on }),
    })
    return response.ok ? { ok: true } : { ok: false, error: switchErrorFrom(response.status) }
  } catch {
    return { ok: false, error: "failed" }
  }
}

// "Mine": read only to the lead. expectName is the name the owner saw.
export async function setMine(paneId: string, on: boolean, expectName: string): Promise<SwitchResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/mine`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on, expectName }),
    })
    return response.ok ? { ok: true } : { ok: false, error: switchErrorFrom(response.status) }
  } catch {
    return { ok: false, error: "failed" }
  }
}

// The fresh start answers like the switch.
export const startFreshResultFrom = switchModelResultFrom

// The owner's /clear: Got6 ends the idle agent's session and starts a new one.
export async function startFresh(paneId: string, expectName: string): Promise<SwitchModelResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/fresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectName }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A 204 leaves the status to decide.
    }
    return startFreshResultFrom(response.status, body)
  } catch {
    return { ok: false, error: "network" }
  }
}

async function postHandover(url: string, body: unknown): Promise<HandoverResult> {
  try {
    const response = await apiFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    if (response.ok) return { ok: true }
    let parsed: unknown = null
    try {
      parsed = await response.json()
    } catch {
      // The status decides.
    }
    return { ok: false, error: handoverErrorFrom(response.status, parsed) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type HandoverResult = { ok: true } | { ok: false; error: HandoverError }

// "Hand over to a fresh session": Got6 asks the idle agent for its notebook, then starts fresh with it.
export function startHandover(paneId: string, expectName: string): Promise<HandoverResult> {
  return postHandover(`/api/agents/${encodeURIComponent(paneId)}/handover`, { expectName })
}

// After a late or empty notebook: hand over as it is, or cancel.
export function chooseHandover(paneId: string, choice: "go" | "cancel"): Promise<HandoverResult> {
  return postHandover(`/api/agents/${encodeURIComponent(paneId)}/handover/choice`, { choice })
}

// The agent's notebook; null when it has none, or it cannot be read.
export async function fetchNotebook(paneId: string): Promise<{ ok: true; text: string | null } | { ok: false }> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/notebook`, { cache: "no-store" })
    if (!response.ok) return { ok: false }
    const body: unknown = await response.json()
    return isRecord(body) && (body.text === null || typeof body.text === "string") ? { ok: true, text: body.text } : { ok: false }
  } catch {
    return { ok: false }
  }
}

// The space's "Hand over at 85%" switch; null when it cannot be read.
export async function fetchAutoHandover(workspaceId: string): Promise<boolean | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/auto-handover`, { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isRecord(body) && typeof body.on === "boolean" ? body.on : null
  } catch {
    return null
  }
}

export async function saveAutoHandover(workspaceId: string, on: boolean): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/auto-handover`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) })
    return response.ok
  } catch {
    return false
  }
}

// The space's "Trust this repo's agent settings" switch; null when it cannot be read.
export async function fetchRepoTrust(workspaceId: string): Promise<RepoTrustView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/repo-trust`, { cache: "no-store" })
    if (!response.ok) return null
    return parseRepoTrust(await response.json())
  } catch {
    return null
  }
}

export async function saveRepoTrust(workspaceId: string, on: boolean): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/repo-trust`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) })
    return response.ok
  } catch {
    return false
  }
}

// The agent's own slash commands and skills; empty when they cannot be read.
export async function fetchAgentCommands(paneId: string): Promise<AgentCommand[]> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/commands`, { cache: "no-store" })
    if (!response.ok) return []
    const body: unknown = await response.json()
    return Array.isArray(body) ? body.filter(isAgentCommand) : []
  } catch {
    return []
  }
}

// The space's own spending limit (null = global) and the global value for the placeholder; null when unreadable.
export interface SpendLimitView {
  tokens: number | null
  global: number
}

export async function fetchSpendLimit(workspaceId: string): Promise<SpendLimitView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/spend-limit`, { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || typeof body.global !== "number") return null
    return body.tokens === null ? { tokens: null, global: body.global } : typeof body.tokens === "number" ? { tokens: body.tokens, global: body.global } : null
  } catch {
    return null
  }
}

// The space's daily token caps that pause an agent (null = off).
export interface SpendCapView {
  agent: number | null
  space: number | null
}

export async function fetchSpendCap(workspaceId: string): Promise<SpendCapView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/spend-cap`, { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    const one = (value: unknown): number | null | undefined => (value === null ? null : typeof value === "number" ? value : undefined)
    if (!isRecord(body)) return null
    const agent = one(body.agent)
    const space = one(body.space)
    return agent === undefined || space === undefined ? null : { agent, space }
  } catch {
    return null
  }
}

export async function saveSpendCap(workspaceId: string, cap: SpendCapView): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/spend-cap`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(cap) })
    return response.ok
  } catch {
    return false
  }
}

export async function saveSpendLimit(workspaceId: string, tokens: number | null): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/spend-limit`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tokens }) })
    return response.ok
  } catch {
    return false
  }
}
