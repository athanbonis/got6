import { isRecord } from "../../src/shared/guards.js"
import type { PlacePick } from "../../src/shared/place.js"
import type { Preset, PresetPick } from "../../src/shared/presets.js"
import type { ResearchSetting } from "../../src/shared/research.js"
import type { Role } from "../../src/shared/roleModels.js"
import { apiFetch } from "./apiFetch.js"

// Presets' calls: the list, a new one, an edit, a reset or removal, the Got6 switch and a project's own preset.

export interface PresetsView {
  active: string
  presets: Preset[]
  projects: Record<string, string>
  ownPicks: { paneId: string; name: string; workspaceId: string }[]
}

// What a switch or an edit did to running agents.
export interface Moved {
  now: number
  queued: number
  kept: string[]
}

export type PresetResult = { ok: true; moved: Moved; id?: string } | { ok: false; error: string }

export interface AgentPreset {
  preset: { id: string; name: string }
  role: Role
  target: PlacePick
  own: boolean
}

const NONE: Moved = { now: 0, queued: 0, kept: [] }

export async function loadPresets(): Promise<PresetsView | null> {
  try {
    const response = await apiFetch("/api/presets")
    const body: unknown = response.ok ? await response.json() : null
    return isRecord(body) && Array.isArray(body.presets) && typeof body.active === "string" ? (body as unknown as PresetsView) : null
  } catch {
    return null
  }
}

export async function loadAgentPreset(paneId: string): Promise<AgentPreset | null> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/preset`)
    const body: unknown = response.ok ? await response.json() : null
    return isRecord(body) && isRecord(body.preset) && isRecord(body.target) ? (body as unknown as AgentPreset) : null
  } catch {
    return null
  }
}

async function call(method: string, url: string, body?: unknown): Promise<PresetResult> {
  try {
    const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    let data: unknown = null
    try {
      data = await response.json()
    } catch {
      // Not JSON: the status decides.
    }
    if (!response.ok) return { ok: false, error: isRecord(data) && typeof data.error === "string" ? data.error : "failed" }
    const moved = isRecord(data) && isRecord(data.moved) ? (data.moved as unknown as Moved) : NONE
    return { ok: true, moved, ...(isRecord(data) && typeof data.id === "string" ? { id: data.id } : {}) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export const switchPreset = (id: string): Promise<PresetResult> => call("PUT", "/api/presets/active", { id })
export const setProjectPreset = (spaceId: string, id: string | null): Promise<PresetResult> => call("PUT", `/api/spaces/${encodeURIComponent(spaceId)}/preset`, { id })
export const createPreset = (name: string, roles: Record<Role, PresetPick>): Promise<PresetResult> => call("POST", "/api/presets", { name, roles })
export const savePreset = (id: string, change: { name?: string; roles?: Record<Role, PresetPick>; research?: ResearchSetting }): Promise<PresetResult> => call("PUT", `/api/presets/${encodeURIComponent(id)}`, change)
export const removePreset = (id: string): Promise<PresetResult> => call("DELETE", `/api/presets/${encodeURIComponent(id)}`)
